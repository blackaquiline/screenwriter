import { Extension, type Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

/**
 * Bookmarks in the script: one "left off here" mark, plus any number of named
 * markers. Both live on the block's attributes (`leftOff`, `marker`), so they move
 * with the paragraph as text is added above, travel with saves, drafts and the
 * cloud, and never print or export.
 */
export interface MarkerAttr {
  id: string
  name: string
}

export interface BookmarkEntry {
  kind: 'leftOff' | 'marker'
  /** The marker's id ('left-off' for the left-off mark). */
  id: string
  name: string
  /** Position of the block in the document. */
  pos: number
  /** Index of the block among the document's top-level blocks. */
  blockIndex: number
  /** The start of the paragraph's text, for the list. */
  preview: string
}

export const LEFT_OFF_ID = 'left-off'

/** Every bookmark in the document, in script order. */
export function listBookmarks(doc: PMNode): BookmarkEntry[] {
  const out: BookmarkEntry[] = []
  let i = 0
  doc.forEach((node, pos) => {
    const preview = node.textContent.trim().slice(0, 80)
    if (node.attrs.leftOff) out.push({ kind: 'leftOff', id: LEFT_OFF_ID, name: 'Left off here', pos, blockIndex: i, preview })
    const m = node.attrs.marker as MarkerAttr | null
    if (m?.id) out.push({ kind: 'marker', id: m.id, name: m.name, pos, blockIndex: i, preview })
    i++
  })
  return out
}

export function findBookmark(doc: PMNode, id: string): BookmarkEntry | null {
  return listBookmarks(doc).find((b) => b.id === id) ?? null
}

/** The top-level block holding the cursor (or `pos`). */
function blockAt(editor: Editor, at?: number): { node: PMNode; pos: number } | null {
  const $pos = editor.state.doc.resolve(at ?? editor.state.selection.from)
  if ($pos.depth < 1) return null
  const pos = $pos.before(1)
  const node = editor.state.doc.nodeAt(pos)
  return node && 'leftOff' in node.attrs ? { node, pos } : null
}

/** Put the left-off mark on the paragraph at the cursor (or at `at`). Only one exists per script. */
export function setLeftOff(editor: Editor, at?: number): boolean {
  const b = blockAt(editor, at)
  if (!b) return false
  let tr = editor.state.tr
  editor.state.doc.forEach((node, pos) => {
    if (node.attrs.leftOff && pos !== b.pos) tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, leftOff: false })
  })
  tr = tr.setNodeMarkup(b.pos, undefined, { ...b.node.attrs, leftOff: true })
  editor.view.dispatch(tr.setMeta('addToHistory', false))
  return true
}

export function clearLeftOff(editor: Editor): boolean {
  let tr = editor.state.tr
  editor.state.doc.forEach((node, pos) => {
    if (node.attrs.leftOff) tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, leftOff: false })
  })
  if (!tr.docChanged) return false
  editor.view.dispatch(tr.setMeta('addToHistory', false))
  return true
}

/** The paragraph at the cursor (or `at`) holds the left-off mark. */
export function hasLeftOff(editor: Editor, at?: number): boolean {
  return !!blockAt(editor, at)?.node.attrs.leftOff
}

/** The named marker on the paragraph at the cursor (or `at`), if any. */
export function markerAt(editor: Editor, at?: number): MarkerAttr | null {
  return (blockAt(editor, at)?.node.attrs.marker as MarkerAttr | null) ?? null
}

/** A default name for a new marker: the paragraph's first few words. */
export function suggestMarkerName(editor: Editor, at?: number): string {
  const text = blockAt(editor, at)?.node.textContent.trim() ?? ''
  const words = text.split(/\s+/).slice(0, 5).join(' ')
  return (words.length > 40 ? words.slice(0, 40) : words) || 'Marker'
}

/** Add (or rename) the named marker on the paragraph at the cursor (or `at`). Returns its id. */
export function addMarker(editor: Editor, name: string, at?: number): string | null {
  const b = blockAt(editor, at)
  if (!b) return null
  const old = b.node.attrs.marker as MarkerAttr | null
  const id = old?.id ?? Math.random().toString(36).slice(2, 10)
  editor.view.dispatch(editor.state.tr.setNodeMarkup(b.pos, undefined, { ...b.node.attrs, marker: { id, name: name.trim() || 'Marker' } }))
  return id
}

