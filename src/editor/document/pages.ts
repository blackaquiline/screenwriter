/**
 * Pages for documents. The browser lays the text out as one long column; this plugin
 * measures it and puts a spacer wherever a page ends (between paragraphs, between the lines
 * of a paragraph, or between table rows), so what's on screen is what prints.
 *
 * Everything here is in "page column" pixels: 0 is the top of the text on page 1, and page
 * p's text runs from p * pitch to p * pitch + contentH, where pitch is a whole page plus
 * the gap shown between pages.
 */
import { Extension } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { TableMap } from '@tiptap/pm/tables'
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { DEFAULT_DOC, geometryOf, headerFooter, hfInset, PAGE_GAP, type Geometry, type Zones } from '../../lib/document'
import type { DocSettings } from '../../lib/types'

interface Spacer {
  pos: number
  height: number
  kind: 'block' | 'line' | 'row'
  /** Page that ends here (0-based). */
  page: number
  /** From the top of the spacer to the bottom edge of the paper. */
  paperEnd: number
  /** How far the spacer's left edge is from the text margin. */
  left: number
  /** Draw the gap between pages. Off for all but one of the spacers in a table row that splits. */
  band: boolean
  /** Columns in the table, for a spacer between rows. */
  cols: number
}

export interface PageState {
  pages: number
  /** Empty space at the bottom of the last page. */
  lastFill: number
  spacers: Spacer[]
  decorations: DecorationSet
  signature: string
}

export const pagesKey = new PluginKey<PageState>('documentPages')

/* ---------- Measuring ---------- */

/** Something that sits on a page: a paragraph, a table row, a rule or a page break. */
interface Unit {
  type: 'text' | 'row' | 'atom'
  node: PMNode
  pos: number
  dom: HTMLElement
  top: number
  bottom: number
  /** Where a spacer goes to push this to the next page, and the top of what it pushes. */
  insertPos: number
  insertTop: number
  insertDom: HTMLElement
  insertKind: 'block' | 'row'
  heading: boolean
}

interface Flow {
  shift: number
  page: number
}

const EPS = 0.75

class Measurer {
  spacers: Spacer[] = []
  private bands = new Set<number>()
  private origin: DOMRect
  private scale: number
  private pitch: number
  private view: EditorView
  private geo: Geometry
  constructor(view: EditorView, geo: Geometry) {
    this.view = view
    this.geo = geo
    this.origin = view.dom.getBoundingClientRect()
    this.scale = this.origin.width / geo.contentW || 1 // the page may be zoomed
    this.pitch = geo.pageH + PAGE_GAP
  }
  private y = (v: number) => (v - this.origin.top) / this.scale
  private top = (p: number) => p * this.pitch
  private end = (p: number) => p * this.pitch + this.geo.contentH

  run(): Omit<PageState, 'decorations' | 'signature'> {
    const { doc } = this.view.state
    const flow: Flow = { shift: 0, page: 0 }
    this.place(this.units(doc, 0), flow)
    const bottom = this.y(this.origin.bottom) + flow.shift
    while (bottom > this.end(flow.page) + this.geo.bottom) flow.page++
    return { pages: flow.page + 1, lastFill: Math.max(0, this.end(flow.page) - bottom), spacers: this.spacers }
  }

  private units(parent: PMNode, start: number, hoist?: Pick<Unit, 'insertPos' | 'insertTop' | 'insertDom' | 'insertKind'>, out: Unit[] = [], topLevel = true): Unit[] {
    parent.forEach((node, offset, i) => {
      const pos = start + offset
      const dom = this.view.nodeDOM(pos) as HTMLElement | null
      if (!dom?.getBoundingClientRect) return
      const r = dom.getBoundingClientRect()
      const at = i === 0 && hoist ? hoist : { insertPos: pos, insertTop: this.y(r.top), insertDom: dom, insertKind: 'block' as const }
      const base = { node, pos, dom, top: this.y(r.top), bottom: this.y(r.bottom), ...at, heading: false }
      if (node.isTextblock) out.push({ ...base, type: 'text', heading: topLevel && node.type.name === 'heading' })
      else if (node.type.name === 'table') this.rows(node, pos + 1, at, out)
      else if (node.isAtom) out.push({ ...base, type: 'atom' })
      else this.units(node, pos + 1, at, out, false)
    })
    return out
  }

