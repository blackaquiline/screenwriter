/**
 * PDF export for documents. The document is laid out off screen by the same code as the
 * editor, page breaks included, and every word, border and picture is then drawn where the
 * browser put it. That keeps the PDF's pages the same as the pages on screen.
 */
import { Editor } from '@tiptap/core'
import { jsPDF } from 'jspdf'
import { documentSchema } from '../editor/document/extensions'
import { DocumentPages, pagesKey, paginateNow } from '../editor/document/pages'
import { closestFont, loadDocFontFaces, type FontStyle } from './docFonts'
import { geometryOf, headerFooter, hfInset, normalizeDocSettings, PAGE_GAP, paperVars, type DocNode } from './document'
import { parseColor } from './pdf'
import type { Script } from './types'

const PT = 0.75 // points per CSS pixel

type Rgb = [number, number, number]
interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** Comments, markers and alts are for the writer and never leave the app. */
export function withoutComments(n: DocNode): DocNode {
  return {
    ...n,
    ...(n.marks && { marks: n.marks.filter((m) => m.type !== 'commentAnchor') }),
    ...(n.attrs && { attrs: { ...n.attrs, alts: null, marker: null, leftOff: false } }),
    ...(n.content && { content: n.content.map(withoutComments) }),
  }
}

const styleName = (cs: CSSStyleDeclaration): FontStyle => {
  const bold = (parseInt(cs.fontWeight, 10) || 400) >= 600
  const italic = cs.fontStyle !== 'normal'
  return bold && italic ? 'bolditalic' : bold ? 'bold' : italic ? 'italic' : 'normal'
}

