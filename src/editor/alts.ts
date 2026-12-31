import type { Editor } from '@tiptap/core'
import { Fragment } from '@tiptap/pm/model'

/**
 * Alts: alternate versions of a single paragraph (a line of dialogue, an action beat).
 * They live on the block's `alts` attribute as inline TipTap JSON, travel with the
 * script (saves, drafts, cloud), and never print or export.
 */
export type Alt = unknown[]

export function altsOf(editor: Editor, blockPos: number): Alt[] {
  const node = editor.state.doc.nodeAt(blockPos)
  return (node?.attrs.alts as Alt[] | null) ?? []
}

export function altPreview(alt: Alt): string {
  const text = (alt as { text?: string; type?: string }[]).map((n) => (n.type === 'hardBreak' ? ' ' : (n.text ?? ''))).join('')
  return text.trim() || '(empty)'
}

/** Keep a copy of the paragraph as it is now, so it can be rewritten and swapped back. */
export function saveAlt(editor: Editor, blockPos: number): boolean {
  const node = editor.state.doc.nodeAt(blockPos)
  if (!node || !node.isTextblock || !('alts' in node.attrs) || !node.content.size) return false
  const current = node.content.toJSON() as Alt
  const alts = [...altsOf(editor, blockPos), current]
  editor.view.dispatch(editor.state.tr.setNodeMarkup(blockPos, undefined, { ...node.attrs, alts }))
  return true
}

/** Put alt `i` in the script; the text it replaces takes its place in the list. */
export function swapAlt(editor: Editor, blockPos: number, i: number): boolean {
  const { state } = editor
  const node = state.doc.nodeAt(blockPos)
  const alts = altsOf(editor, blockPos)
  if (!node || !alts[i]) return false
  const next = [...alts]
  next[i] = node.content.toJSON() as Alt
  const frag = Fragment.fromJSON(state.schema, alts[i])
  const tr = state.tr.replaceWith(blockPos + 1, blockPos + 1 + node.content.size, frag)
  tr.setNodeMarkup(blockPos, undefined, { ...node.attrs, alts: next })
  editor.view.dispatch(tr)
  return true
}

export function clearAlts(editor: Editor, blockPos: number): boolean {
  const node = editor.state.doc.nodeAt(blockPos)
  if (!node) return false
  editor.view.dispatch(editor.state.tr.setNodeMarkup(blockPos, undefined, { ...node.attrs, alts: null }))
  return true
}