  /** Table rows. Rows tied together by a cell spanning several rows stay together. */
  private rows(table: PMNode, start: number, first: Pick<Unit, 'insertPos' | 'insertTop' | 'insertDom' | 'insertKind'>, out: Unit[]) {
    let tied = 0
    table.forEach((row, offset, i) => {
      const pos = start + offset
      const dom = this.view.nodeDOM(pos) as HTMLElement | null
      if (!dom) return
      const r = dom.getBoundingClientRect()
      if (tied > 0) {
        out[out.length - 1].bottom = this.y(r.bottom)
        tied--
      } else {
        const at = i === 0 ? first : { insertPos: pos, insertTop: this.y(r.top), insertDom: dom, insertKind: 'row' as const }
        out.push({ type: 'row', node: row, pos, dom, top: this.y(r.top), bottom: this.y(r.bottom), ...at, heading: false })
      }
      row.forEach((cell) => (tied = Math.max(tied, ((cell.attrs.rowspan as number) || 1) - 1)))
    })
  }

  private place(units: Unit[], flow: Flow) {
    let force = false
    units.forEach((u, i) => {
      if (force) {
        this.breakBefore(u, flow)
        force = false
      }
      if (u.type === 'atom') {
        if (u.bottom + flow.shift > this.end(flow.page) + EPS) this.breakBefore(this.withHeadings(units, i, flow), flow)
        force = u.node.type.name === 'pageBreak'
        return
      }
      if (u.bottom + flow.shift <= this.end(flow.page) + EPS) return
      if (u.type === 'row') this.placeRow(units, i, flow)
      else this.placeText(units, i, flow)
    })
  }

  private atPageTop = (u: Unit, flow: Flow) => u.insertTop + flow.shift <= this.top(flow.page) + EPS

  /** A heading never sits alone at the bottom of a page: it moves along with what follows it. */
  private withHeadings(units: Unit[], i: number, flow: Flow): Unit {
    let j = i
    while (j > 0 && units[j - 1].heading && units[j - 1].insertTop + flow.shift > this.top(flow.page) + EPS) j--
    // If the headings start the page there is nothing to gain by moving them.
    return j > 0 && units[j - 1].heading ? units[i] : units[j]
  }

  private breakBefore(u: Unit, flow: Flow) {
    const style = getComputedStyle(u.insertDom)
    const left = (u.insertDom.getBoundingClientRect().left - this.origin.left) / this.scale - (parseFloat(style.marginLeft) || 0)
    this.addSpacer(u.insertPos, u.insertKind, u.insertTop, left, flow)
  }

  /** Push what starts at `top` to the start of the next page. */
  private addSpacer(pos: number, kind: Spacer['kind'], top: number, left: number, flow: Flow) {
    const at = top + flow.shift
    const height = this.top(flow.page + 1) - at
    const cols = kind === 'row' ? TableMap.get(this.view.state.doc.resolve(pos).parent).width : 0
    this.spacers.push({ pos, kind, height, cols, page: flow.page, left, paperEnd: this.end(flow.page) + this.geo.bottom - at, band: !this.bands.has(flow.page) })
    this.bands.add(flow.page)
    flow.shift += height
    flow.page++
  }

  private placeText(units: Unit[], i: number, flow: Flow) {
    const u = units[i]
    const pad = parseFloat(getComputedStyle(u.dom).paddingBottom) || 0
    const fits = () => u.bottom - pad + flow.shift <= this.end(flow.page) + EPS
    if (fits()) return
    const lines = this.lines(u, pad)
    let from = 0 // first line on the current page
    for (;;) {
      if (fits()) return
      let k = from
      while (k < lines.length && lines[k].bottom + flow.shift <= this.end(flow.page) + EPS) k++
      if (k >= lines.length) return
      const canMove = from === 0 && !this.atPageTop(u, flow)
      if (k === from && !canMove) k++ // a line taller than the page: let it run over
      else if (canMove && (k <= 1 || (k === 2 && lines.length === 3))) {
        // Never leave one line of a paragraph behind, or send one ahead: move all of it.
        this.breakBefore(this.withHeadings(units, i, flow), flow)
        continue
      } else if (lines.length - k === 1 && k - from > 2) k--
      if (k >= lines.length) return
      const left = (u.dom.getBoundingClientRect().left - this.origin.left) / this.scale
      this.addSpacer(this.posOfLine(u, lines[k]), 'line', lines[k].top, left, flow)
      from = k
    }
  }

