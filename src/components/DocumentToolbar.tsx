import type { Editor } from '@tiptap/react'
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Baseline,
  Bold,
  ChevronDown,
  Highlighter,
  ImagePlus,
  Indent,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  MessageSquarePlus,
  Minus,
  MoveVertical,
  Outdent,
  Plus,
  Quote,
  Redo2,
  RemoveFormatting,
  SeparatorHorizontal,
  Settings2,
  Strikethrough,
  Subscript,
  Superscript,
  Table as TableIcon,
  Underline,
  Undo2,
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { clearFormatting, indentSelection } from '../editor/document/extensions'
import { DOC_FONTS, knownFont } from '../lib/docFonts'
import { DOC_STYLES, FONT_SIZES, styleOf, toPoints } from '../lib/document'
import type { DocSettings } from '../lib/types'
import { isMac, MOD } from './Modals'
import { Popover } from './Popover'

const SHIFT = isMac ? '⇧' : 'Shift+'
const hint = (k: string) => `${MOD}${isMac ? '' : '+'}${k}`

/** Grays, then eight hues from light to dark. */
const PALETTE = [
  ['#000000', '#434343', '#666666', '#999999', '#b7b7b7', '#d9d9d9', '#efefef', '#ffffff'],
  ['#c00000', '#e5484d', '#f76b15', '#f1c232', '#2f9e64', '#0f9b8e', '#3e63dd', '#8e4ec6'],
  ['#f4cccc', '#ffd5e6', '#ffdcbf', '#fff1a6', '#c8f0d2', '#c9ebe7', '#cfe2ff', '#e4d8ff'],
  ['#7f1d1d', '#a61c4b', '#994b00', '#7f6000', '#1e5c3a', '#0c5a53', '#1f3a8a', '#4c1d95'],
]

