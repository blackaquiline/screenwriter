import type { Editor } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import { Archive, Bold, Italic, MessageSquarePlus, Tag, Underline } from 'lucide-react'
import { useState } from 'react'
import { isMac } from './Modals'
import { BREAKDOWN_CATEGORIES, HIGHLIGHT_COLORS, TEXT_COLORS } from '../lib/types'

/** Minimal toolbar that floats above any text selection. */
export function FloatingToolbar({ editor, onStash, onComment }: { editor: Editor; onStash: () => void; onComment: () => void }) {
  const [tagOpen, setTagOpen] = useState(false)
  const attrs = editor.getAttributes('textStyle')
  const btn = (active: boolean) => `ui-icon-btn !w-7 !h-7 ${active ? 'active' : ''}`
  return (
    <BubbleMenu
      editor={editor}
      options={{ placement: 'top', offset: 8 }}
      shouldShow={({ editor: ed, state }) => !state.selection.empty && ed.isEditable && state.selection.content().size > 0 && !('node' in state.selection)}
    >
      <div className="ui-menu flex items-center gap-1 !rounded-xl !p-1.5" onMouseDown={(e) => e.preventDefault()}>
        <button className={btn(editor.isActive('bold'))} onClick={() => editor.chain().focus().toggleBold().run()} title="Bold">
          <Bold size={15} />
        </button>
        <button className={btn(editor.isActive('italic'))} onClick={() => editor.chain().focus().toggleItalic().run()} title="Italic">
          <Italic size={15} />
        </button>
        <button className={btn(editor.isActive('underline'))} onClick={() => editor.chain().focus().toggleUnderline().run()} title={`Underline (${isMac ? '⇧⌘U' : 'Shift+Ctrl+U'})`}>
          <Underline size={15} />
        </button>
        <div className="mx-1 h-5 w-px bg-[var(--border)]" />
        <div className="flex items-center gap-1.5" title="Text color">
          <span className="mr-0.5 text-[11px] font-semibold text-[var(--muted)]">A</span>
          {TEXT_COLORS.map((c) => (
            <button
              key={c.value}
              className={`swatch ${attrs.color === c.value ? 'selected' : ''}`}
              style={{ background: c.value }}
              title={c.name}
              onClick={() => editor.chain().focus().setColor(c.value).run()}
            />
          ))}
          <button className="swatch flex items-center justify-center text-[10px] text-[var(--muted)]" title="Reset text color" onClick={() => editor.chain().focus().unsetColor().run()}>
            ⨯
          </button>
        </div>
        <div className="mx-1 h-5 w-px bg-[var(--border)]" />
        <div className="flex items-center gap-1.5" title="Highlight">
          <span className="mr-0.5 h-3 w-3 rounded-sm bg-[#fff1a6] ring-1 ring-black/10" />
          {HIGHLIGHT_COLORS.map((c) => (
            <button
              key={c.value}
              className={`swatch !rounded-[5px] ${attrs.backgroundColor === c.value ? 'selected' : ''}`}
              style={{ background: c.value }}
              title={`${c.name} highlight`}
              onClick={() => editor.chain().focus().setBackgroundColor(c.value).run()}
            />
          ))}
          <button
            className="swatch !rounded-[5px] flex items-center justify-center text-[10px] text-[var(--muted)]"
            title="Remove highlight"
            onClick={() => editor.chain().focus().unsetBackgroundColor().run()}
          >
            ⨯
          </button>
        </div>
        <div className="mx-1 h-5 w-px bg-[var(--border)]" />
        <div className="relative">
          <button className={`ui-btn !h-7 !px-2 !text-[12.5px] ${tagOpen ? 'active' : ''}`} onClick={() => setTagOpen((o) => !o)} title="Tag for the production breakdown">
            <Tag size={14} /> Tag
          </button>
          {tagOpen && (
            <div className="ui-menu absolute top-full left-0 z-50 mt-1 w-40">
              {BREAKDOWN_CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  className="ui-menu-item"
                  onClick={() => {
                    editor.chain().focus().setBreakdownTag(c.id).run()
                    setTagOpen(false)
                  }}
                >
                  <span className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: c.color }} />
                    {c.label}
                  </span>
                </button>
              ))}
              <button
                className="ui-menu-item text-[var(--muted)]"
                onClick={() => {
                  editor.chain().focus().unsetBreakdownTags().run()
                  setTagOpen(false)
                }}
              >
                Remove tags
              </button>
            </div>
          )}
        </div>
        <button className="ui-btn !h-7 !px-2 !text-[12.5px]" onClick={onComment} title="Comment on this text">
          <MessageSquarePlus size={14} /> Comment
        </button>
        <button className="ui-btn !h-7 !px-2 !text-[12.5px]" onClick={onStash} title="Cut this into the Stash (nothing is deleted)">
          <Archive size={14} /> Stash
        </button>
      </div>
    </BubbleMenu>
  )
}
