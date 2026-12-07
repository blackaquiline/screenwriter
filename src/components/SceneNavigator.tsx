import { Archive, GripVertical } from 'lucide-react'
import { useState } from 'react'
import { Toggle } from './Popover'

export interface SceneItem {
  index: number
  heading: string
  number: number
  page: number
  pages: number
}

export function SceneNavigator({
  scenes,
  currentScene,
  sceneNumbers,
  onToggleNumbers,
  onJump,
  onMove,
  onStash,
}: {
  scenes: SceneItem[]
  currentScene: number
  sceneNumbers: boolean
  onToggleNumbers: (v: boolean) => void
  onJump: (sceneIdx: number) => void
  onMove: (from: number, to: number) => void
  onStash: (sceneIdx: number) => void
}) {
  const [drag, setDrag] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)

  const drop = (target: number) => {
    if (drag !== null && target !== drag && target !== drag + 1) onMove(drag, target)
    setDrag(null)
    setOver(null)
  }

  return (
    <div className="flex h-full flex-col">
      <div className="px-4 pt-4 pb-2">
        <h3 className="text-[11px] font-semibold tracking-wider text-[var(--muted)] uppercase">Scenes</h3>
      </div>
      <div className="border-b border-[var(--border)] px-4 pb-2">
        <Toggle on={sceneNumbers} onChange={onToggleNumbers} label="Scene numbers" />
      </div>
      <div className="thin-scroll flex-1 overflow-y-auto px-2 py-2" onDragOver={(e) => e.preventDefault()}>
        {scenes.length === 0 && <p className="px-2 py-3 text-[12.5px] text-[var(--muted)]">No scenes yet. Start a line with INT. or EXT., or press Ctrl/⌘ + 1.</p>}
        {scenes.map((s, i) => (
          <div
            key={`${s.index}-${i}`}
            draggable
            onDragStart={(e) => {
              setDrag(i)
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/plain', String(i))
            }}
            onDragEnd={() => {
              setDrag(null)
              setOver(null)
            }}
            onDragOver={(e) => {
              e.preventDefault()
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
              setOver(e.clientY < r.top + r.height / 2 ? i : i + 1)
            }}
            onDrop={(e) => {
              e.preventDefault()
              drop(over ?? i)
            }}
            className="relative"
          >
            {over === i && drag !== null && <div className="absolute -top-px right-2 left-2 h-0.5 rounded bg-[var(--accent)]" />}
            <button
              onClick={() => onJump(i)}
              className={`group flex w-full items-start gap-1.5 rounded-lg px-1.5 py-1.5 text-left hover:bg-[var(--hover)] ${currentScene === i ? 'bg-[var(--accent-soft)]' : ''} ${drag === i ? 'opacity-40' : ''}`}
            >
              <GripVertical size={14} className="mt-0.5 flex-none cursor-grab text-[var(--faint)] opacity-0 group-hover:opacity-100" />
              <span className="w-5 flex-none pt-px text-right text-[11px] text-[var(--faint)] tabular-nums">{s.number}</span>
              <span className="min-w-0 flex-1">
                <span className={`block truncate text-[12.5px] font-medium uppercase ${currentScene === i ? 'text-[var(--accent)]' : ''}`}>{s.heading || 'Untitled scene'}</span>
                <span className="text-[11px] text-[var(--faint)]">
                  p. {s.page} · {eighths(s.pages)} pg
                </span>
              </span>
            </button>
            <span
              role="button"
              tabIndex={0}
              title="Move this scene to the Stash"
              className="ui-icon-btn absolute top-1.5 right-1.5 !h-6 !w-6 bg-[var(--panel-2)] opacity-0 hover:opacity-100 focus:opacity-100 [div:hover>&]:opacity-70"
              onClick={() => onStash(i)}
            >
              <Archive size={13} />
            </span>
            {i === scenes.length - 1 && over === scenes.length && drag !== null && <div className="absolute right-2 -bottom-px left-2 h-0.5 rounded bg-[var(--accent)]" />}
          </div>
        ))}
      </div>
    </div>
  )
}

/** Scene length in the industry's eighths-of-a-page notation, e.g. "1 3/8". */
export function eighths(pages: number) {
  const e = Math.max(1, Math.round(pages * 8))
  const whole = Math.floor(e / 8)
  const rem = e % 8
  return [whole ? String(whole) : '', rem ? `${rem}/8` : ''].filter(Boolean).join(' ')
}