export function renameMarker(editor: Editor, id: string, name: string): boolean {
  const m = findBookmark(editor.state.doc, id)
  const node = m && editor.state.doc.nodeAt(m.pos)
  if (!m || !node || m.kind !== 'marker') return false
  editor.view.dispatch(editor.state.tr.setNodeMarkup(m.pos, undefined, { ...node.attrs, marker: { id, name: name.trim() || 'Marker' } }))
  return true
}

export function removeMarker(editor: Editor, id: string): boolean {
  if (id === LEFT_OFF_ID) return clearLeftOff(editor)
  const m = findBookmark(editor.state.doc, id)
  const node = m && editor.state.doc.nodeAt(m.pos)
  if (!m || !node) return false
  editor.view.dispatch(editor.state.tr.setNodeMarkup(m.pos, undefined, { ...node.attrs, marker: null }))
  return true
}

/** Put the cursor at the end of the bookmarked paragraph and scroll it to the middle of the view. */
export function goToBookmark(editor: Editor, id: string, behavior: ScrollBehavior = 'smooth'): boolean {
  const m = findBookmark(editor.state.doc, id)
  if (!m) return false
  const node = editor.state.doc.nodeAt(m.pos)!
  const { view } = editor
  view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(m.pos + 1 + node.content.size), -1)))
  view.focus()
  const dom = view.nodeDOM(m.pos) as HTMLElement | null
  dom?.scrollIntoView({ block: 'center', behavior })
  return true
}

/** "#marker=<scriptId>.<markerId>": a link straight to a marker in a script. */
export function markerLink(scriptId: string, markerId: string): string {
  return `${location.origin}${location.pathname}#marker=${encodeURIComponent(scriptId)}.${encodeURIComponent(markerId)}`
}

export function parseMarkerHash(hash: string): { scriptId: string; markerId: string } | null {
  const m = /^#marker=([^.]+)\.(.+)$/.exec(hash)
  return m ? { scriptId: decodeURIComponent(m[1]), markerId: decodeURIComponent(m[2]) } : null
}

function flag(kind: 'leftOff' | 'marker', name: string): HTMLElement {
  const el = document.createElement('span')
  el.className = `sp-flag sp-flag-${kind === 'leftOff' ? 'leftoff' : 'marker'}`
  el.contentEditable = 'false'
  el.setAttribute('aria-hidden', 'true')
  el.title = kind === 'leftOff' ? 'You left off here' : `Marker: ${name}`
  const label = document.createElement('span')
  label.textContent = kind === 'leftOff' ? 'Left off' : name
  el.appendChild(label)
  return el
}

export const bookmarksKey = new PluginKey<DecorationSet>('bookmarks')

function buildDecorations(doc: PMNode): DecorationSet {
  const decos: Decoration[] = []
  for (const b of listBookmarks(doc)) {
    decos.push(Decoration.node(b.pos, b.pos + doc.nodeAt(b.pos)!.nodeSize, { class: b.kind === 'leftOff' ? 'has-leftoff' : 'has-marker' }))
    decos.push(
      Decoration.widget(b.pos + 1, () => flag(b.kind, b.name), {
        side: -1,
        key: `flag-${b.id}-${b.name}`,
        ignoreSelection: true,
        marks: [],
      }),
    )
  }
  return DecorationSet.create(doc, decos)
}

/** Shows the left-off mark and markers as small flags in the left margin. */
export const Bookmarks = Extension.create({
  name: 'bookmarks',
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: bookmarksKey,
        state: {
          init: (_, state) => buildDecorations(state.doc),
          apply: (tr, old, _o, state) => (tr.docChanged ? buildDecorations(state.doc) : old),
        },
        props: {
          decorations: (state) => bookmarksKey.getState(state),
        },
        // Keep one left-off mark, and unique marker ids (a split or a paste can copy them).
        appendTransaction: (trs, _old, state) => {
          if (!trs.some((t) => t.docChanged)) return null
          let tr = state.tr
          let leftOff = false
          const ids = new Set<string>()
          state.doc.forEach((node, pos) => {
            let attrs = node.attrs
            if (attrs.leftOff) {
              if (leftOff) attrs = { ...attrs, leftOff: false }
              leftOff = true
            }
            const m = attrs.marker as MarkerAttr | null
            if (m?.id) {
              if (ids.has(m.id)) attrs = { ...attrs, marker: null }
              else ids.add(m.id)
            }
            if (attrs !== node.attrs) tr = tr.setNodeMarkup(pos, undefined, attrs)
          })
          return tr.docChanged ? tr.setMeta('addToHistory', false) : null
        },
      }),
    ]
  },
})
