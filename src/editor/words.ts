import type { Editor } from '@tiptap/react'
import type { Mark } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'

/** Word helpers shared by the right-click menu and the Thesaurus tab. */

export const wordHippoUrl = (word: string) => `https://www.wordhippo.com/what-is/another-word-for/${encodeURIComponent(word.toLowerCase().replace(/ /g, '_'))}.html`

/** Match the case of the word being replaced: WALKED -> STROLLED, Walked -> Strolled. */
export function matchCase(original: string, replacement: string): string {
  const isUpper = (s: string) => s === s.toUpperCase() && s !== s.toLowerCase()
  if (original.length > 1 && isUpper(original)) return replacement.toUpperCase()
  if (original[0] && isUpper(original[0])) return replacement[0].toUpperCase() + replacement.slice(1)
  return replacement
}

/** Letters (any language) with inner apostrophes or hyphens: don't, re-enter, café. */
const WORD_CHAR = /[\p{L}'’-]/u
export const WORD_RE = /^\p{L}+(?:['’-]\p{L}+)*$/u

/** The word under a document position, or null when it's not on a word. */
export function wordAt(editor: Editor, pos: number): { word: string; from: number; to: number } | null {
  const $pos = editor.state.doc.resolve(pos)
  const parent = $pos.parent
  if (!parent.isTextblock) return null
  const start = $pos.start()
  // One character per leaf (hard break) so string offsets line up with document positions.
  const text = parent.textBetween(0, parent.content.size, undefined, '\n')
  let a = pos - start
  let b = a
  while (a > 0 && WORD_CHAR.test(text[a - 1])) a--
  while (b < text.length && WORD_CHAR.test(text[b])) b++
  while (a < b && /['’-]/.test(text[a])) a++
  while (b > a && /['’-]/.test(text[b - 1])) b--
  const word = text.slice(a, b)
  if (!WORD_RE.test(word) || word.length > 40) return null
  return { word, from: start + a, to: start + b }
}

/**
 * Ctrl+U / Cmd+U: the selection, or else the word at the cursor, in UPPERCASE.
 * Text is swapped node by node so bold, italic, color and other marks stay put,
 * and the selection (or cursor) is kept where it was.
 */
export function uppercaseAtCursor(editor: Editor): boolean {
  const { state, view } = editor
  const sel = state.selection
  let from = sel.from
  let to = sel.to
  if (sel.empty) {
    const w = wordAt(editor, sel.from)
    if (!w) return true // Nothing to change, but still keep the browser's Ctrl+U away.
    from = w.from
    to = w.to
  }
  const parts: { from: number; to: number; text: string; marks: readonly Mark[] }[] = []
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText || !node.text) return
    const a = Math.max(from, pos)
    const b = Math.min(to, pos + node.text.length)
    const text = node.text.slice(a - pos, b - pos)
    const upper = text.toUpperCase()
    if (upper !== text) parts.push({ from: a, to: b, text: upper, marks: node.marks })
  })
  if (!parts.length) return true
  const tr = state.tr
  // Last first, so earlier positions stay valid even if a letter grows (ß -> SS).
  for (const p of parts.reverse()) tr.replaceWith(p.from, p.to, state.schema.text(p.text, p.marks))
  // A cursor inside the word stays where it was instead of jumping to the word's end.
  if (sel.empty) tr.setSelection(TextSelection.create(tr.doc, Math.min(sel.from, tr.mapping.map(to))))
  view.dispatch(tr.scrollIntoView())
  return true
}
