import type { Editor } from '@tiptap/core'
import type { EditorState } from '@tiptap/pm/state'
import { TextSelection } from '@tiptap/pm/state'
import { docToBlocks } from '../lib/docModel'
import { findDualPairs, speechCue, speechEnd, type DualPair } from '../lib/layout'

/**
 * Dual Dialogue is its own element: two characters speaking at the same time, side by
 * side. Underneath it is two speeches (name + dialogue each) with the second name
 * marked `dual`, so printing, exports and imports all understand it.
 */
export const DUAL_LABEL = 'Dual Dialogue'
export const DUAL_SHORTCUT = 8

export function dualPairAt(state: EditorState, blockIndex: number): Omit<DualPair, 'leftLines' | 'rightLines'> | null {
  const { blocks } = docToBlocks(state.doc)
  return findDualPairs(blocks).find((p) => blockIndex >= p.left && blockIndex < p.end) ?? null
}

export function inDualDialogue(editor: Editor): boolean {
  const { $from } = editor.state.selection
  if ($from.depth < 1) return false
  return !!dualPairAt(editor.state, $from.index(0))
}

/**
 * Choose the Dual Dialogue element at the cursor:
 * - inside dual dialogue: turn it back into two ordinary speeches, one after the other;
 * - inside a speech: that speech becomes the left side, with an empty right side to type into;
 * - anywhere else: a new, empty Dual Dialogue (on this line if it's empty, else after it).
 */
export function toggleDualDialogue(editor: Editor): boolean {
  const { state, view } = editor
  const { $from } = state.selection
  if ($from.depth < 1) return false
  const index = $from.index(0)
  const { blocks, positions } = docToBlocks(state.doc)
  const schema = state.schema
  const block = (type: string, dual = false) => schema.nodes.block.create({ type, dual })

  const pair = findDualPairs(blocks).find((p) => index >= p.left && index < p.end)
  if (pair) {
    const node = state.doc.child(pair.right)
    view.dispatch(state.tr.setNodeMarkup(positions[pair.right], undefined, { ...node.attrs, dual: false }).scrollIntoView())
    return true
  }

  const cue = speechCue(blocks, index)
  if (cue >= 0) {
    const end = speechEnd(blocks, cue)
    const at = end < blocks.length ? positions[end] : state.doc.content.size
    const tr = state.tr.insert(at, [block('character', true), block('dialogue')])
    tr.setSelection(TextSelection.create(tr.doc, at + 1))
    view.dispatch(tr.scrollIntoView())
    return true
  }

  const here = state.doc.child(index)
  const nodes = [block('character'), block('dialogue'), block('character', true), block('dialogue')]
  const start = positions[index]
  const tr = here.content.size === 0 ? state.tr.replaceWith(start, start + here.nodeSize, nodes) : state.tr.insert(start + here.nodeSize, nodes)
  const at = here.content.size === 0 ? start : start + here.nodeSize
  tr.setSelection(TextSelection.create(tr.doc, at + 1))
  view.dispatch(tr.scrollIntoView())
  return true
}

/**
 * Enter inside Dual Dialogue moves through it: left name, left dialogue, right name,
 * right dialogue, then a new action line after it. Returns false to let normal Enter run.
 */
export function dualEnter(editor: Editor): boolean {
  const { state, view } = editor
  const { $from, empty } = state.selection
  if (!empty || $from.depth < 1) return false
  const node = $from.parent
  const atEnd = $from.parentOffset === node.content.size
  if (!atEnd) return false
  const index = $from.index(0)
  const pair = dualPairAt(state, index)
  if (!pair) return false
  const { positions } = docToBlocks(state.doc)
  if (index + 1 < pair.end) {
    const next = state.doc.child(index + 1)
    view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, positions[index + 1] + 1 + next.content.size)).scrollIntoView())
    return true
  }
  const at = positions[index] + node.nodeSize
  const tr = state.tr.insert(at, state.schema.nodes.block.create({ type: 'action' }))
  tr.setSelection(TextSelection.create(tr.doc, at + 1))
  view.dispatch(tr.scrollIntoView())
  return true
}
