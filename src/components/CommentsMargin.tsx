import { Check, RotateCcw, Trash2 } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { uid, type CommentThread } from '../lib/types'

interface Props {
  threads: CommentThread[]
  activeId: string | null
  showResolved: boolean
  paperRef: React.RefObject<HTMLDivElement | null>
  tick: number
  onActivate: (id: string | null) => void
  onChange: (t: CommentThread[]) => void
  onDelete: (id: string) => void
}

/** Comment threads shown in the right margin, each beside the text it is anchored to. */
export function CommentsMargin({ threads, activeId, showResolved, paperRef, tick, onActivate, onChange, onDelete }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const visible = threads.filter((t) => showResolved || !t.resolved)

  // Position each card next to its anchor, pushing cards down so they never overlap.
  useLayoutEffect(() => {
    const paper = paperRef.current
    const root = box.current
    if (!paper || !root) return
    const base = paper.getBoundingClientRect().top
    const cards = [...root.querySelectorAll<HTMLElement>('[data-thread]')]
    const wanted = cards.map((card) => {
      const anchor = paper.querySelector<HTMLElement>(`[data-comment-id="${card.dataset.thread}"]`)
      return { card, top: anchor ? anchor.getBoundingClientRect().top - base : Infinity }
    })
    wanted.sort((a, b) => a.top - b.top)
    // Keep the active card exactly beside its anchor; others flow around it.
    let y = 0
    for (const w of wanted) {
      const top = Number.isFinite(w.top) ? Math.max(w.top, y) : y
      w.card.style.top = `${top}px`
      w.card.style.opacity = Number.isFinite(w.top) ? '1' : '0.6'
      y = top + w.card.offsetHeight + 8
    }
    root.style.height = `${y}px`
  })

  // Highlight the active anchor in the text.
  useLayoutEffect(() => {
    const paper = paperRef.current
    if (!paper) return
    paper.querySelectorAll('.comment-anchor').forEach((el) => {
      const id = (el as HTMLElement).dataset.commentId
      el.classList.toggle('active', id === activeId)
      const t = threads.find((x) => x.id === id)
      el.classList.toggle('resolved', !!t?.resolved)
    })
  }, [activeId, threads, tick, paperRef])

  return (
    <div ref={box} className="relative w-[264px] flex-none">
      {visible.map((t) => (
        <ThreadCard
          key={t.id}
          thread={t}
          active={t.id === activeId}
          onActivate={() => onActivate(t.id)}
          onChange={(nt) => onChange(threads.map((x) => (x.id === t.id ? nt : x)))}
          onDelete={() => onDelete(t.id)}
        />
      ))}
    </div>
  )
}

function ThreadCard({ thread, active, onActivate, onChange, onDelete }: { thread: CommentThread; active: boolean; onActivate: () => void; onChange: (t: CommentThread) => void; onDelete: () => void }) {
  const [draft, setDraft] = useState('')
  const [confirm, setConfirm] = useState(false)
  const send = () => {
    const text = draft.trim()
    if (!text) return
    onChange({ ...thread, messages: [...thread.messages, { id: uid(), text, at: Date.now() }] })
    setDraft('')
  }
  return (
    <div
      data-thread={thread.id}
      className={`absolute right-0 left-0 rounded-lg border bg-[var(--panel)] p-2.5 text-[12.5px] shadow-sm transition-[top] duration-150 ${active ? 'z-10 border-[#f0aa00] shadow-md' : 'border-[var(--border)]'} ${thread.resolved ? 'opacity-70' : ''}`}
      onMouseDown={onActivate}
    >
      <div className="mb-1 flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate border-l-2 border-[#f0aa00] pl-1.5 font-mono text-[11px] text-[var(--muted)]">{thread.quote}</span>
        <button
          className="ui-icon-btn !h-6 !w-6"
          title={thread.resolved ? 'Reopen' : 'Resolve'}
          onClick={(e) => {
            e.stopPropagation()
            onChange({ ...thread, resolved: !thread.resolved })
          }}
        >
          {thread.resolved ? <RotateCcw size={13} /> : <Check size={14} />}
        </button>
        <button
          className={`ui-icon-btn !h-6 ${confirm ? '!w-auto px-1 text-[11px] text-[#e5484d]' : '!w-6'}`}
          title="Delete thread"
          onClick={(e) => {
            e.stopPropagation()
            if (confirm) onDelete()
            else setConfirm(true)
          }}
          onBlur={() => setConfirm(false)}
        >
          {confirm ? 'Delete?' : <Trash2 size={13} />}
        </button>
      </div>
      {thread.messages.map((m) => (
        <div key={m.id} className="border-t border-[var(--border)] py-1.5 first-of-type:border-0">
          <div className="text-[10.5px] text-[var(--faint)]">{new Date(m.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</div>
          <div className="whitespace-pre-wrap">{m.text}</div>
        </div>
      ))}
      {!thread.resolved && (active || thread.messages.length === 0) && (
        <textarea
          autoFocus={thread.messages.length === 0}
          className="ui-input mt-1 !min-h-[52px] resize-none !text-[12.5px]"
          placeholder={thread.messages.length ? 'Reply… (Enter to send)' : 'Add a comment… (Enter to send)'}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              send()
            }
            e.stopPropagation()
          }}
        />
      )}
    </div>
  )
}
