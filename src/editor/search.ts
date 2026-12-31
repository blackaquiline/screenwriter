import { Extension } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { cueNameRange } from '../lib/docModel'
import { ELEMENT_SPECS, type ElementType } from '../lib/types'

/** What to look for, and where. */
export interface SearchQuery {
  find: string
  matchCase: boolean
  wholeWord: boolean
  regex: boolean
  /** Element types to search. Empty means every element. */
  elements: ElementType[]
  /** Only lines spoken by this character: their cues, parentheticals and dialogue. */
  speaker: string | null
  /** In character cues, skip extensions like (V.O.) and (CONT'D) and match the name only. */
  cueNameOnly: boolean
}

export interface SearchMatch {
  from: number
  to: number
  /** Capture groups, for $1 style replacements in regex mode. */
  groups: (string | undefined)[]
  named?: Record<string, string | undefined>
}

export interface SearchState {
  query: SearchQuery | null
  /** Limit to this document range (a scene or a selection); null means the whole script. */
  range: { from: number; to: number } | null
  matches: SearchMatch[]
  current: number
  error: string | null
  /** True when the match list was cut off at MAX_MATCHES. */
  capped: boolean
  decorations: DecorationSet
}

export const searchKey = new PluginKey<SearchState>('screenplaySearch')
const MAX_MATCHES = 5000
const WORD = 'A-Za-z0-9_\\u00C0-\\u024F\\u0400-\\u04FF'

const SPACE_CHARS = /[ \t\u00A0\u2000-\u200A\u202F\u205F\u3000]/g
const ANY_SPACE = '[ \\t\\n\\u00A0\\u2000-\\u200A\\u202F\\u205F\\u3000]'

export const EMPTY_QUERY: SearchQuery = {
  find: '',
  matchCase: false,
  wholeWord: false,
  regex: false,
  elements: [],
  speaker: null,
  cueNameOnly: false,
}

/** Build the RegExp for a query. Throws on an invalid regular expression. */
export function buildRegExp(q: SearchQuery): RegExp | null {
  if (!q.find) return null
  // In plain mode a typed space also matches the other spaces a script can hold: non-breaking
  // spaces from pasted or imported text, tabs, and a line break inside the same element.
  let source = q.regex ? q.find : q.find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(SPACE_CHARS, ANY_SPACE)
  if (q.wholeWord) source = `(?<![${WORD}])(?:${source})(?![${WORD}])`
  return new RegExp(source, q.matchCase ? 'g' : 'gi')
}

/** A block's text with each inline leaf (line break) as one "\n", so offsets equal positions. */
function blockText(node: PMNode) {
  return node.textBetween(0, node.content.size, undefined, '\n')
}

export function findMatches(doc: PMNode, q: SearchQuery, range: { from: number; to: number } | null): { matches: SearchMatch[]; capped: boolean } {
  const pattern = buildRegExp(q)
  const matches: SearchMatch[] = []
  if (!pattern) return { matches, capped: false }
  const re = pattern
  const speakerName = q.speaker?.toUpperCase() ?? null
  let speaker: string | null = null
  let capped = false
  doc.descendants((node, pos) => {
    if (capped) return false
    if (!node.isTextblock) return // a document's list, quote or table: look inside
    searchBlock(node, pos)
    return false
  })
  return { matches, capped }

  function searchBlock(node: PMNode, pos: number) {
    const type = (node.attrs.type as ElementType) ?? 'action'
    const text = blockText(node)
    // Track who is talking, for the "spoken by" filter.
    if (type === 'character') speaker = cueNameRange(text)?.name ?? null
    else if (type !== 'dialogue' && type !== 'parenthetical') speaker = null
    if (q.elements.length && !q.elements.includes(type)) return
    if (speakerName && (speaker !== speakerName || !['character', 'dialogue', 'parenthetical'].includes(type))) return
    const start = pos + 1
    if (range && (start + node.content.size < range.from || start > range.to)) return

    // Scene headings, cues, transitions and shots show in capitals, so match what is on screen.
    const upper = ELEMENT_SPECS[type]?.upper
    const shown = upper ? text.toUpperCase() : text
    const hay = shown.length === text.length ? shown : text
    let lo = 0
    let hi = hay.length
    if (type === 'character' && q.cueNameOnly) {
      const r = cueNameRange(text)
      if (!r) return
      lo = r.from
      hi = r.to
    }
    re.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(hay))) {
      if (m[0].length === 0) {
        re.lastIndex++
        continue
      }
      const a = m.index
      const b = a + m[0].length
      if (a < lo || b > hi) continue
      const from = start + a
      const to = start + b
      if (range && (from < range.from || to > range.to)) continue
      matches.push({ from, to, groups: m.slice(1), named: m.groups })
      if (matches.length >= MAX_MATCHES) {
        capped = true
        return
      }
    }
  }
}

