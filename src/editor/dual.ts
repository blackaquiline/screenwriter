import type { Editor } from '@tiptap/core'
import { docToBlocks } from '../lib/docModel'
import { blockText, characterName, findDualPairs, speechCue, speechEnd } from '../lib/layout'

/**
 * What the right-click menu can do about dual dialogue for the speech at a block:
 * split an existing pair, pair it with the speech right before it (preferred, it goes
 * on the right), or pair it with the speech right after it.
 */
export type DualAction =
  | { kind: 'remove'; cuePos: number; names: [string, string] }
  | { kind: 'make'; cuePos: number; names: [string, string] }
  | { kind: 'none' }

export function dualActionAt(editor: Editor, blockIndex: number): DualAction | null {
  const { blocks, positions } = docToBlocks(editor.state.doc)
  const cue = speechCue(blocks, blockIndex)
  if (cue < 0) return null
  const name = (i: number) => characterName(blockText(blocks[i])) || 'UNNAMED'
  const pairs = findDualPairs(blocks)
  const paired = (i: number) => pairs.some((p) => p.left === i || p.right === i)

  const mine = pairs.find((p) => p.left === cue || p.right === cue)
  if (mine) return { kind: 'remove', cuePos: positions[mine.right], names: [name(mine.left), name(mine.right)] }

  const prev = cue > 0 ? speechCue(blocks, cue - 1) : -1
  if (prev >= 0 && !paired(prev)) return { kind: 'make', cuePos: positions[cue], names: [name(prev), name(cue)] }

  const next = speechEnd(blocks, cue)
  if (blocks[next]?.type === 'character' && !paired(next)) return { kind: 'make', cuePos: positions[next], names: [name(cue), name(next)] }

  return { kind: 'none' }
}

/** Mark (or unmark) the cue at `pos` as the right half of dual dialogue. One undo step. */
export function setDual(editor: Editor, pos: number, on: boolean) {
  const node = editor.state.doc.nodeAt(pos)
  if (!node || node.attrs.type !== 'character') return
  editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, dual: on }).scrollIntoView())
}