  private placeRow(units: Unit[], i: number, flow: Flow) {
    const u = units[i]
    if (u.bottom - u.top <= this.geo.contentH) {
      this.breakBefore(this.withHeadings(units, i, flow), flow)
      return
    }
    // Taller than a page: each cell carries on across the page break on its own.
    const start = { ...flow }
    let bottom = u.bottom + flow.shift
    let pos = u.pos + 1
    u.node.forEach((cell) => {
      const dom = this.view.nodeDOM(pos) as HTMLElement | null
      const own = { ...start }
      const inner = this.units(cell, pos + 1, undefined, [], false)
      this.place(inner, own)
      const last = inner[inner.length - 1]
      if (last && dom) bottom = Math.max(bottom, last.bottom + own.shift + (parseFloat(getComputedStyle(dom).paddingBottom) || 0))
      flow.page = Math.max(flow.page, own.page)
      pos += cell.nodeSize
    })
    flow.shift = bottom - u.bottom
  }

  /** The paragraph's lines as laid out, splitting the space between two lines evenly. */
  private lines(u: Unit, pad: number): { top: number; bottom: number; text: number }[] {
    const range = document.createRange()
    range.selectNodeContents(u.dom)
    const rects = [...range.getClientRects()]
      .filter((r) => r.height > 0)
      .map((r) => ({ top: this.y(r.top), bottom: this.y(r.bottom) }))
      .sort((a, b) => a.top - b.top)
    const glyphs: { top: number; bottom: number }[] = []
    for (const r of rects) {
      const cur = glyphs[glyphs.length - 1]
      if (cur && Math.min(cur.bottom, r.bottom) - r.top > 0.5 * Math.min(cur.bottom - cur.top, r.bottom - r.top)) cur.bottom = Math.max(cur.bottom, r.bottom)
      else glyphs.push({ ...r })
    }
    return glyphs.map((g, i) => ({
      top: i ? (glyphs[i - 1].bottom + g.top) / 2 : u.top,
      bottom: i < glyphs.length - 1 ? (g.bottom + glyphs[i + 1].top) / 2 : u.bottom - pad,
      text: g.top,
    }))
  }

  /** Document position of the first character on a line. */
  private posOfLine(u: Unit, line: { top: number; text: number }): number {
    let lo = u.pos + 1
    let hi = u.pos + 1 + u.node.content.size
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      const c = this.view.coordsAtPos(mid, 1)
      if ((this.y(c.top) + this.y(c.bottom)) / 2 >= line.top) hi = mid
      else lo = mid + 1
    }
    return lo
  }
}

/** Measure with the current spacers out of the way. Nothing is painted in between. */
function measure(view: EditorView, settings: DocSettings) {
  const paper = view.dom.closest<HTMLElement>('.doc-paper')
  const scroller = view.dom.closest<HTMLElement>('main')
  const scroll = scroller?.scrollTop ?? 0
  paper?.classList.add('measuring')
  try {
    return new Measurer(view, geometryOf(settings)).run()
  } finally {
    paper?.classList.remove('measuring')
    if (scroller && scroller.scrollTop !== scroll) scroller.scrollTop = scroll
  }
}

/* ---------- Drawing ---------- */

export function zonesElement(zones: Zones, cls: string): HTMLElement {
  const el = document.createElement('span')
  el.className = `doc-hf ${cls}`
  for (const z of ['left', 'center', 'right'] as const) {
    const s = document.createElement('span')
    s.textContent = zones[z]
    el.appendChild(s)
  }
  return el
}

function spacerElement(s: Spacer, geo: Geometry, settings: DocSettings, total: number): HTMLElement {
  const el = document.createElement(s.kind === 'row' ? 'tr' : s.kind === 'line' ? 'span' : 'div')
  el.className = `doc-spacer doc-spacer-${s.kind}`
  el.contentEditable = 'false'
  el.setAttribute('aria-hidden', 'true')
  let box = el
  if (s.kind === 'row') {
    box = document.createElement('td')
    box.setAttribute('colspan', String(s.cols)) // more would add columns to the table
    el.appendChild(box)
  }
  box.style.height = `${s.height}px`
  if (s.band) {
    const band = document.createElement('span')
    band.className = 'doc-gap'
    band.style.cssText = `top:${s.paperEnd}px;left:${-geo.left - s.left}px;width:${geo.pageW}px;height:${PAGE_GAP}px`
    const foot = zonesElement(headerFooter(settings, s.page + 1, total).footer, 'doc-hf-footer')
    foot.style.bottom = `${PAGE_GAP + hfInset(geo.bottom) - 8}px`
    const head = zonesElement(headerFooter(settings, s.page + 2, total).header, 'doc-hf-header')
    head.style.top = `${PAGE_GAP + hfInset(geo.top) - 8}px`
    band.append(foot, head)
    box.appendChild(band)
  }
  return el
}

