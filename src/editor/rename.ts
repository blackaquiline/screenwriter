import type { EditorView } from '@tiptap/pm/view'
import { cueNameRange, docToBlocks, findNamesInText, parseHeading } from '../lib/docModel'

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

interface Edit {
  from: number
  to: number
  text: string
}

/** "MARY JANE" becomes "Mary Jane", for mentions written in mixed case. */
function titleCase(s: string) {
  return s.toLowerCase().replace(/(^|[\s\-'’.])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase())
}

/**
 * The new name in the same style as the text it replaces: all caps stays all caps,
 * and a mention like "Maya" gets the new name as the writer typed it (or in title
 * case when they typed it in capitals).
 */
function styled(matched: string, next: string) {
  const letters = matched.replace(/[^\p{L}]/gu, '')
  if (letters && letters === letters.toUpperCase() && letters !== letters.toLowerCase() && letters.length > 1) return next.toUpperCase()
  return next === next.toUpperCase() ? titleCase(next) : next
}

/** Apply edits back to front in one transaction, so a single undo restores everything. */
function apply(view: EditorView, edits: Edit[]): number {
  if (!edits.length) return 0
  const tr = view.state.tr
  for (const e of [...edits].sort((a, b) => b.from - a.from)) tr.insertText(e.text, e.from, e.to)
  view.dispatch(tr)
  return edits.length
}

/**
 * Rename a character everywhere: every cue (keeping extensions like (V.O.)), and every
 * mention in action, dialogue, parentheticals, scene headings, shots and transitions,
 * including possessives such as Maya's. Mentions must start with a capital letter, as
 * with the automatic colors, so a name like "Will" leaves the word "will" alone.
 * Returns the number of places changed.
 */
export function renameCharacter(view: EditorView, oldName: string, newName: string): number {
  const from = oldName.trim().toUpperCase()
  const to = newName.trim().replace(/\s+/g, ' ')
  if (!from || !to || from === to.toUpperCase()) return 0
  const { blocks, positions } = docToBlocks(view.state.doc)
  const edits: Edit[] = []
  blocks.forEach((b, i) => {
    const text = b.runs.map((r) => r.text).join('')
    const base = positions[i] + 1
    if (b.type === 'character') {
      const m = cueNameRange(text)
      if (m?.name === from) edits.push({ from: base + m.from, to: base + m.to, text: styled(text.slice(m.from, m.to), to.toUpperCase()) })
      return
    }
    for (const m of findNamesInText(text, [from])) edits.push({ from: base + m.from, to: base + m.to, text: styled(text.slice(m.from, m.to), to) })
  })
  return apply(view, edits)
}

/**
 * Rename a location in every scene heading set there. Headings for its sub-locations
 * ("HOUSE - KITCHEN" when renaming "HOUSE") follow along. Returns the number of headings changed.
 */
export function renameLocation(view: EditorView, oldName: string, newName: string): number {
  const from = oldName.trim().toUpperCase().replace(/\s+/g, ' ')
  const to = newName.trim().replace(/\s+/g, ' ').toUpperCase()
  if (!from || !to || from === to) return 0
  const { blocks, positions } = docToBlocks(view.state.doc)
  const edits: Edit[] = []
  blocks.forEach((b, i) => {
    if (b.type !== 'scene') return
    const parts = parseHeading(b.runs.map((r) => r.text).join(''))
    if (!parts) return
    const head = new RegExp(`^${escapeRegExp(from).replace(/ /g, '\\s+')}(?=$|\\s+-\\s+)`, 'i').exec(parts.location)
    if (!head) return
    const start = positions[i] + 1 + parts.prefix.length
    edits.push({ from: start, to: start + head[0].length, text: to })
  })
  return apply(view, edits)
}
