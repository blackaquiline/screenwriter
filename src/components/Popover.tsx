import { useEffect, useRef, useState, type ReactNode } from 'react'

/** A button that toggles a small dropdown panel; closes on outside click or Escape. */
export function Popover({
  trigger,
  children,
  align = 'left',
  className = '',
  title,
  up = false,
}: {
  trigger: (open: boolean) => ReactNode
  children: (close: () => void) => ReactNode
  align?: 'left' | 'right'
  className?: string
  title?: string
  /** Open above the trigger instead of below it (for the status bar). */
  up?: boolean
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  return (
    <div className="relative" ref={ref}>
      <button type="button" title={title} onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen((o) => !o)}>
        {trigger(open)}
      </button>
      {open && (
        <div className={`ui-menu absolute z-50 ${up ? 'bottom-full mb-1' : 'mt-1'} ${align === 'right' ? 'right-0' : 'left-0'} ${className}`}>{children(() => setOpen(false))}</div>
      )}
    </div>
  )
}

export function Modal({ title, onClose, children, width = 480 }: { title: string; onClose: () => void; children: ReactNode; width?: number }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/30 p-4" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="max-h-[90vh] overflow-auto rounded-xl border border-[var(--border)] bg-[var(--panel)] shadow-2xl thin-scroll"
        style={{ width }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          <button className="ui-icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  )
}

export function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-3 py-1.5" onClick={() => onChange(!on)}>
      <span className="text-[13px] leading-tight">
        {label}
        {hint && <span className="mt-0.5 block text-[11.5px] text-[var(--muted)]">{hint}</span>}
      </span>
      <span className={`toggle mt-0.5 ${on ? 'on' : ''}`} role="switch" aria-checked={on} />
    </label>
  )
}