const canvas = document.createElement('canvas').getContext('2d')!
const cssFont = (cs: CSSStyleDeclaration) => `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
/** From the top of a line's text box down to its baseline, in px. */
function ascentOf(cs: CSSStyleDeclaration): number {
  canvas.font = cssFont(cs)
  const m = canvas.measureText('Hg')
  return Number.isFinite(m.fontBoundingBoxAscent) ? m.fontBoundingBoxAscent : parseFloat(cs.fontSize) * 0.9
}

const roman = (n: number) => {
  let out = ''
  for (const [v, s] of [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']] as const) while (n >= v) (out += s), (n -= v)
  return out
}
const alpha = (n: number): string => (n > 0 ? alpha(Math.floor((n - 1) / 26)) + String.fromCharCode(97 + ((n - 1) % 26)) : '')
const numberText = (type: string, n: number) => `${type === 'lower-alpha' ? alpha(n) : type === 'lower-roman' ? roman(n) : n}.`

async function base64(url: string): Promise<string> {
  const res = await fetch(url)
  if (!res.ok) throw new Error('A font could not be downloaded. Check your connection and try again.')
  const bytes = new Uint8Array(await res.arrayBuffer())
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

class Painter {
  pdf: jsPDF
  private fonts = new Map<string, Promise<void>>()
  private script: Script
  private settings
  private geo
  private pitch: number
  private paper!: HTMLElement
  private origin!: DOMRect
  /** Pictures that couldn't be read (hosted on a site that doesn't allow it). */
  missing = 0

  constructor(script: Script) {
    this.script = script
    this.settings = normalizeDocSettings(script.doc)
    this.geo = geometryOf(this.settings)
    this.pitch = this.geo.pageH + PAGE_GAP
    this.pdf = new jsPDF({ unit: 'pt', format: [this.geo.pageW * PT, this.geo.pageH * PT], orientation: this.geo.pageW > this.geo.pageH ? 'landscape' : 'portrait', compress: true })
    this.pdf.setProperties({ title: script.titlePage.title || 'Untitled' })
  }

  async run(): Promise<{ blob: Blob; pages: number }> {
    const release = loadDocFontFaces()
    const host = document.createElement('div')
    host.dataset.theme = 'light'
    host.style.cssText = 'position:fixed;left:-30000px;top:0;visibility:hidden;pointer-events:none;color-scheme:light'
    this.paper = document.createElement('div')
    this.paper.className = 'doc-paper doc-export'
    for (const [k, v] of Object.entries({ ...paperVars(this.settings), '--paper-text': '#000000' })) this.paper.style.setProperty(k, v)
    host.appendChild(this.paper)
    document.body.appendChild(host)
    const editor = new Editor({
      element: this.paper,
      editable: false,
      content: withoutComments(this.script.content as DocNode) as object,
      extensions: [...documentSchema(), DocumentPages.configure({ settings: () => this.settings })],
    })
    try {
      await this.settle(editor)
      paginateNow(editor.view, this.settings)
      const pages = pagesKey.getState(editor.state)?.pages ?? 1
      for (let i = 1; i < pages; i++) this.pdf.addPage()
      this.origin = this.paper.getBoundingClientRect()
      await this.draw(editor.view.dom, pages)
      return { blob: this.pdf.output('blob'), pages }
    } finally {
      editor.destroy()
      host.remove()
      release()
    }
  }

  /** Wait for the fonts and pictures the document uses, and hand the fonts to the PDF. */
  private async settle(editor: Editor) {
    const wanted = new Set<string>()
    const add = (cs: CSSStyleDeclaration) => {
      wanted.add(cssFont(cs))
      void this.font(cs)
    }
    add(getComputedStyle(editor.view.dom))
    for (const t of this.textNodes(editor.view.dom)) add(getComputedStyle(t.parentElement!))
    editor.view.dom.querySelectorAll('li').forEach((li) => {
      // List numbers can be in the text's own font.
      const cs = getComputedStyle(li)
      const family = cs.getPropertyValue('--mk-font')
      const bold = cs.getPropertyValue('--mk-weight') === '700'
      if (family || bold) void this.loadFont(family || cs.fontFamily, bold ? 'bold' : 'normal')
    })
    await Promise.all([
      ...[...wanted].map((f) => document.fonts.load(f).catch(() => [])),
      ...this.fonts.values(),
      ...[...editor.view.dom.querySelectorAll('img')].map((img) => img.decode().catch(() => {})),
    ])
  }

  private textNodes(root: HTMLElement): Text[] {
    const out: Text[] = []
    const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (n) =>
      n instanceof HTMLElement ? (n.classList.contains('doc-spacer') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT,
    )
    while (w.nextNode()) out.push(w.currentNode as Text)
    return out
  }

  /* ---------- Fonts ---------- */

  private loadFont(family: string, style: FontStyle): Promise<void> {
    const f = closestFont(family)
    const id = `${f.name}-${style}`
    let p = this.fonts.get(id)
    if (!p) {
      p = base64(f.urls[style]).then((data) => {
        const file = `${id.replace(/\s/g, '')}.ttf`
        this.pdf.addFileToVFS(file, data)
        this.pdf.addFont(file, f.name.replace(/\s/g, ''), style)
      })
      this.fonts.set(id, p)
    }
    return p
  }
  private font = (cs: CSSStyleDeclaration) => this.loadFont(cs.fontFamily, styleName(cs))
  private setFont(family: string, style: FontStyle, px: number) {
    this.pdf.setFont(closestFont(family).name.replace(/\s/g, ''), style)
    this.pdf.setFontSize(px * PT)
  }

  /* ---------- Geometry ---------- */

  private box = (r: DOMRect): Box => ({ x: r.left - this.origin.left, y: r.top - this.origin.top, w: r.width, h: r.height })
  /** Go to the page a point is on; returns its y on that page. */
  private onPage(y: number): number {
    const p = Math.min(this.pdf.getNumberOfPages() - 1, Math.max(0, Math.floor(y / this.pitch)))
    this.pdf.setPage(p + 1)
    return y - p * this.pitch
  }
  /** Draw a box that may run over several pages (a tall table cell, a long quote), leaving out the margins between them. */
  private eachPage(b: Box, fn: (b: Box, first: boolean, last: boolean) => void) {
    const { top, contentH } = this.geo
    const from = Math.floor(b.y / this.pitch)
    const to = Math.floor((b.y + b.h - 0.5) / this.pitch)
    for (let p = from; p <= to; p++) {
      const y1 = p === from ? b.y : p * this.pitch + top
      const y2 = p === to ? b.y + b.h : p * this.pitch + top + contentH
      if (y2 <= y1) continue
      this.pdf.setPage(Math.min(p + 1, this.pdf.getNumberOfPages()))
      fn({ x: b.x, y: y1 - p * this.pitch, w: b.w, h: y2 - y1 }, p === from, p === to)
    }
  }
  private fill(b: Box, c: Rgb) {
    this.pdf.setFillColor(...c)
    this.eachPage(b, (q) => this.pdf.rect(q.x * PT, q.y * PT, q.w * PT, q.h * PT, 'F'))
  }

  /* ---------- Drawing ---------- */

  private async draw(root: HTMLElement, pages: number) {
    const mine = <T extends Element>(sel: string) => [...root.querySelectorAll<T>(sel)].filter((e) => !e.closest('.doc-spacer'))

    // Behind the text: shading, highlights, rules, quote bars and table lines.
    for (const c of mine<HTMLElement>('td, th, span, mark')) {
      const bg = parseColor(getComputedStyle(c).backgroundColor)
      if (bg) for (const r of c.getClientRects()) this.fill(this.box(r), bg)
    }
    for (const q of mine('blockquote')) this.fill({ ...this.box(q.getBoundingClientRect()), w: 3 }, [196, 199, 204])
    for (const h of mine('hr')) {
      const b = this.box(h.getBoundingClientRect())
      this.fill({ ...b, y: b.y + 9, h: 1 }, [154, 160, 168])
    }
    for (const c of mine('td, th')) {
      this.eachPage(this.box(c.getBoundingClientRect()), (b) => {
        this.pdf.setDrawColor(169, 173, 181)
        this.pdf.setLineWidth(PT)
        this.pdf.rect(b.x * PT, b.y * PT, b.w * PT, b.h * PT, 'S')
      })
    }
    for (const img of mine<HTMLImageElement>('img')) this.picture(img)
    for (const li of mine<HTMLElement>('li')) this.marker(li)
    for (const t of this.textNodes(root)) this.text(t)
    for (const a of mine<HTMLAnchorElement>('a[href]'))
      for (const r of a.getClientRects()) {
        const b = this.box(r)
        const y = this.onPage(b.y)
        this.pdf.link(b.x * PT, y * PT, b.w * PT, b.h * PT, { url: a.href })
      }

    await this.loadFont(this.settings.font, 'normal')
    for (let p = 1; p <= pages; p++) {
      const { header, footer } = headerFooter(this.settings, p, pages)
      this.pdf.setPage(p)
      this.setFont(this.settings.font, 'normal', 12)
      this.pdf.setTextColor(85, 85, 85)
      const g = this.geo
      for (const [zones, y] of [[header, hfInset(g.top) + 4], [footer, g.pageH - hfInset(g.bottom) + 4]] as const) {
        if (zones.left) this.pdf.text(zones.left, g.left * PT, y * PT)
        if (zones.center) this.pdf.text(zones.center, (g.left + g.contentW / 2) * PT, y * PT, { align: 'center' })
        if (zones.right) this.pdf.text(zones.right, (g.pageW - g.right) * PT, y * PT, { align: 'right' })
      }
    }
  }

  private text(node: Text) {
    const el = node.parentElement!
    const cs = getComputedStyle(el)
    const color = parseColor(cs.color) ?? ([0, 0, 0] as Rgb)
    const ascent = ascentOf(cs)
    const size = parseFloat(cs.fontSize)
    let underline = false
    let strike = false
    for (let e: HTMLElement | null = el; e && !e.classList.contains('ProseMirror'); e = e.parentElement) {
      const d = getComputedStyle(e).textDecorationLine
      underline ||= d.includes('underline')
      strike ||= d.includes('line-through')
    }
    const range = document.createRange()
    const rectOf = (a: number, b: number) => {
      range.setStart(node, a)
      range.setEnd(node, b)
      return range.getClientRects()
    }
    // One stretch per line, for underlines that also cover the spaces between words.
    let line: { top: number; left: number; right: number } | null = null
    const rule = () => {
      if (line && (underline || strike)) {
        const b = this.box(new DOMRect(line.left, line.top, line.right - line.left, 0))
        this.pdf.setDrawColor(...color)
        this.pdf.setLineWidth(Math.max(0.5, size * PT * 0.05))
        for (const dy of [underline && size * 0.12, strike && -size * 0.28]) {
          if (dy === false) continue
          const y = this.onPage(b.y) + ascent + dy
          this.pdf.line(b.x * PT, y * PT, (b.x + b.w) * PT, y * PT)
        }
      }
      line = null
    }
    const piece = (text: string, r: DOMRect) => {
      if (line && Math.abs(line.top - r.top) < 1) line.right = r.right
      else {
        rule()
        line = { top: r.top, left: r.left, right: r.right }
      }
      this.word(text, this.box(r), ascent, cs, color)
    }
    for (const m of node.data.matchAll(/\S+/gu)) {
      const start = m.index!
      const rects = rectOf(start, start + m[0].length)
      if (rects.length === 1) {
        piece(m[0], rects[0])
        continue
      }
      // A long word broken over lines: go letter by letter.
      let run: { text: string; rect: DOMRect } | null = null
      let i = start
      for (const ch of m[0]) {
        const r = rectOf(i, i + ch.length)[0]
        i += ch.length
        if (!r) continue
        if (run && Math.abs(run.rect.top - r.top) < 1) run = { text: run.text + ch, rect: new DOMRect(run.rect.left, run.rect.top, r.right - run.rect.left, r.height) }
        else {
          if (run) piece(run.text, run.rect)
          run = { text: ch, rect: r }
        }
      }
      if (run) piece(run.text, run.rect)
    }
    rule()
  }

  /** Whether the current PDF font can draw every letter. */
  private canDraw(text: string): boolean {
    const map = (this.pdf.getFont() as unknown as { metadata?: { cmap?: { unicode?: { codeMap?: Record<number, number> } } } }).metadata?.cmap?.unicode?.codeMap
    return !map || [...text].every((c) => c.codePointAt(0)! <= 0xffff && !!map[c.codePointAt(0)!])
  }

  private word(text: string, b: Box, ascent: number, cs: CSSStyleDeclaration, color: Rgb) {
    const y = this.onPage(b.y)
    const size = parseFloat(cs.fontSize)
    this.setFont(cs.fontFamily, styleName(cs), size)
    if (!this.canDraw(text)) {
      // Emoji and scripts the font doesn't have: draw them as a small sharp picture.
      const k = 4
      const pad = 2
      const c = document.createElement('canvas')
      c.width = Math.ceil((b.w + pad * 2) * k)
      c.height = Math.ceil((b.h + pad * 2) * k)
      const ctx = c.getContext('2d')!
      ctx.scale(k, k)
      ctx.font = cssFont(cs)
      ctx.fillStyle = `rgb(${color.join(',')})`
      ctx.fillText(text, pad, pad + ascent)
      this.pdf.addImage(c.toDataURL('image/png'), 'PNG', (b.x - pad) * PT, (y - pad) * PT, (c.width / k) * PT, (c.height / k) * PT)
      return
    }
    this.pdf.setTextColor(...color)
    // Kerning on screen can make a word a touch narrower than the PDF would.
    const off = (b.w * PT - this.pdf.getTextWidth(text)) / [...text].length
    this.pdf.text(text, b.x * PT, (y + ascent) * PT, { charSpace: Math.abs(off) > 0.002 ? off : 0 })
  }

  private picture(img: HTMLImageElement) {
    const b = this.box(img.getBoundingClientRect())
    if (!b.w || !b.h) return
    try {
      if (!img.naturalWidth) throw new Error('not loaded')
      // object-fit: contain
      const k = Math.min(b.w / img.naturalWidth, b.h / img.naturalHeight)
      const [w, h] = [img.naturalWidth * k, img.naturalHeight * k]
      let src = img.src
      if (!/^data:image\/(png|jpe?g)/.test(src)) {
        const c = document.createElement('canvas')
        c.width = img.naturalWidth
        c.height = img.naturalHeight
        c.getContext('2d')!.drawImage(img, 0, 0)
        src = c.toDataURL('image/png')
      }
      const y = this.onPage(b.y)
      this.pdf.addImage(src, src.startsWith('data:image/png') ? 'PNG' : 'JPEG', (b.x + (b.w - w) / 2) * PT, (y + (b.h - h) / 2) * PT, w * PT, h * PT)
    } catch {
      this.missing++
    }
  }

  private marker(li: HTMLElement) {
    const list = li.parentElement!
    const r = li.getBoundingClientRect()
    const box = li.querySelector<HTMLInputElement>(':scope > label input')
    if (box) {
      const b = this.box(box.getBoundingClientRect())
      const y = this.onPage(b.y)
      this.pdf.setDrawColor(90, 90, 90)
      this.pdf.setLineWidth(0.8)
      this.pdf.roundedRect(b.x * PT, y * PT, b.w * PT, b.h * PT, 1.5, 1.5, 'S')
      if (box.checked) {
        const at = (fx: number, fy: number) => [(b.x + b.w * fx) * PT, (y + b.h * fy) * PT] as const
        this.pdf.setLineWidth(1.2)
        this.pdf.line(...at(0.22, 0.52), ...at(0.42, 0.74))
        this.pdf.line(...at(0.42, 0.74), ...at(0.8, 0.26))
      }
      return
    }
    const cs = getComputedStyle(li)
    const own = (name: string) => cs.getPropertyValue(name).trim()
    const first = li.querySelector<HTMLElement>('p, h1, h2, h3, h4') ?? li
    const text = this.textNodes(first)[0]
    const tcs = getComputedStyle(text?.parentElement ?? first)
    let top = first.getBoundingClientRect().top + (parseFloat(getComputedStyle(first).paddingTop) || 0)
    if (text) {
      const range = document.createRange()
      range.selectNodeContents(text)
      top = range.getClientRects()[0]?.top ?? top
    }
    const b = this.box(new DOMRect(r.left, top, 0, 0))
    const baseline = this.onPage(b.y) + ascentOf(tcs)
    // --mk-size is in points or pixels; without it the marker is the list's own size.
    const mk = own('--mk-size')
    const size = mk ? parseFloat(mk) / (mk.endsWith('pt') ? PT : 1) : parseFloat(cs.fontSize)
    const color = parseColor(own('--mk-color') || cs.color) ?? ([0, 0, 0] as Rgb)
    this.pdf.setFillColor(...color)
    this.pdf.setDrawColor(...color)
    this.pdf.setTextColor(...color)
    if (list.tagName === 'UL') {
      const x = (b.x - size * 0.68) * PT
      const y = (baseline - size * 0.33) * PT
      const rad = size * 0.16 * PT
      if (cs.listStyleType === 'square') this.pdf.rect(x - rad, y - rad, rad * 2, rad * 2, 'F')
      else {
        this.pdf.setLineWidth(0.6)
        this.pdf.circle(x, y, rad, cs.listStyleType === 'circle' ? 'S' : 'F')
      }
      return
    }
    const n = (Number(list.getAttribute('start')) || 1) + [...list.children].filter((c) => c.tagName === 'LI').indexOf(li)
    this.setFont(own('--mk-font') || cs.fontFamily, own('--mk-weight') === '700' ? 'bold' : 'normal', size)
    this.pdf.text(numberText(cs.listStyleType, n), (b.x - size * 0.28) * PT, baseline * PT, { align: 'right' })
  }
}

/** Make the PDF. `missing` counts pictures that had to be left out. */
export async function buildDocumentPdf(script: Script): Promise<{ blob: Blob; pages: number; missing: number }> {
  const p = new Painter(script)
  const out = await p.run()
  return { ...out, missing: p.missing }
}
