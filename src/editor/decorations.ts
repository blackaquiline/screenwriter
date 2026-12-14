import { Extension } from '@tiptap/core'
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { cueNameRange, docToBlocks, findNamesInText } from '../lib/docModel'
import { CONTD_SUFFIX, paginate, type PageBreakInfo, type Pagination } from '../lib/layout'
import { ELEMENT_SPECS, PAGE, type Block } from '../lib/types'
import { bridge, REFRESH_META } from './bridge'

export interface LayoutState {
  blocks: Block[]
  positions: number[]
  pagination: Pagination
  decorations: DecorationSet
}

export const layoutKey = new PluginKey<LayoutState>('screenplayLayout')

const LINE_PT = 12

const DUAL_HINTS: Partial<Record<Block['type'], string>> = { character: 'CHARACTER', dialogue: 'Dialogue', parenthetical: '(parenthetical)' }

function pageBreakWidget(info: PageBreakInfo, indentChars: number): HTMLElement {
  const el = document.createElement('span')
  el.className = 'page-break'
  el.contentEditable = 'false'
  el.style.marginLeft = `calc(-${PAGE.leftIn}in - ${indentChars / 10}in)`
  const lines = info.remaining
  const parts: string[] = []
  if (info.more) parts.push(`<span class="pb-line pb-more" style="padding-left:${(PAGE.leftIn + 2.2)}in">(MORE)</span>`)
  parts.push(`<span class="pb-fill" style="height:${lines * LINE_PT}pt"></span>`)
  parts.push(`<span class="pb-margin"></span>`)
  parts.push(`<span class="pb-gap"><span class="pb-gap-label">Page ${info.page}</span></span>`)
  parts.push(`<span class="pb-margin pb-top"><span class="pb-num">${info.page}.</span></span>`)
  if (info.contd) parts.push(`<span class="pb-line" style="padding-left:${(PAGE.leftIn + 2.2)}in">${escapeHtml(info.contd)} (CONT'D)</span>`)
  el.innerHTML = parts.join('')
  return el
}

function endSpacer(lines: number): HTMLElement {
  const el = document.createElement('div')
  el.className = 'page-end'
  el.contentEditable = 'false'
  el.style.height = `${Math.max(0, PAGE.linesPerPage - lines) * LINE_PT}pt`
  return el
}

/**
 * A character's emoji beside their cue. It takes no width, so line wrapping and page
 * breaks stay exactly as they print: it sits in the empty space to the left of the name.
 * Mentions in action and dialogue get the color only, since a badge there crowds the text.
 */
function emojiWidget(emoji: string, where: 'cue' | 'text'): HTMLElement {
  const el = document.createElement('span')
  el.className = `cast-emoji cast-emoji-${where}`
  el.contentEditable = 'false'
  el.setAttribute('aria-hidden', 'true')
  const inner = document.createElement('span')
  inner.textContent = emoji
  el.appendChild(inner)
  return el
}

/** The automatic "(CONT'D)" after a cue: shown, printed, but never part of the name. */
function contdWidget(): HTMLElement {
  const el = document.createElement('span')
  el.className = 'auto-contd'
  el.contentEditable = 'false'
  el.textContent = CONTD_SUFFIX
  el.title = "Added automatically: the same character spoke last. It isn't part of the name."
  return el
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
}

