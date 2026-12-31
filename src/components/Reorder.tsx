import { ArrowDownAZ, ArrowLeft, ArrowRight, ChevronsLeft, GripVertical } from 'lucide-react'
import { useRef, useState, type DragEvent, type ReactNode } from 'react'
import { MenuItem } from './FileCards'

/** Rearranging a grid of cards: by dragging a grip, with the arrow keys on it, or from a card's menu. */

/** Its own type, so a card being rearranged never counts as files dropped on a project or folder. */
const DRAG_TYPE = 'application/x-screenwriter-order'

export interface Reorder {
  gridProps: {
    ref: (el: HTMLElement | null) => void
    onDragOver: (e: DragEvent) => void
    onDragLeave: (e: DragEvent) => void
    onDrop: (e: DragEvent) => void
  }
  /** Goes around each card: shows where a dragged card would land. */
  wrap: (id: string, card: ReactNode) => ReactNode
  /** Nothing when there is only one card. */
  grip: (id: string, label: string) => ReactNode
  menu: (id: string, close: () => void) => ReactNode
}

/** "onMove" gets the card, and the place (from 0) it should have among "ids". */
export function useReorder(ids: string[], enabled: boolean, onMove: (id: string, to: number) => void): Reorder {
  const grid = useRef<HTMLElement | null>(null)
  const [drag, setDrag] = useState<string | null>(null)
  /** The card pointed at, and which side of it. */
  const [over, setOver] = useState<{ id: string; after: boolean; stacked: boolean } | null>(null)
  const on = enabled && ids.length > 1
  const from = drag === null ? -1 : ids.indexOf(drag)

  const placeFor = (o: typeof over) => {
    if (!o || from < 0) return from
    const slot = ids.indexOf(o.id) + (o.after ? 1 : 0)
    return slot > from ? slot - 1 : slot
  }
  const marked = over && placeFor(over) !== from ? over : null

  const cards = () => [...(grid.current?.querySelectorAll<HTMLElement>(':scope > [data-order-id]') ?? [])]
  const pointedAt = (e: DragEvent) => {
    const boxes = cards().map((el) => ({ id: el.dataset.orderId!, r: el.getBoundingClientRect() }))
    if (!boxes.length) return null
    const stacked = boxes.every((b) => Math.abs(b.r.left - boxes[0].r.left) < 2)
    const distance = (r: DOMRect) => Math.hypot(Math.max(r.left - e.clientX, 0, e.clientX - r.right), Math.max(r.top - e.clientY, 0, e.clientY - r.bottom))
    const { id, r } = boxes.reduce((a, b) => (distance(b.r) < distance(a.r) ? b : a))
    return { id, stacked, after: stacked ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2 }
  }
  const end = () => {
    setDrag(null)
    setOver(null)
  }

  const step = (id: string, to: number) => {
    if (to < 0 || to >= ids.length) return
    onMove(id, to)
    // Keep keyboard focus on the moved card's grip.
    requestAnimationFrame(() => {
      const card = cards().find((el) => el.dataset.orderId === id)
      card?.querySelector<HTMLElement>('[data-order-grip]')?.focus()
      card?.scrollIntoView({ block: 'nearest' })
    })
  }

  return {
    gridProps: {
      ref: (el) => {
        grid.current = el
      },
      onDragOver: (e) => {
        if (from < 0 || !e.dataTransfer.types.includes(DRAG_TYPE)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        const next = pointedAt(e)
        setOver((o) => (o?.id === next?.id && o?.after === next?.after && o?.stacked === next?.stacked ? o : next))
      },
      onDragLeave: (e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(null),
      onDrop: (e) => {
        if (from < 0 || !e.dataTransfer.types.includes(DRAG_TYPE)) return
        e.preventDefault()
        const to = placeFor(pointedAt(e))
        const id = drag!
        end()
        if (to !== from) onMove(id, to)
      },
    },
    wrap: (id, card) => (
      <div key={id} data-order-id={id} className={`relative min-w-0 *:h-full ${from >= 0 && drag === id ? 'opacity-40' : ''}`}>
        {card}
        {marked?.id === id && (
          <span
            data-order-marker
            className={`pointer-events-none absolute z-10 rounded bg-[var(--accent)] ${marked.stacked ? `right-0 left-0 !h-[3px] ${marked.after ? '-bottom-2' : '-top-2'}` : `top-0 bottom-0 w-[3px] ${marked.after ? '-right-2' : '-left-2'}`}`}
          />
        )}
      </div>
    ),
    grip: (id, label) =>
      on && (
        // A span, because Firefox won't drag a button.
        <span
          data-order-grip
          role="button"
          tabIndex={0}
          draggable
          className="flex h-7 w-5 flex-none cursor-grab items-center justify-center rounded text-[var(--faint)] hover:text-[var(--muted)] focus-visible:text-[var(--accent)]"
          title="Drag to rearrange, or use the arrow keys"
          aria-label={`Rearrange ${label}. Use the arrow keys to move it.`}
          onDragStart={(e) => {
            e.stopPropagation()
            e.dataTransfer.effectAllowed = 'move'
            e.dataTransfer.setData(DRAG_TYPE, id)
            const card = e.currentTarget.closest('[data-order-id]')
            if (card) {
              const r = card.getBoundingClientRect()
              e.dataTransfer.setDragImage(card, e.clientX - r.left, e.clientY - r.top)
            }
            setDrag(id)
          }}
          onDragEnd={end}
          onKeyDown={(e) => {
            const dir = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : 0
            if (!dir) return
            e.preventDefault()
            step(id, ids.indexOf(id) + dir)
          }}
        >
          <GripVertical size={15} />
        </span>
      ),
    menu: (id, close) => {
      if (!on) return null
      const i = ids.indexOf(id)
      const item = (icon: ReactNode, text: string, to: number, disabled: boolean) => (
        <MenuItem
          icon={icon}
          disabled={disabled}
          onClick={() => {
            close()
            onMove(id, to)
          }}
        >
          {text}
        </MenuItem>
      )
      return (
        <>
          {item(<ChevronsLeft size={14} />, 'Move to front', 0, i === 0)}
          {item(<ArrowLeft size={14} />, 'Move earlier', i - 1, i === 0)}
          {item(<ArrowRight size={14} />, 'Move later', i + 1, i === ids.length - 1)}
          <div className="my-1 h-px bg-[var(--border)]" />
        </>
      )
    },
  }
}

/** Beside a section's heading while it is in the person's own order: goes back to the usual one. */
export function ResetOrder({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button className="flex items-center gap-1 text-[12px] text-[var(--muted)] hover:text-[var(--accent)]" title="Go back from your own order" onClick={onClick}>
      <ArrowDownAZ size={13} /> {label}
    </button>
  )
}
