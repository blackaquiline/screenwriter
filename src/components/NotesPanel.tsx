import { GripVertical, Plus, Trash2 } from 'lucide-react'
import { useRef, useState, type CSSProperties, type DragEvent } from 'react'
import { NOTE_LABELS, uid, type Note, type NoteLabel, type NoteTab, type StoryNotes } from '../lib/types'

const TABS: { id: NoteTab; label: string }[] = [
  { id: 'characters', label: 'Characters' },
  { id: 'locations', label: 'Locations' },
  { id: 'general', label: 'General' },
]

/** The note's label, as a colored pill that opens the list of labels. A native select, so the list is never cut off by the panel. */
function LabelPicker({ note, onChange }: { note: Note; onChange: (label: NoteLabel | undefined) => void }) {
  const current = NOTE_LABELS.find((l) => l.id === note.label)
  return (
    <select
      className={`note-label ${current ? 'set' : ''}`}
      style={current && ({ '--label': current.color } as CSSProperties)}
      title="Label this note"
      aria-label={`Label for ${note.title.trim() || 'untitled note'}`}
      value={current?.id ?? ''}
      onChange={(e) => onChange((e.target.value || undefined) as NoteLabel | undefined)}
    >
      <option value="">{current ? 'No label' : 'Add label'}</option>
      {NOTE_LABELS.map((l) => (
        <option key={l.id} value={l.id}>
          {l.name}
        </option>
      ))}
    </select>
  )
}

