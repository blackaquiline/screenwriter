import type { Editor } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import { Archive, Bold, Italic, Underline } from 'lucide-react'
import { HIGHLIGHT_COLORS, TEXT_COLORS } from '../lib/types'

/** Minimal toolbar that floats above any text selection. */
export function FloatingToolbar({ editor, onStash }: { editor: Editor; onStash: () => void }) {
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
        <button className={btn(editor.isActive('underline'))} onClick={() => editor.chain().focus().toggleUnderline().run()} title="Underline">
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
        <button className="ui-btn !h-7 !px-2 !text-[12.5px]" onClick={onStash} title="Cut this into the Stash (nothing is deleted)">
          <Archive size={14} /> Stash
        </button>
      </div>
    </BubbleMenu>
  )
}
