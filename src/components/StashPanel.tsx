import { Document as DocExt } from '@tiptap/extension-document'
import Text from '@tiptap/extension-text'
import Bold from '@tiptap/extension-bold'
import Italic from '@tiptap/extension-italic'
import Underline from '@tiptap/extension-underline'
import HardBreak from '@tiptap/extension-hard-break'
import { BackgroundColor, Color, TextStyle } from '@tiptap/extension-text-style'
import { UndoRedo } from '@tiptap/extensions'
import { EditorContent, useEditor } from '@tiptap/react'
import { ArrowLeftToLine, Check, GripVertical, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { previewText } from '../editor/sceneOps'
import { ScreenplayBlock, ScreenplayKeymap } from '../editor/ScreenplayBlock'
import type { StashItem } from '../lib/types'

export const STASH_MIME = 'application/x-screenwriter-stash'

/** Holding area for cut lines and scenes. */
export function StashPanel({
  items,
  onChange,
  onInsert,
}: {
  items: StashItem[]
  onChange: (items: StashItem[]) => void
  onInsert: (id: string) => void
}) {
  const [editing, setEditing] = useState<string | null>(null)
  return (
    <div className="flex h-full flex-col">
      <div className="px-4 pt-1 pb-2 text-[12px] leading-relaxed text-[var(--muted)]">
        Select text and click <b>Stash</b> in the toolbar, or use the stash button on a scene. Drag an item back onto the page, or click{' '}
        <ArrowLeftToLine size={12} className="inline" /> to put it back at the cursor.
      </div>
      <div className="thin-scroll flex-1 space-y-2 overflow-y-auto px-3 pb-3">
        {items.length === 0 && <div className="rounded-lg border border-dashed border-[var(--border)] px-3 py-6 text-center text-[12.5px] text-[var(--faint)]">Nothing stashed yet.</div>}
        {items.map((item) => (
          <div
            key={item.id}
            className="group rounded-lg border border-[var(--border)] bg-[var(--panel)] shadow-sm"
            draggable={editing !== item.id}
            onDragStart={(e) => {
              e.dataTransfer.setData(STASH_MIME, item.id)
              e.dataTransfer.setData('text/plain', previewText(item.content, 2000))
              e.dataTransfer.effectAllowed = 'move'
            }}
          >
            <div className="flex items-center gap-1 px-2 pt-2">
              <GripVertical size={14} className="flex-none cursor-grab text-[var(--faint)]" />
              <input
                className="min-w-0 flex-1 bg-transparent text-[13px] font-semibold outline-none"
                value={item.title}
                placeholder="Untitled snippet"
                onChange={(e) => onChange(items.map((x) => (x.id === item.id ? { ...x, title: e.target.value } : x)))}
              />
              <button className="ui-icon-btn !h-6 !w-6" title="Put back at the cursor" onClick={() => onInsert(item.id)}>
                <ArrowLeftToLine size={13} />
              </button>
              <button className={`ui-icon-btn !h-6 !w-6 ${editing === item.id ? 'active' : ''}`} title={editing === item.id ? 'Done editing' : 'Edit'} onClick={() => setEditing(editing === item.id ? null : item.id)}>
                {editing === item.id ? <Check size={13} /> : <Pencil size={13} />}
              </button>
              <button className="ui-icon-btn !h-6 !w-6 opacity-0 group-hover:opacity-100" title="Delete for good" onClick={() => onChange(items.filter((x) => x.id !== item.id))}>
                <Trash2 size={13} />
              </button>
            </div>
            {editing === item.id ? (
              <StashEditor content={item.content} onChange={(content) => onChange(items.map((x) => (x.id === item.id ? { ...x, content } : x)))} />
            ) : (
              <p className="px-3 pt-1 pb-2.5 font-mono text-[11.5px] leading-snug text-[var(--muted)]">{previewText(item.content) || <i>(empty)</i>}</p>
            )}
            <div className="px-3 pb-2 text-[10.5px] text-[var(--faint)]">{new Date(item.createdAt).toLocaleString()}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

/** A small screenplay editor for one stashed snippet. */
function StashEditor({ content, onChange }: { content: unknown[]; onChange: (c: unknown[]) => void }) {
  const editor = useEditor({
    extensions: [DocExt, Text, ScreenplayBlock, ScreenplayKeymap, HardBreak, Bold, Italic, Underline, TextStyle, Color, BackgroundColor, UndoRedo],
    content: { type: 'doc', content: content.length ? content : [{ type: 'block', attrs: { type: 'action' } }] } as object,
    autofocus: 'end',
    onUpdate: ({ editor: ed }) => onChange((ed.getJSON().content ?? []) as unknown[]),
  })
  return (
    <div className="stash-editor mx-2 mb-2 rounded-md border border-[var(--border)] bg-[var(--paper)] px-3 py-2 text-[var(--paper-text)]">
      <EditorContent editor={editor} />
    </div>
  )
}
