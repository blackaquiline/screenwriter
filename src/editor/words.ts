import type { Editor } from '@tiptap/react'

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
