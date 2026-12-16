import { Archive, Bookmark, Flag, GripVertical, Pencil } from 'lucide-react'
import { useState } from 'react'
import type { LocationEntry } from '../lib/docModel'
import { Toggle } from './Popover'
import { RenameField } from './RenameField'
import { MarkersList } from './MarkersList'

export type NavTab = 'scenes' | 'locations' | 'markers'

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
  boldHeadings,
  onToggleBold,
  onJump,
  onMove,
  onStash,
  locations,
  onJumpLocation,
  onRenameLocation,
  tab,
  onTab,
  markers,
}: {
  scenes: SceneItem[]
  currentScene: number
  sceneNumbers: boolean
  onToggleNumbers: (v: boolean) => void
  boldHeadings: boolean
  onToggleBold: (v: boolean) => void
  onJump: (sceneIdx: number) => void
  onMove: (from: number, to: number) => void
  onStash: (sceneIdx: number) => void
  locations: LocationEntry[]
  /** Jump to a block index (the location's first scene). */
  onJumpLocation: (blockIndex: number) => void
  onRenameLocation: (oldName: string, newName: string) => void
  tab: NavTab
  onTab: (tab: NavTab) => void
  /** Props for the Markers tab. */
  markers: Parameters<typeof MarkersList>[0]
}) {
  const setTab = onTab
  const [drag, setDrag] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)

  // Markers grouped by the scene they sit in (a scene runs from its heading to the next one).
  const sceneMarkers = scenes.map((s, i) => {
    const end = i + 1 < scenes.length ? scenes[i + 1].index : Infinity
    return markers.bookmarks.filter((b) => b.blockIndex >= s.index && b.blockIndex < end)
  })

  const drop = (target: number) => {
    if (drag !== null && target !== drag && target !== drag + 1) onMove(drag, target)
    setDrag(null)
    setOver(null)
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex gap-1 px-3 pt-3 pb-2" role="tablist" aria-label="Navigator">
        {(['scenes', 'locations', 'markers'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`ui-btn !h-7 flex-1 justify-center !px-1 !text-[12.5px] ${tab === t ? 'active' : 'text-[var(--muted)]'}`} onClick={() => setTab(t)}>
            {t === 'scenes' ? 'Scenes' : t === 'locations' ? `Locations${locations.length ? ` ${locations.length}` : ''}` : `Markers${markers.bookmarks.length ? ` ${markers.bookmarks.length}` : ''}`}
          </button>
        ))}
      </div>
      {tab === 'markers' ? (
        <MarkersList {...markers} />
      ) : tab === 'locations' ? (
        <LocationList locations={locations} onJump={onJumpLocation} onRename={onRenameLocation} />
      ) : (
        <>
          <div className="border-b border-[var(--border)] px-4 pb-2">
            <Toggle on={sceneNumbers} onChange={onToggleNumbers} label="Scene numbers" />
            <Toggle on={boldHeadings} onChange={onToggleBold} label="Bold scene headings" />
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
                {sceneMarkers[i].length > 0 && (
                  <div className="flex flex-wrap gap-1 pr-1.5 pb-1.5 pl-[52px]">
                    {sceneMarkers[i].map((b) => (
                      <button
                        key={b.id}
                        className="flex max-w-full min-w-0 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--panel)] px-1.5 py-0.5 text-[11px] text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)]"
                        title={`Jump to ${b.kind === 'leftOff' ? 'where you left off' : `marker ${b.name}`}`}
                        onClick={() => markers.onJump(b.id)}
                      >
                        {b.kind === 'leftOff' ? <Bookmark size={11} className="flex-none text-[var(--accent)]" /> : <Flag size={11} className="flex-none text-[#d99a1e]" />}
                        <span className="truncate">{b.name}</span>
                      </button>
                    ))}
                  </div>
                )}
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
        </>
      )}
    </div>
  )
}

function LocationList({ locations, onJump, onRename }: { locations: LocationEntry[]; onJump: (blockIndex: number) => void; onRename: (oldName: string, newName: string) => void }) {
  const [renaming, setRenaming] = useState<string | null>(null)
  return (
    <div className="thin-scroll flex-1 overflow-y-auto border-t border-[var(--border)] px-2 py-2">
      {locations.length === 0 && <p className="px-2 py-3 text-[12.5px] leading-relaxed text-[var(--muted)]">Locations appear here from your scene headings, like INT. DINER - NIGHT.</p>}
      {locations.map((l) => (
        <div key={l.name} className="group flex items-center gap-1.5 rounded-lg py-1 pr-1 pl-2 hover:bg-[var(--hover)]">
          {renaming === l.name ? (
            <RenameField
              value={l.name}
              existing={locations.map((x) => x.name)}
              what="location"
              onCancel={() => setRenaming(null)}
              onRename={(next) => {
                setRenaming(null)
                onRename(l.name, next)
              }}
            />
          ) : (
            <>
              <button
                className="min-w-0 flex-1 py-0.5 text-left"
                onClick={() => onJump(l.firstBlock)}
                onDoubleClick={() => setRenaming(l.name)}
                title="Jump to the first scene here. Double-click to rename."
              >
                <span className="block truncate text-[12.5px] font-medium uppercase">{l.name}</span>
                <span className="text-[11px] text-[var(--faint)]">
                  {l.scenes} {l.scenes === 1 ? 'scene' : 'scenes'}
                </span>
              </button>
              <button
                className="ui-icon-btn !h-7 !w-7 flex-none opacity-0 group-hover:opacity-60 hover:!opacity-100 focus:opacity-100"
                title={`Rename ${l.name} everywhere`}
                aria-label={`Rename ${l.name}`}
                onClick={() => setRenaming(l.name)}
              >
                <Pencil size={14} />
              </button>
            </>
          )}
        </div>
      ))}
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
