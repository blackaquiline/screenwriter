import { Check, X } from 'lucide-react'
import { useState } from 'react'

/**
 * Inline field for renaming a character or location. Enter (or the check button)
 * renames everywhere; Escape, the X button, or clicking away cancels.
 */
export function RenameField({
  value,
  existing,
  what,
  onRename,
  onCancel,
}: {
  value: string
  /** Names already in use, to warn that renaming will merge the two. */
  existing: string[]
  what: 'character' | 'location'
  onRename: (next: string) => void
  onCancel: () => void
}) {
  const [text, setText] = useState(value)
  const next = text.trim().replace(/\s+/g, ' ').toUpperCase()
  const changed = !!next && next !== value
  const clash = changed && existing.includes(next)
  const commit = () => (changed ? onRename(text.trim()) : onCancel())

  return (
    <div
      className="min-w-0 flex-1"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onCancel()
      }}
    >
      <div className="flex items-center gap-1">
        <input
          autoFocus
          className="ui-input !h-7 min-w-0 flex-1 !px-1.5 !text-[13px] font-medium uppercase"
          value={text}
          aria-label={`New name for ${value}`}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setText(e.target.value)}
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
        <button className="ui-icon-btn !h-7 !w-7" title={`Rename everywhere (Enter)`} disabled={!changed} onClick={commit}>
          <Check size={15} />
        </button>
        <button className="ui-icon-btn !h-7 !w-7" title="Cancel (Esc)" onClick={onCancel}>
          <X size={15} />
        </button>
      </div>
      <p className={`mt-1 px-0.5 text-[11px] leading-snug ${clash ? 'text-[#e5484d]' : 'text-[var(--faint)]'}`}>
        {clash ? `${next} already exists. Renaming merges the two.` : what === 'character' ? 'Updates every cue and mention, including possessives.' : 'Updates every scene heading set here.'}
      </p>
    </div>
  )
}
