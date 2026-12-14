import type { Editor } from '@tiptap/core'
import { docToBlocks } from '../lib/docModel'
import { blockText, characterName, findDualPairs, speechCue, speechEnd } from '../lib/layout'
import type { Block } from '../lib/types'

/**
 * What the right-click menu can do about dual dialogue for the speech at a block:
 * split an existing pair, pair it with the speech before it (preferred, it goes on the
 * right), or pair it with the speech after it. Empty lines between the two speeches
 * don't count as being in the way; they're removed when the pair is made.
 * When nothing can be paired, `reason` says why, in words for the menu.
 */
export type DualAction =
  | { kind: 'remove'; cuePos: number; names: [string, string] }
  | { kind: 'make'; cuePos: number; names: [string, string]; emptyBlocks: number[] }
  | { kind: 'none'; reason: string }

const isEmpty = (b: Block) => b.type !== 'character' && !blockText(b).trim()

export function dualActionAt(editor: Editor, blockIndex: number): DualAction | null {
  const { blocks, positions } = docToBlocks(editor.state.doc)
  const cue = speechCue(blocks, blockIndex)
  if (cue < 0) return null
  const name = (i: number) => characterName(blockText(blocks[i])) || 'UNNAMED'
  const pairs = findDualPairs(blocks)
  const pairOf = (i: number) => pairs.find((p) => p.left === i || p.right === i)

  const mine = pairOf(cue)
  if (mine) return { kind: 'remove', cuePos: positions[mine.right], names: [name(mine.left), name(mine.right)] }

  const reasons: string[] = []

  // The speech before: skip empty lines, stop at anything else.
  let k = cue - 1
  while (k >= 0 && isEmpty(blocks[k])) k--
  const prev = k >= 0 ? speechCue(blocks, k) : -1
  if (prev >= 0) {
    const p = pairOf(prev)
    if (!p) return { kind: 'make', cuePos: positions[cue], names: [name(prev), name(cue)], emptyBlocks: range(k + 1, cue) }
    reasons.push(`${name(prev)}'s speech above is already dual dialogue with ${name(p.left === prev ? p.right : p.left)}.`)
  } else if (k >= 0 && blocks[k].type !== 'scene') {
    reasons.push(`To pair with the speech above, remove the ${blocks[k].type === 'action' ? 'action' : blocks[k].type} line between them first.`)
  }

  // The speech after.
  const end = speechEnd(blocks, cue)
  let n = end
  while (n < blocks.length && isEmpty(blocks[n])) n++
  if (blocks[n]?.type === 'character') {
    if (!pairOf(n)) return { kind: 'make', cuePos: positions[n], names: [name(cue), name(n)], emptyBlocks: range(end, n) }
    if (!reasons.length) reasons.push(`${name(n)}'s speech below is already dual dialogue.`)
  }

  return {
    kind: 'none',
    reason: reasons[0] ?? 'Dual dialogue needs two characters speaking back to back. Write the other speech right before or after this one.',
  }
}

function range(from: number, to: number): number[] {
  const out: number[] = []
  for (let i = from; i < to; i++) out.push(i)
  return out
}

/** Mark (or unmark) the cue at `pos` as the right half of dual dialogue. One undo step. */
export function setDual(editor: Editor, action: Exclude<DualAction, { kind: 'none' }>) {
  const { state } = editor
  const node = state.doc.nodeAt(action.cuePos)
  if (!node || node.attrs.type !== 'character') return
  let tr = state.tr.setNodeMarkup(action.cuePos, undefined, { ...node.attrs, dual: action.kind === 'make' })
  if (action.kind === 'make' && action.emptyBlocks.length) {
    // Drop the empty lines between the two speeches, last first so positions stay valid.
    const { positions } = docToBlocks(state.doc)
    for (const i of [...action.emptyBlocks].reverse()) {
      const pos = positions[i]
      tr = tr.delete(tr.mapping.map(pos), tr.mapping.map(pos + state.doc.child(i).nodeSize))
    }
  }
  editor.view.dispatch(tr.scrollIntoView())
}
