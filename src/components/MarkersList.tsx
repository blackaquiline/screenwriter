import { Bookmark, Check, Flag, Link2, Pencil, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { BookmarkEntry } from '../editor/bookmarks'

/**
 * Navigator tab listing the left-off mark and the script's markers. Click one to
 * jump to it; markers can be renamed, removed, or copied as a link.
 */
export function MarkersList({
  bookmarks,
  editing,
  onEditing,
  onJump,
  onRename,
  onRemove,
  onCopyLink,
  onMarkLeftOff,
  onAddMarker,
  noun = 'script',
}: {
  bookmarks: BookmarkEntry[]
  /** The marker whose name is being edited (a new marker starts in this state). */
  editing: string | null
  onEditing: (id: string | null) => void
  onJump: (id: string) => void
  onRename: (id: string, name: string) => void
  onRemove: (id: string) => void
  onCopyLink: (id: string) => void
  onMarkLeftOff: () => void
  onAddMarker: () => void
  noun?: string
}) {
  const leftOff = bookmarks.find((b) => b.kind === 'leftOff')
  const markers = bookmarks.filter((b) => b.kind === 'marker')

  return (
    <div className="thin-scroll flex-1 overflow-y-auto border-t border-[var(--border)] px-2 py-2">
      <div className="flex gap-1 px-1 pb-2">
        <button className="ui-btn !h-7 flex-1 justify-center !px-1.5 !text-[12px]" title={`Mark the paragraph at the cursor. The ${noun} opens here next time.`} onClick={onMarkLeftOff}>
          <Bookmark size={13} /> {leftOff ? 'Move left-off' : 'Left off here'}
        </button>
        <button className="ui-btn !h-7 flex-1 justify-center !px-1.5 !text-[12px]" title="Add a named marker at the cursor" onClick={onAddMarker}>
          <Flag size={13} /> Add marker
        </button>
      </div>

      {leftOff && (
        <Row entry={leftOff} icon={<Bookmark size={13} className="text-[var(--accent)]" />} onJump={onJump} onRemove={onRemove} removeLabel="Remove the left-off mark" />
      )}
      {markers.map((m) =>
        editing === m.id ? (
          <NameField key={m.id} value={m.name} onCancel={() => onEditing(null)} onSave={(name) => (onRename(m.id, name), onEditing(null))} />
        ) : (
          <Row
            key={m.id}
            entry={m}
            icon={<Flag size={13} className="text-[#d99a1e]" />}
            onJump={onJump}
            onRemove={onRemove}
            removeLabel={`Remove marker ${m.name}`}
            extra={
              <>
                <button className="ui-icon-btn !h-7 !w-7 flex-none" title="Copy a link to this marker" aria-label={`Copy a link to ${m.name}`} onClick={() => onCopyLink(m.id)}>
                  <Link2 size={14} />
                </button>
                <button className="ui-icon-btn !h-7 !w-7 flex-none" title="Rename" aria-label={`Rename ${m.name}`} onClick={() => onEditing(m.id)}>
                  <Pencil size={13} />
                </button>
              </>
            }
          />
        ),
      )}
      {!leftOff && !markers.length && (
        <p className="px-2 py-3 text-[12.5px] leading-relaxed text-[var(--muted)]">
          Put your cursor in the {noun}, then mark where you left off (the {noun} opens there next time) or add a named marker to jump back to. You can also right-click a line.
        </p>
      )}
    </div>
  )
}

function Row({
  entry,
  icon,
  onJump,
  onRemove,
  removeLabel,
  extra,
}: {
  entry: BookmarkEntry
  icon: ReactNode
  onJump: (id: string) => void
  onRemove: (id: string) => void
  removeLabel: string
  extra?: ReactNode
}) {
  return (
    <div className="group flex items-center gap-1 rounded-lg py-1 pr-1 pl-2 hover:bg-[var(--hover)]">
      <button className="min-w-0 flex-1 py-0.5 text-left" onClick={() => onJump(entry.id)} title="Jump here">
        <span className="flex items-center gap-1.5 truncate text-[12.5px] font-medium">
          {icon}
          <span className="truncate">{entry.name}</span>
        </span>
        <span className="block truncate pl-[19px] font-mono text-[11px] text-[var(--faint)]">{entry.preview || '(empty line)'}</span>
      </button>
      <div className="flex flex-none opacity-0 group-hover:opacity-70 focus-within:opacity-100 hover:!opacity-100">
        {extra}
        <button className="ui-icon-btn !h-7 !w-7 flex-none" title={removeLabel} aria-label={removeLabel} onClick={() => onRemove(entry.id)}>
          <Trash2 size={13} />
        </button>
      </div>
    </div>
  )
}

function NameField({ value, onSave, onCancel }: { value: string; onSave: (name: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(value)
  const input = useRef<HTMLInputElement>(null)
  const ready = useRef(false)
  // Focus after the right-click menu has closed and handed focus back to the script.
  useEffect(() => {
    const t = setTimeout(() => {
      input.current?.focus()
      input.current?.select()
      ready.current = true
    }, 60)
    return () => clearTimeout(t)
  }, [])
  const commit = () => (text.trim() ? onSave(text.trim()) : onCancel())
  return (
    <div className="flex items-center gap-1 rounded-lg py-1 pr-1 pl-2">
      <Flag size={13} className="flex-none text-[#d99a1e]" />
      <input
        ref={input}
        className="ui-input !h-7 min-w-0 flex-1 !px-1.5 !text-[13px]"
        value={text}
        aria-label="Marker name"
        placeholder="Marker name"
        onChange={(e) => setText(e.target.value)}
        onBlur={() => ready.current && commit()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            commit()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            onCancel()
          }
        }}
      />
      <button className="ui-icon-btn !h-7 !w-7" title="Save (Enter)" onMouseDown={(e) => e.preventDefault()} onClick={commit}>
        <Check size={15} />
      </button>
      <button className="ui-icon-btn !h-7 !w-7" title="Cancel (Esc)" onMouseDown={(e) => e.preventDefault()} onClick={onCancel}>
        <X size={15} />
      </button>
    </div>
  )
}
