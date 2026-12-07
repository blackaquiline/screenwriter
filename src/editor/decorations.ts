import { Extension } from '@tiptap/core'
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { cueNameRange, docToBlocks, findNamesInText } from '../lib/docModel'
import { paginate, type PageBreakInfo, type Pagination } from '../lib/layout'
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

  // Automatic character name colors.
  if (bridge.autoColor) {
    const cast = bridge.cast
    const colored = Object.keys(cast).filter((n) => cast[n].color || cast[n].bg)
    if (colored.length) {
      const style = (name: string) => {
        const c = cast[name]
        const s: string[] = []
        if (c.color) s.push(`color:${c.color}`)
        if (c.bg) s.push(`background-color:${c.bg}`)
        return s.join(';')
      }
      blocks.forEach((b, i) => {
        const text = b.runs.map((r) => r.text).join('')
        const base = positions[i] + 1
        if (b.type === 'character') {
          const m = cueNameRange(text)
          if (m && cast[m.name] && (cast[m.name].color || cast[m.name].bg)) {
            decos.push(Decoration.inline(base + m.from, base + m.to, { class: `auto-char${cast[m.name].bg ? ' has-bg' : ''}`, style: style(m.name) }))
          }
        } else if (bridge.autoColorInText && (b.type === 'action' || b.type === 'dialogue' || b.type === 'parenthetical')) {
          for (const m of findNamesInText(text, colored)) {
            decos.push(Decoration.inline(base + m.from, base + m.to, { class: `auto-char${cast[m.name].bg ? ' has-bg' : ''}`, style: style(m.name) }))
          }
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