/** Story notes in three tabs. Characters and locations found in the script can be added in one click. Drag a note's grip to rearrange. */
export function NotesPanel({
  notes,
  characters,
  locations,
  generalOnly = false,
  onChange,
}: {
  notes: StoryNotes
  characters: string[]
  locations: string[]
  /** One plain list of notes, for documents. */
  generalOnly?: boolean
  onChange: (n: StoryNotes) => void
}) {
  const [tab, setTab] = useState<NoteTab>(generalOnly ? 'general' : 'characters')
  const list = notes[tab]
  const detected = tab === 'characters' ? characters : tab === 'locations' ? locations : []
  const missing = detected.filter((d) => !list.some((n) => n.title.trim().toUpperCase() === d))
  const set = (next: StoryNotes[NoteTab]) => onChange({ ...notes, [tab]: next })
  const add = (title = '') => set([{ id: uid(), title, body: '' }, ...list])

  const listRef = useRef<HTMLDivElement>(null)
  /** The note being dragged, and the slot (0 to list.length) it would land in. */
  const [drag, setDrag] = useState<string | null>(null)
  const [slot, setSlot] = useState<number | null>(null)
  const from = list.findIndex((n) => n.id === drag)
  // The slots on either side of the dragged note would leave it where it is.
  const target = from >= 0 && slot !== null && slot !== from && slot !== from + 1 ? slot : null

  const move = (i: number, to: number) => {
    const next = [...list]
    const [note] = next.splice(i, 1)
    next.splice(to > i ? to - 1 : to, 0, note)
    set(next)
  }

  const endDrag = () => {
    setDrag(null)
    setSlot(null)
  }

  const dragOver = (e: DragEvent) => {
    if (from < 0) return
    e.preventDefault()
    const cards = [...(listRef.current?.children ?? [])]
    const i = cards.findIndex((el) => {
      const r = el.getBoundingClientRect()
      return e.clientY < r.top + r.height / 2
    })
    setSlot(i < 0 ? list.length : i)
  }

  const nudge = (i: number, dir: -1 | 1) => {
    if (i + dir < 0 || i + dir >= list.length) return
    move(i, dir === -1 ? i - 1 : i + 2)
    // Keep keyboard focus on the moved note's grip.
    const { id } = list[i]
    requestAnimationFrame(() => {
      const grip = listRef.current?.querySelector<HTMLElement>(`[data-note-grip="${CSS.escape(id)}"]`)
      grip?.focus()
      grip?.closest('.group')?.scrollIntoView({ block: 'nearest' })
    })
  }

  return (
    <div className="flex h-full flex-col">
      {!generalOnly && <div className="mx-3 mb-2 flex rounded-lg bg-[var(--hover)] p-0.5">
        {TABS.map((t) => (
          <button
            key={t.id}
            className={`flex-1 rounded-md py-1 text-[12px] font-medium ${tab === t.id ? 'bg-[var(--panel)] shadow-sm' : 'text-[var(--muted)]'}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
            {notes[t.id].length > 0 && <span className="ml-1 text-[10.5px] text-[var(--faint)]">{notes[t.id].length}</span>}
          </button>
        ))}
      </div>}
      <div
        className="thin-scroll flex-1 space-y-2 overflow-y-auto px-3 pb-3"
        onDragOver={dragOver}
        onDrop={(e) => {
          if (from < 0) return
          e.preventDefault()
          if (target !== null) move(from, target)
          endDrag()
        }}
      >
        <button className="ui-btn w-full justify-center border border-dashed border-[var(--border)] text-[var(--muted)]" onClick={() => add()}>
          <Plus size={14} /> New note
        </button>
        {missing.length > 0 && (
          <div className="flex flex-wrap gap-1.5 py-1">
            <span className="w-full text-[11px] text-[var(--faint)]">From your script:</span>
            {missing.slice(0, 20).map((m) => (
              <button key={m} className="rounded-full border border-[var(--border)] px-2 py-0.5 text-[11.5px] hover:border-[var(--accent)] hover:text-[var(--accent)]" onClick={() => add(m)}>
                + {m}
              </button>
            ))}
          </div>
        )}
        <div ref={listRef} className="space-y-2">
          {list.map((n, i) => (
            <div key={n.id} className={`group relative rounded-lg border border-[var(--border)] bg-[var(--panel)] p-2.5 shadow-sm ${drag === n.id ? 'opacity-40' : ''}`}>
              {target === i && <div className="absolute -top-[6px] right-0 left-0 h-0.5 rounded bg-[var(--accent)]" />}
              {target === list.length && i === list.length - 1 && <div className="absolute right-0 -bottom-[6px] left-0 h-0.5 rounded bg-[var(--accent)]" />}
              <div className="flex items-center gap-1">
                {list.length > 1 && (
                  // Only the grip drags, so selecting text in the note still works. A span, because Firefox won't drag a button.
                  <span
                    data-note-grip={n.id}
                    role="button"
                    tabIndex={0}
                    draggable
                    className="-ml-1 flex-none cursor-grab rounded text-[var(--faint)] hover:text-[var(--muted)] focus-visible:text-[var(--accent)]"
                    title="Drag to rearrange, or use the arrow keys"
                    aria-label={`Move ${n.title.trim() || 'untitled note'}. Use the up and down arrow keys to move.`}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move'
                      // A private type, so a note dropped on the page doesn't insert text.
                      e.dataTransfer.setData('application/x-screenwriter-note', n.id)
                      const card = e.currentTarget.closest('.group')
                      if (card) e.dataTransfer.setDragImage(card, 12, 18)
                      setDrag(n.id)
                    }}
                    onDragEnd={endDrag}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                        e.preventDefault()
                        nudge(i, e.key === 'ArrowUp' ? -1 : 1)
                      }
                    }}
                  >
                    <GripVertical size={14} />
                  </span>
                )}
                <input
                  className="min-w-0 flex-1 bg-transparent text-[13px] font-semibold outline-none placeholder:text-[var(--placeholder)]"
                  placeholder={tab === 'characters' ? 'Character name' : tab === 'locations' ? 'Location' : 'Title'}
                  value={n.title}
                  onChange={(e) => set(list.map((x) => (x.id === n.id ? { ...x, title: e.target.value } : x)))}
                />
                <button className="ui-icon-btn !h-6 !w-6 opacity-0 group-hover:opacity-100" title="Delete note" onClick={() => set(list.filter((x) => x.id !== n.id))}>
                  <Trash2 size={13} />
                </button>
              </div>
              <LabelPicker note={n} onChange={(label) => set(list.map((x) => (x.id === n.id ? { ...x, label } : x)))} />
              <textarea
                className="mt-1 min-h-[72px] w-full resize-y bg-transparent text-[12.5px] leading-relaxed outline-none placeholder:text-[var(--placeholder)]"
                placeholder={tab === 'characters' ? 'Backstory, wants, needs, arc…' : tab === 'locations' ? 'Look, mood, practical notes…' : 'Ideas, research, reminders…'}
                value={n.body}
                onChange={(e) => set(list.map((x) => (x.id === n.id ? { ...x, body: e.target.value } : x)))}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