function build(state: EditorState): LayoutState {
  const { doc } = state
  const { blocks, positions } = docToBlocks(doc)
  const pagination = paginate(blocks)
  const decos: Decoration[] = []

  // Page breaks.
  for (const br of pagination.breaks) {
    const pos = positions[br.blockIndex]
    const block = blocks[br.blockIndex]
    if (br.offset === 0) {
      decos.push(
        Decoration.widget(pos, () => pageBreakWidget(br, 0), {
          side: -1,
          key: `pb-${br.page}-${br.remaining}-${br.more}-${br.contd ?? ''}-0`,
          ignoreSelection: true,
        }),
      )
      decos.push(Decoration.node(pos, pos + doc.child(br.blockIndex).nodeSize, { class: 'page-top' }))
    } else {
      const indent = ELEMENT_SPECS[block.type].indent
      decos.push(
        Decoration.widget(pos + 1 + br.offset, () => pageBreakWidget(br, indent), {
          side: -1,
          key: `pb-${br.page}-${br.remaining}-${br.more}-${br.contd ?? ''}-${indent}`,
          ignoreSelection: true,
        }),
      )
    }
  }
  decos.push(
    Decoration.widget(doc.content.size, () => endSpacer(pagination.linesOnLastPage), {
      side: 1,
      key: `end-${pagination.linesOnLastPage}`,
      ignoreSelection: true,
    }),
  )

  // Automatic (CONT'D) after a cue when the same character spoke last.
  pagination.contdCues.forEach((on, i) => {
    if (!on) return
    const end = positions[i] + doc.child(i).nodeSize - 1
    decos.push(Decoration.widget(end, contdWidget, { side: 1, key: 'auto-contd', ignoreSelection: true, marks: [] }))
  })

  // Dual dialogue: narrow columns, with the right speech pulled up beside the left one.
  // Widths match DUAL_SPECS, so the browser wraps each line where the layout says it does.
  for (const pr of pagination.duals) {
    for (let k = pr.left; k < pr.end; k++) {
      const pos = positions[k]
      const right = k >= pr.right
      const style: string[] = []
      if (k === pr.right) style.push(`margin-top:-${pr.leftLines * LINE_PT}pt`)
      if (k === pr.end - 1 && pr.leftLines > pr.rightLines) style.push(`padding-bottom:${(pr.leftLines - pr.rightLines) * LINE_PT}pt`)
      // Empty parts of Dual Dialogue show what goes there, so both sides are easy to find.
      const empty = doc.child(k).content.size === 0
      const hint = empty ? DUAL_HINTS[blocks[k].type] : undefined
      decos.push(
        Decoration.node(pos, pos + doc.child(k).nodeSize, {
          class: `dual ${right ? 'dual-right' : 'dual-left'}${hint ? ' is-empty' : ''}`,
          ...(hint ? { 'data-placeholder': hint } : {}),
          ...(style.length ? { style: style.join(';') } : {}),
        }),
      )
    }
  }

  // Scene numbers.
  if (bridge.sceneNumbers) {
    blocks.forEach((b, i) => {
      const n = pagination.sceneNumbers[i]
      if (b.type === 'scene' && n) {
        const pos = positions[i]
        decos.push(Decoration.node(pos, pos + doc.child(i).nodeSize, { 'data-scene-number': String(n) }))
      }
    })
  }

  // Automatic character name colors and emoji.
  if (bridge.autoColor) {
    const cast = bridge.cast
    const styled = Object.keys(cast).filter((n) => cast[n].color || cast[n].bg || cast[n].emoji)
    if (styled.length) {
      const style = (name: string) => {
        const c = cast[name]
        const s: string[] = []
        if (c.color) s.push(`color:${c.color}`)
        if (c.bg) s.push(`background-color:${c.bg}`)
        return s.join(';')
      }
      const mark = (from: number, to: number, name: string, where: 'cue' | 'text') => {
        const c = cast[name]
        if (c.emoji && where === 'cue') {
          const emoji = c.emoji
          decos.push(
            Decoration.widget(from, () => emojiWidget(emoji, where), { side: -1, key: `emoji-${where}-${emoji}`, ignoreSelection: true, marks: [] }),
          )
        }
        if (c.color || c.bg) decos.push(Decoration.inline(from, to, { class: `auto-char${c.bg ? ' has-bg' : ''}`, style: style(name) }))
      }
      blocks.forEach((b, i) => {
        const text = b.runs.map((r) => r.text).join('')
        const base = positions[i] + 1
        if (b.type === 'character') {
          const m = cueNameRange(text)
          if (m && cast[m.name] && styled.includes(m.name)) mark(base + m.from, base + m.to, m.name, 'cue')
        } else if (bridge.autoColorInText && (b.type === 'action' || b.type === 'dialogue' || b.type === 'parenthetical')) {
          for (const m of findNamesInText(text, styled, { possessive: true })) mark(base + m.from, base + m.to, m.name, 'text')
        }
      })
    }
  }

  return { blocks, positions, pagination, decorations: DecorationSet.create(doc, decos) }
}

export const ScreenplayLayout = Extension.create({
  name: 'screenplayLayout',
  addProseMirrorPlugins() {
    return [
      new Plugin<LayoutState>({
        key: layoutKey,
        state: {
          init: (_config, state) => build(state),
          apply(tr, prev, _old, state) {
            if (tr.docChanged || tr.getMeta(REFRESH_META)) return build(state)
            return prev
          },
        },
        props: {
          decorations(state) {
            return layoutKey.getState(state)?.decorations
          },
        },
      }),
    ]
  },
})