/** Expand $&, $1..$99, $<name> and $$ in a regex replacement. */
export function expandReplacement(repl: string, matched: string, m: SearchMatch): string {
  return repl.replace(/\$(\$|&|<([^>]+)>|(\d{1,2}))/g, (all, tok: string, name?: string, num?: string) => {
    if (tok === '$') return '$'
    if (tok === '&') return matched
    if (name !== undefined) return m.named?.[name] ?? ''
    if (num !== undefined) {
      const i = Number(num)
      return i >= 1 && i <= m.groups.length ? (m.groups[i - 1] ?? '') : all
    }
    return all
  })
}

/** Give the replacement the same capitalisation as the text it replaces. */
export function matchCasing(source: string, repl: string): string {
  const letters = source.replace(/[^\p{L}]/gu, '')
  if (!letters) return repl
  if (letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return repl.toUpperCase()
  if (letters === letters.toLowerCase()) return repl.toLowerCase()
  const first = letters[0]
  const rest = letters.slice(1)
  if (first === first.toUpperCase() && rest === rest.toLowerCase()) {
    // Capitalise the first letter, even when the replacement starts with a space.
    const lower = repl.toLowerCase()
    const i = lower.search(/\p{L}/u)
    return i < 0 ? lower : lower.slice(0, i) + lower.charAt(i).toUpperCase() + lower.slice(i + 1)
  }
  return repl
}

export interface ReplaceOptions {
  replace: string
  preserveCase: boolean
}

function replacementFor(state: EditorState, q: SearchQuery, m: SearchMatch, opts: ReplaceOptions) {
  const matched = state.doc.textBetween(m.from, m.to, undefined, '\n')
  let out = q.regex ? expandReplacement(opts.replace, matched, m) : opts.replace
  if (opts.preserveCase) out = matchCasing(matched, out)
  return out
}

function replaceIn(tr: Transaction, from: number, to: number, text: string) {
  if (text) tr.insertText(text, from, to)
  else tr.delete(from, to)
}

function decorate(doc: PMNode, matches: SearchMatch[], current: number) {
  if (!matches.length) return DecorationSet.empty
  return DecorationSet.create(
    doc,
    matches.map((m, i) => Decoration.inline(m.from, m.to, { class: i === current ? 'search-match search-current' : 'search-match' })),
  )
}

type Meta =
  | { type: 'set'; query: SearchQuery | null; range?: { from: number; to: number } | null; near?: number }
  | { type: 'current'; index: number }

function compute(doc: PMNode, query: SearchQuery | null, range: SearchState['range'], near: number | null, prevCurrent: number): SearchState {
  if (!query || !query.find) return { query, range, matches: [], current: -1, error: null, capped: false, decorations: DecorationSet.empty }
  try {
    const { matches, capped } = findMatches(doc, query, range)
    let current = -1
    if (matches.length) {
      if (near !== null) {
        current = matches.findIndex((m) => m.to > near)
        if (current < 0) current = 0
      } else current = Math.min(Math.max(prevCurrent, 0), matches.length - 1)
    }
    return { query, range, matches, current, error: null, capped, decorations: decorate(doc, matches, current) }
  } catch (e) {
    return { query, range, matches: [], current: -1, error: (e as Error).message.replace(/^Invalid regular expression: /, ''), capped: false, decorations: DecorationSet.empty }
  }
}

export const searchPlugin = new Plugin<SearchState>({
  key: searchKey,
  state: {
    init: (): SearchState => ({ query: null, range: null, matches: [], current: -1, error: null, capped: false, decorations: DecorationSet.empty }),
    apply(tr, prev, _old, state) {
      const meta = tr.getMeta(searchKey) as Meta | undefined
      if (meta?.type === 'set') {
        const range = meta.range === undefined ? prev.range : meta.range
        return compute(state.doc, meta.query, range, meta.near ?? state.selection.from, prev.current)
      }
      if (meta?.type === 'current') {
        if (!prev.matches.length) return prev
        const n = prev.matches.length
        const current = ((meta.index % n) + n) % n
        return { ...prev, current, decorations: decorate(state.doc, prev.matches, current) }
      }
      if (tr.docChanged && prev.query) {
        const range = prev.range ? { from: tr.mapping.map(prev.range.from, -1), to: tr.mapping.map(prev.range.to, 1) } : null
        return compute(state.doc, prev.query, range, null, prev.current)
      }
      return prev
    },
  },
  props: {
    decorations: (state) => searchKey.getState(state)?.decorations,
  },
})

export const ScreenplaySearch = Extension.create({
  name: 'screenplaySearch',
  addProseMirrorPlugins: () => [searchPlugin],
})

// ---------- Commands used by the find panel ----------

export function getSearch(view: EditorView): SearchState {
  return searchKey.getState(view.state)!
}

export function setSearch(view: EditorView, query: SearchQuery | null, range?: { from: number; to: number } | null) {
  view.dispatch(view.state.tr.setMeta(searchKey, { type: 'set', query, range } satisfies Meta).setMeta('addToHistory', false))
}

/** Move to the next (dir 1) or previous (dir -1) match and select it. */
export function gotoMatch(view: EditorView, dir: 1 | -1): boolean {
  const s = getSearch(view)
  if (!s.matches.length) return false
  const sel = view.state.selection
  const cur = s.matches[s.current]
  let index: number
  // If the selection is not on the current match (the writer clicked elsewhere), go from the cursor.
  if (cur && sel.from === cur.from && sel.to === cur.to) index = s.current + dir
  else if (dir === 1) {
    index = s.matches.findIndex((m) => m.from >= sel.to)
    if (index < 0) index = 0
  } else {
    index = -1
    for (let i = s.matches.length - 1; i >= 0; i--) if (s.matches[i].to <= sel.from) { index = i; break }
    if (index < 0) index = s.matches.length - 1
  }
  selectMatch(view, index)
  return true
}

export function selectMatch(view: EditorView, index: number) {
  const s = getSearch(view)
  if (!s.matches.length) return
  const n = s.matches.length
  const i = ((index % n) + n) % n
  const m = s.matches[i]
  const tr = view.state.tr.setMeta(searchKey, { type: 'current', index: i } satisfies Meta).setSelection(TextSelection.create(view.state.doc, m.from, m.to))
  view.dispatch(tr)
  scrollToCurrent(view)
}

export function scrollToCurrent(view: EditorView) {
  requestAnimationFrame(() => {
    const el = view.dom.querySelector('.search-current')
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  })
}

/** Replace the current match, then select the next one. Returns false if nothing was replaced. */
export function replaceCurrent(view: EditorView, opts: ReplaceOptions): boolean {
  const s = getSearch(view)
  const m = s.matches[s.current]
  if (!m || !s.query) return false
  const sel = view.state.selection
  // First press selects the match, like most editors, so nothing changes unseen.
  if (sel.from !== m.from || sel.to !== m.to) {
    selectMatch(view, s.current)
    return false
  }
  const text = replacementFor(view.state, s.query, m, opts)
  const tr = view.state.tr
  replaceIn(tr, m.from, m.to, text)
  const after = m.from + text.length
  tr.setSelection(TextSelection.create(tr.doc, after))
  view.dispatch(tr)
  // The plugin recomputed the matches; move to the one after the replaced text.
  const next = getSearch(view)
  if (next.matches.length) {
    let i = next.matches.findIndex((x) => x.from >= after)
    if (i < 0) i = 0
    selectMatch(view, i)
  }
  return true
}

/** Replace every match in one step, so a single undo brings them all back. */
export function replaceAll(view: EditorView, opts: ReplaceOptions): number {
  const s = getSearch(view)
  if (!s.query || !s.matches.length) return 0
  const tr = view.state.tr
  for (let i = s.matches.length - 1; i >= 0; i--) {
    const m = s.matches[i]
    replaceIn(tr, m.from, m.to, replacementFor(view.state, s.query, m, opts))
  }
  view.dispatch(tr.scrollIntoView())
  return s.matches.length
}