function build(state: EditorState, m: Omit<PageState, 'decorations' | 'signature'>, settings: DocSettings, signature: string): PageState {
  const geo = geometryOf(settings)
  const decos = m.spacers.map((s) =>
    Decoration.widget(s.pos, () => spacerElement(s, geo, settings, m.pages), {
      side: -1,
      key: JSON.stringify([s.kind, Math.round(s.height * 10), Math.round(s.paperEnd * 10), s.page, Math.round(s.left), s.band, s.cols, m.pages, settings]),
      ignoreSelection: true,
      stopEvent: () => true,
    }),
  )
  return { ...m, signature, decorations: DecorationSet.create(state.doc, decos) }
}

const schedulers = new WeakMap<EditorView, () => void>()

/** Work the pages out again soon (after a page setup, zoom or font change). */
export const repaginate = (view: EditorView) => schedulers.get(view)?.()

/** Work the pages out right now. Returns true if any page break moved. */
export function paginateNow(view: EditorView, settings: DocSettings, scroll = false): boolean {
  if (view.isDestroyed || !view.dom.isConnected || !view.dom.offsetWidth) return false
  const m = measure(view, settings)
  const signature = JSON.stringify([m.pages, Math.round(m.lastFill), m.spacers.map((s) => [s.pos, Math.round(s.height * 4), s.band]), settings])
  if (signature === pagesKey.getState(view.state)?.signature) return false
  const tr = view.state.tr.setMeta(pagesKey, build(view.state, m, settings, signature)).setMeta('addToHistory', false)
  if (scroll) tr.scrollIntoView()
  view.dispatch(tr)
  return true
}

export const DocumentPages = Extension.create<{ settings: () => DocSettings }>({
  name: 'documentPages',
  addOptions: () => ({ settings: () => DEFAULT_DOC }),
  addProseMirrorPlugins() {
    const settings = this.options.settings
    let follow = false // the last edit asked to keep the cursor in view
    return [
      new Plugin<PageState>({
        key: pagesKey,
        state: {
          init: () => ({ pages: 1, lastFill: 0, spacers: [], decorations: DecorationSet.empty, signature: '' }),
          apply(tr, prev) {
            const next = tr.getMeta(pagesKey) as PageState | undefined
            if (next) return next
            if (!tr.docChanged) return prev
            if (tr.scrolledIntoView) follow = true
            return {
              ...prev,
              signature: '',
              spacers: prev.spacers.map((s) => ({ ...s, pos: tr.mapping.map(s.pos) })),
              decorations: prev.decorations.map(tr.mapping, tr.doc),
            }
          },
        },
        props: { decorations: (s) => pagesKey.getState(s)?.decorations },
        view(view) {
          let raf = 0
          let retry: ReturnType<typeof setTimeout>
          const run = () => {
            if (view.isDestroyed) return
            if (view.composing) {
              // Don't touch the page while an accent or a Japanese word is being typed.
              clearTimeout(retry)
              retry = setTimeout(run, 250)
              return
            }
            paginateNow(view, settings(), follow && view.hasFocus())
            follow = false
          }
          const schedule = () => {
            cancelAnimationFrame(raf)
            raf = requestAnimationFrame(run)
          }
          schedulers.set(view, schedule)
          // Pictures and fonts change the layout when they arrive.
          view.dom.addEventListener('load', schedule, true)
          document.fonts?.addEventListener('loadingdone', schedule)
          schedule()
          return {
            update(_v, prev) {
              if (!prev.doc.eq(view.state.doc)) schedule()
            },
            destroy() {
              cancelAnimationFrame(raf)
              clearTimeout(retry)
              view.dom.removeEventListener('load', schedule, true)
              document.fonts?.removeEventListener('loadingdone', schedule)
            },
          }
        },
      }),
    ]
  },
})

/** Page (1-based) that a document position is on. */
export function pageAt(state: EditorState, pos: number): number {
  const s = pagesKey.getState(state)
  if (!s) return 1
  return 1 + new Set(s.spacers.filter((x) => x.pos <= pos).map((x) => x.page)).size
}