function ColorGrid({ value, none, onPick }: { value?: string; none: string; onPick: (c: string | null) => void }) {
  return (
    <div className="p-1.5">
      <button className="ui-menu-item mb-1" onClick={() => onPick(null)}>
        {none}
      </button>
      <div className="grid grid-cols-8 gap-1.5">
        {PALETTE.flat().map((c) => (
          <button key={c} className={`swatch !rounded-[5px] ${value?.toLowerCase() === c ? 'selected' : ''}`} style={{ background: c }} title={c} aria-label={c} onClick={() => onPick(c)} />
        ))}
      </div>
      <label className="mt-2 flex items-center justify-between px-1 text-[12px] text-[var(--muted)]">
        Custom color
        <input type="color" className="h-6 w-10 cursor-pointer" value={/^#[0-9a-f]{6}$/i.test(value ?? '') ? value : '#000000'} onMouseDown={(e) => e.stopPropagation()} onChange={(e) => onPick(e.target.value)} />
      </label>
    </div>
  )
}

/** The formatting bar over a document. */
export function DocumentToolbar({
  editor,
  settings,
  onLink,
  onComment,
  onPicture,
  onPageSetup,
}: {
  editor: Editor
  settings: DocSettings
  onLink: () => void
  onComment: () => void
  onPicture: () => void
  onPageSetup: () => void
}) {
  const { selection } = editor.state
  const block = selection.$from.parent
  const attrs = block.isTextblock ? block.attrs : {}
  const style = block.isTextblock ? styleOf(block.type.name, attrs) : DOC_STYLES[0]
  const text = editor.getAttributes('textStyle')
  const font = text.fontFamily ? (knownFont(text.fontFamily)?.name ?? String(text.fontFamily).split(',')[0].replace(/["']/g, '')) : settings.font
  const size = toPoints(text.fontSize) ?? style.size ?? settings.fontSize
  const line = (attrs.lineHeight as number | null) ?? settings.lineHeight
  const before = (attrs.before as number | null) ?? style.before
  const after = (attrs.after as number | null) ?? style.after
  const run = () => editor.chain().focus()

  const [sizeText, setSizeText] = useState(String(size))
  useEffect(() => setSizeText(String(size)), [size])
  const setSize = (n: number) => {
    if (!Number.isFinite(n)) return setSizeText(String(size))
    const v = Math.min(400, Math.max(1, Math.round(n * 10) / 10))
    setSizeText(String(v))
    run().setFontSize(`${v}pt`).run()
  }

  const btn = (label: string, icon: ReactNode, onClick: () => void, active = false, disabled = false) => (
    <button
      type="button"
      className={`ui-icon-btn !h-7 !w-7 flex-none disabled:opacity-35 ${active ? 'active' : ''}`}
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {icon}
    </button>
  )
  const sep = <div className="mx-1 h-5 w-px flex-none bg-[var(--border)]" />
  const drop = (label: string, width: string) => (
    <span className={`ui-btn !h-7 justify-between !px-2 ${width}`}>
      <span className="truncate">{label}</span>
      <ChevronDown size={13} className="flex-none text-[var(--muted)]" />
    </span>
  )
  const align = (attrs.textAlign as string) ?? 'left'
  const AlignIcon = { left: AlignLeft, center: AlignCenter, right: AlignRight, justify: AlignJustify }[align] ?? AlignLeft

  return (
    <div className="flex flex-none flex-wrap items-center gap-0.5 border-b border-[var(--border)] bg-[var(--panel)] px-2 py-1" role="toolbar" aria-label="Formatting">
      {btn(`Undo (${hint('Z')})`, <Undo2 size={15} />, () => run().undo().run(), false, !editor.can().undo())}
      {btn(`Redo (${hint(`${SHIFT}Z`)})`, <Redo2 size={15} />, () => run().redo().run(), false, !editor.can().redo())}
      {sep}
      <Popover className="w-56" title="Paragraph style" trigger={() => drop(style.label, 'w-[118px]')}>
        {(close) =>
          DOC_STYLES.map((s) => (
            <button
              key={s.id}
              className={`ui-menu-item ${s.id === style.id ? 'selected' : ''}`}
              onClick={() => {
                run().setDocStyle(s.id).run()
                close()
              }}
            >
              <span style={{ fontSize: Math.min(24, (s.size ?? 11) * 1.15), lineHeight: 1.3 }}>{s.label}</span>
            </button>
          ))
        }
      </Popover>
      {sep}
      <Popover className="thin-scroll max-h-[60vh] w-52 overflow-y-auto" title="Font" trigger={() => drop(font, 'w-[132px]')}>
        {(close) =>
          DOC_FONTS.map((f) => (
            <button
              key={f.name}
              className={`ui-menu-item ${f.name === font ? 'selected' : ''}`}
              style={{ fontFamily: `"${f.name}"`, fontSize: 14 }}
              onClick={() => {
                if (f.name === settings.font) run().unsetFontFamily().run()
                else run().setFontFamily(f.name).run()
                close()
              }}
            >
              {f.name}
            </button>
          ))
        }
      </Popover>
      {sep}
      {btn('Smaller text', <Minus size={13} />, () => setSize(size - 1))}
      <div className="flex items-center rounded-[6px] border border-[var(--border)]">
        <input
          className="h-6 w-9 bg-transparent text-center text-[13px] outline-none"
          value={sizeText}
          inputMode="decimal"
          aria-label="Font size"
          title="Font size"
          onFocus={(e) => e.target.select()}
          onChange={(e) => setSizeText(e.target.value)}
          onBlur={() => setSizeText(String(size))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              setSize(parseFloat(sizeText))
            } else if (e.key === 'Escape') editor.commands.focus()
          }}
        />
        <Popover className="thin-scroll max-h-[60vh] w-20 overflow-y-auto" title="Font sizes" trigger={() => <ChevronDown size={12} className="mr-1 text-[var(--muted)]" />}>
          {(close) =>
            FONT_SIZES.map((n) => (
              <button
                key={n}
                className={`ui-menu-item !py-1 ${n === size ? 'selected' : ''}`}
                onClick={() => {
                  setSize(n)
                  close()
                }}
              >
                {n}
              </button>
            ))
          }
        </Popover>
      </div>
      {btn('Larger text', <Plus size={13} />, () => setSize(size + 1))}
      {sep}
      {btn(`Bold (${hint('B')})`, <Bold size={15} />, () => run().toggleBold().run(), editor.isActive('bold'))}
      {btn(`Italic (${hint('I')})`, <Italic size={15} />, () => run().toggleItalic().run(), editor.isActive('italic'))}
      {btn(`Underline (${hint('U')})`, <Underline size={15} />, () => run().toggleUnderline().run(), editor.isActive('underline'))}
      {btn(`Strikethrough (${hint(`${SHIFT}S`)})`, <Strikethrough size={15} />, () => run().toggleStrike().run(), editor.isActive('strike'))}
      <Popover
        className="w-60"
        title="Text color"
        trigger={() => (
          <span className="ui-icon-btn !h-7 !w-7 flex-col">
            <Baseline size={15} style={text.color ? { color: text.color } : undefined} />
          </span>
        )}
      >
        {(close) => (
          <ColorGrid
            value={text.color}
            none="Automatic"
            onPick={(c) => {
              if (c) run().setColor(c).run()
              else run().unsetColor().run()
              close()
            }}
          />
        )}
      </Popover>
      <Popover
        className="w-60"
        title="Highlight color"
        trigger={() => (
          <span className="ui-icon-btn !h-7 !w-7" style={text.backgroundColor ? { background: text.backgroundColor, color: '#1a1a1a' } : undefined}>
            <Highlighter size={15} />
          </span>
        )}
      >
        {(close) => (
          <ColorGrid
            value={text.backgroundColor}
            none="No highlight"
            onPick={(c) => {
              if (c) run().setBackgroundColor(c).run()
              else run().unsetBackgroundColor().run()
              close()
            }}
          />
        )}
      </Popover>
      {btn('Superscript', <Superscript size={15} />, () => run().unsetSubscript().toggleSuperscript().run(), editor.isActive('superscript'))}
      {btn('Subscript', <Subscript size={15} />, () => run().unsetSuperscript().toggleSubscript().run(), editor.isActive('subscript'))}
      {sep}
      <Popover className="w-52" title="Alignment" trigger={() => <span className="ui-icon-btn !h-7 !w-7"><AlignIcon size={15} /></span>}>
        {(close) =>
          (
            [
              ['left', 'Left', AlignLeft, 'L'],
              ['center', 'Center', AlignCenter, 'E'],
              ['right', 'Right', AlignRight, 'R'],
              ['justify', 'Justify', AlignJustify, 'J'],
            ] as const
          ).map(([id, label, Icon, k]) => (
            <button
              key={id}
              className={`ui-menu-item ${align === id ? 'selected' : ''}`}
              onClick={() => {
                run().setTextAlign(id).run()
                close()
              }}
            >
              <span className="flex items-center gap-2">
                <Icon size={15} /> {label}
              </span>
              <span className="kbd">{hint(`${SHIFT}${k}`)}</span>
            </button>
          ))
        }
      </Popover>
      <Popover className="w-56" title="Line and paragraph spacing" trigger={() => <span className="ui-icon-btn !h-7 !w-7"><MoveVertical size={15} /></span>}>
        {(close) => (
          <>
            {[1, 1.15, 1.5, 2, 2.5, 3].map((n) => (
              <button
                key={n}
                className={`ui-menu-item ${line === n ? 'selected' : ''}`}
                onClick={() => {
                  run().setParagraphFormat({ lineHeight: n }).run()
                  close()
                }}
              >
                {n === 1 ? 'Single' : n === 2 ? 'Double' : n}
              </button>
            ))}
            <div className="my-1 h-px bg-[var(--border)]" />
            {(
              [
                ['before', 'before', before],
                ['after', 'after', after],
              ] as const
            ).map(([k, label, v]) => (
              <button
                key={k}
                className="ui-menu-item"
                onClick={() => {
                  run().setParagraphFormat({ [k]: v > 0 ? 0 : 10 }).run()
                  close()
                }}
              >
                {v > 0 ? `Remove space ${label} paragraph` : `Add space ${label} paragraph`}
              </button>
            ))}
          </>
        )}
      </Popover>
      {btn(`Bulleted list (${hint(`${SHIFT}8`)})`, <List size={15} />, () => run().toggleBulletList().run(), editor.isActive('bulletList'))}
      {btn(`Numbered list (${hint(`${SHIFT}7`)})`, <ListOrdered size={15} />, () => run().toggleOrderedList().run(), editor.isActive('orderedList'))}
      {btn(`Checklist (${hint(`${SHIFT}9`)})`, <ListChecks size={15} />, () => run().toggleTaskList().run(), editor.isActive('taskList'))}
      {btn(`Less indent (${hint('[')})`, <Outdent size={15} />, () => (editor.commands.focus(), indentSelection(editor, -1)))}
      {btn(`More indent (${hint(']')})`, <Indent size={15} />, () => (editor.commands.focus(), indentSelection(editor, 1)))}
      {sep}
      {btn(`Link (${hint('K')})`, <Link2 size={15} />, onLink, editor.isActive('link'))}
      {btn('Comment on the selected text', <MessageSquarePlus size={15} />, onComment, false, selection.empty)}
      {btn('Insert picture', <ImagePlus size={15} />, onPicture)}
      <Popover className="w-auto" title="Insert table" trigger={() => <span className="ui-icon-btn !h-7 !w-7"><TableIcon size={15} /></span>}>
        {(close) => (
          <TableGrid
            onPick={(rows, cols) => {
              run().insertTable({ rows, cols, withHeaderRow: false }).run()
              close()
            }}
          />
        )}
      </Popover>
      {btn('Quote', <Quote size={14} />, () => run().toggleBlockquote().run(), editor.isActive('blockquote'))}
      {btn('Horizontal line', <Minus size={15} />, () => run().setHorizontalRule().run())}
      {btn(`Page break (${hint('Enter')})`, <SeparatorHorizontal size={15} />, () => run().insertPageBreak().run())}
      {btn(`Clear formatting (${hint('\\')})`, <RemoveFormatting size={15} />, () => (editor.commands.focus(), clearFormatting(editor)))}
      {sep}
      <button type="button" className="ui-btn !h-7 flex-none !px-2 !text-[12.5px]" onClick={onPageSetup} title="Paper size, margins, default font, header, footer and page numbers">
        <Settings2 size={14} /> Page setup
      </button>
    </div>
  )
}

function TableGrid({ onPick }: { onPick: (rows: number, cols: number) => void }) {
  const [at, setAt] = useState([0, 0])
  return (
    <div className="p-1.5">
      <div className="grid grid-cols-[repeat(8,16px)] gap-1" onMouseLeave={() => setAt([0, 0])}>
        {Array.from({ length: 64 }, (_, i) => {
          const r = Math.floor(i / 8) + 1
          const c = (i % 8) + 1
          return (
            <button
              key={i}
              className={`h-4 w-4 rounded-[3px] border ${r <= at[0] && c <= at[1] ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border)]'}`}
              aria-label={`${r} by ${c} table`}
              onMouseEnter={() => setAt([r, c])}
              onFocus={() => setAt([r, c])}
              onClick={() => onPick(r, c)}
            />
          )
        })}
      </div>
      <div className="mt-1.5 text-center text-[12px] text-[var(--muted)]">{at[0] ? `${at[0]} x ${at[1]}` : 'Rows x columns'}</div>
    </div>
  )
}
