import type { Editor } from '@tiptap/core'
import { Fragment, type Node as PMNode } from '@tiptap/pm/model'

export interface SceneRange {
  sid: string | null
  heading: string
  /** Position before the scene heading block. */
  from: number
  /** Position after the scene's last block. */
  to: number
}

/** Each scene runs from its heading to the next heading (or the end of the script). */
export function sceneRanges(doc: PMNode): SceneRange[] {
  const out: SceneRange[] = []
  doc.forEach((node, pos) => {
    if (node.attrs.type !== 'scene') return
    if (out.length) out[out.length - 1].to = pos
    out.push({ sid: node.attrs.sid ?? null, heading: node.textContent.toUpperCase(), from: pos, to: doc.content.size })
  })
  return out
}

/**
 * Put the scenes listed in `order` into that order, keeping every other scene where it is.
 * The listed scenes fill the slots they already occupy, in the new order.
 */
export function reorderScenes(editor: Editor, order: string[]): boolean {
  const { state } = editor
  const ranges = sceneRanges(state.doc)
  const wanted = order.filter((sid) => ranges.some((r) => r.sid === sid))
  const slots = ranges.map((r, i) => (r.sid && wanted.includes(r.sid) ? i : -1)).filter((i) => i >= 0)
  if (slots.length < 2) return false
  const bySid = new Map(ranges.map((r) => [r.sid, r]))
  const sequence = ranges.map((r) => r)
  slots.forEach((slot, k) => (sequence[slot] = bySid.get(wanted[k])!))
  if (sequence.every((r, i) => r === ranges[i])) return false

  const start = ranges[0].from
  const end = ranges[ranges.length - 1].to
  const parts: PMNode[] = []
  for (const r of sequence) state.doc.slice(r.from, r.to).content.forEach((n) => parts.push(n))
  editor.view.dispatch(state.tr.replaceWith(start, end, Fragment.fromArray(parts)))
  return true
}

/** Cut a range of the script and return it as block JSON (whole or partial blocks). */
export function cutRange(editor: Editor, from: number, to: number): unknown[] {
  const { state } = editor
  // A selection that covers whole lines takes those lines with it, leaving no empty line behind.
  const $from = state.doc.resolve(from)
  const $to = state.doc.resolve(to)
  if ($from.depth === 1 && $to.depth === 1 && $from.parentOffset === 0 && $to.parentOffset === $to.parent.content.size) {
    from = $from.before(1)
    to = $to.after(1)
  }
  const slice = state.doc.slice(from, to)
  const json: unknown[] = []
  slice.content.forEach((n) => json.push(n.toJSON()))
  let tr = state.tr.delete(from, to)
  if (tr.doc.childCount === 0) tr = tr.insert(0, state.schema.nodes.block.create({ type: 'action' }))
  editor.view.dispatch(tr.scrollIntoView())
  return json
}

/** Insert block JSON at a block boundary. */
export function insertBlocks(editor: Editor, json: unknown[], pos: number) {
  const { state } = editor
  const nodes = json.map((j) => state.schema.nodeFromJSON(j))
  // Scene ids from the stash may clash with scenes already in the script; the id plugin repairs that.
  editor.view.dispatch(state.tr.insert(pos, Fragment.fromArray(nodes)).setMeta('ensureSceneIds', true).scrollIntoView())
}

/** The nearest block boundary to a document position. */
export function blockBoundary(doc: PMNode, pos: number, preferAfter = true): number {
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)))
  if ($pos.depth === 0) return $pos.pos
  if ($pos.parentOffset === 0) return $pos.before(1)
  return preferAfter ? $pos.after(1) : $pos.before(1)
}

export function previewText(json: unknown[], max = 160): string {
  const text = (json as { content?: { text?: string }[] }[])
    .map((b) => (b.content ?? []).map((c) => c.text ?? '').join(''))
    .filter(Boolean)
    .join(' / ')
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}
