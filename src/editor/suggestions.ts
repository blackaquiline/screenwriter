import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { characterName } from '../lib/layout'

export interface SuggestionState {
  active: boolean
  kind: 'scene' | 'character' | null
  items: string[]
  index: number
  /** Range of the block text that an accepted item replaces. */
  from: number
  to: number
  dismissedAt: number | null
}

const EMPTY: SuggestionState = { active: false, kind: null, items: [], index: 0, from: 0, to: 0, dismissedAt: null }

export const suggestionKey = new PluginKey<SuggestionState>('screenplaySuggestions')

const PREFIXES = ['INT. ', 'EXT. ', 'INT./EXT. ', 'EST. ']
const TIMES = ['DAY', 'NIGHT', 'CONTINUOUS', 'LATER', 'MOMENTS LATER', 'MORNING', 'EVENING', 'DAWN', 'DUSK']

function collect(state: EditorState) {
  const characters = new Set<string>()
  const locations = new Set<string>()
  const cursorBlock = state.selection.$from.before()
  state.doc.forEach((node, pos) => {
    if (pos === cursorBlock) return
    const t = node.textContent
    if (node.attrs.type === 'character') {
      const n = characterName(t)
      if (n) characters.add(n)
    } else if (node.attrs.type === 'scene') {
      const m = t.toUpperCase().match(/^(INT\.\/EXT\.|INT\.|EXT\.|EST\.|I\/E\.?)\s*(.*?)(\s+-\s+.*)?$/)
      if (m && m[2]) locations.add(m[2].trim())
    }
  })
  return { characters: [...characters], locations: [...locations] }
}

function compute(state: EditorState, prev: SuggestionState): SuggestionState {
  const { selection } = state
  if (!selection.empty) return EMPTY
  const $from = selection.$from
  const node = $from.parent
  if (node.type.name !== 'block') return EMPTY
  const type = node.attrs.type
  if (type !== 'scene' && type !== 'character') return EMPTY
  // Only suggest when the cursor is at the end of the line.
  if ($from.parentOffset !== node.content.size) return EMPTY
  const start = $from.start()
  const typed = node.textContent
  const upper = typed.toUpperCase()
  if (prev.dismissedAt === start + typed.length) return { ...EMPTY, dismissedAt: prev.dismissedAt }

  let items: string[] = []
  if (type === 'character') {
    if (!upper.trim()) return EMPTY
    const { characters } = collect(state)
    items = characters.filter((c) => c.startsWith(upper.trim()) && c !== upper.trim())
  } else {
    const prefix = PREFIXES.map((p) => p.trim()).find((p) => upper.startsWith(p + ' ') || (upper.startsWith(p) && upper.length > p.length && upper[p.length] === ' '))
    if (!prefix) {
      items = PREFIXES.filter((p) => p.startsWith(upper) && p.trim() !== upper.trim())
    } else {
      const rest = upper.slice(prefix.length).replace(/^\s+/, '')
      const dash = rest.lastIndexOf(' - ')
      if (dash >= 0) {
        const loc = rest.slice(0, dash)
        const t = rest.slice(dash + 3)
        items = TIMES.filter((x) => x.startsWith(t) && x !== t).map((x) => `${prefix} ${loc} - ${x}`)
      } else {
        const { locations } = collect(state)
        items = locations.filter((l) => l.startsWith(rest) && l !== rest).map((l) => `${prefix} ${l} - `)
        if (rest.endsWith(' -') || rest.endsWith(' - ')) items = []
      }
    }
  }
  items = items.slice(0, 8)
  if (!items.length) return EMPTY
  const index = prev.active && prev.kind === type ? Math.min(prev.index, items.length - 1) : 0
  return { active: true, kind: type, items, index, from: start, to: start + node.content.size, dismissedAt: null }
}

export const suggestionPlugin = new Plugin<SuggestionState>({
  key: suggestionKey,
  state: {
    init: () => EMPTY,
    apply(tr, prev, _old, state) {
      const meta = tr.getMeta(suggestionKey) as Partial<SuggestionState> | undefined
      if (meta) return { ...prev, ...meta }
      if (!tr.docChanged && !tr.selectionSet) return prev
      return compute(state, prev)
    },
  },
})

export function acceptSuggestion(view: EditorView): boolean {
  const s = suggestionKey.getState(view.state)
  if (!s?.active || !s.items.length) return false
  const item = s.items[s.index]
  const tr = view.state.tr.insertText(item, s.from, s.to)
  tr.setSelection(TextSelection.create(tr.doc, s.from + item.length))
  view.dispatch(tr)
  return true
}

export function moveSuggestion(view: EditorView, delta: number): boolean {
  const s = suggestionKey.getState(view.state)
  if (!s?.active) return false
  const index = (s.index + delta + s.items.length) % s.items.length
  view.dispatch(view.state.tr.setMeta(suggestionKey, { index }))
  return true
}

export function dismissSuggestion(view: EditorView): boolean {
  const s = suggestionKey.getState(view.state)
  if (!s?.active) return false
  view.dispatch(view.state.tr.setMeta(suggestionKey, { ...EMPTY, dismissedAt: s.to }))
  return true
}

export function pickSuggestion(view: EditorView, index: number) {
  view.dispatch(view.state.tr.setMeta(suggestionKey, { index }))
  acceptSuggestion(view)
  view.focus()
}
