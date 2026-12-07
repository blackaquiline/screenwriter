import { Link2, Link2Off, Plus, Trash2, Wand2, X } from 'lucide-react'
import { useState } from 'react'
import { STORYLINE_COLORS, uid, type BeatBoard as Board, type BeatCard } from '../lib/types'
import { Popover, Toggle } from './Popover'

export interface BoardScene {
  sid: string
  number: number
  heading: string
  page: number
}

interface Props {
  board: Board
  scenes: BoardScene[]
  compact?: boolean
  onChange: (b: Board, movedLinked?: boolean) => void
  onCreateFromScenes: () => void
  onJumpToScene: (sid: string) => void
}

type DropTarget = { actId: string; index: number }

/** Corkboard of index cards grouped by act. */
export function BeatBoard({ board, scenes, compact, onChange, onCreateFromScenes, onJumpToScene }: Props) {
  const [drag, setDrag] = useState<string | null>(null)
  const [target, setTarget] = useState<DropTarget | null>(null)
  const sceneBySid = new Map(scenes.map((s) => [s.sid, s]))
  const linked = new Set(board.cards.map((c) => c.sceneId).filter(Boolean))
  const unlinkedScenes = scenes.filter((s) => !linked.has(s.sid) && s.heading.trim()).length

  const update = (cards: BeatCard[], movedLinked = false) => onChange({ ...board, cards }, movedLinked)
  const patchCard = (id: string, patch: Partial<BeatCard>) => update(board.cards.map((c) => (c.id === id ? { ...c, ...patch } : c)))

  const addCard = (actId: string) =>
    update([...board.cards, { id: uid(), actId, title: '', synopsis: '', storylineId: board.storylines[0]?.id }])

  const drop = () => {
    if (!drag || !target) return
    const card = board.cards.find((c) => c.id === drag)
    setDrag(null)
    setTarget(null)
    if (!card) return
    const rest = board.cards.filter((c) => c.id !== drag)
    const inAct = rest.filter((c) => c.actId === target.actId)
    const before = inAct[target.index]
    const moved = { ...card, actId: target.actId }
    const at = before ? rest.indexOf(before) : rest.length
    // Keep cards of the same act together: insert after the last card of that act when appending.
    let insertAt = at
    if (!before) {
      const lastOfAct = [...rest].reverse().find((c) => c.actId === target.actId)
      insertAt = lastOfAct ? rest.indexOf(lastOfAct) + 1 : rest.length
    }
    rest.splice(insertAt, 0, moved)
    update(orderByActs(rest, board.acts.map((a) => a.id)), !!card.sceneId)
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-none flex-wrap items-center gap-2 border-b border-[var(--border)] bg-[var(--panel)] px-4 py-2">
        <span className="mr-2 text-[13px] font-semibold">Beat Board</span>
        <button className="ui-btn border border-[var(--border)]" onClick={onCreateFromScenes} disabled={!unlinkedScenes} title="Add a card for every scene that has none">
          <Wand2 size={14} /> Cards from scenes{unlinkedScenes ? ` (${unlinkedScenes})` : ''}
        </button>
        <button className="ui-btn" onClick={() => onChange({ ...board, acts: [...board.acts, { id: uid(), title: `Act ${board.acts.length + 1}` }] })}>
          <Plus size={14} /> Act
        </button>
        <div className="flex-1" />
        <div className="flex flex-wrap items-center gap-1.5">
          {board.storylines.map((s) => (
            <StorylineChip
              key={s.id}
              name={s.name}
              color={s.color}
              onRename={(name) => onChange({ ...board, storylines: board.storylines.map((x) => (x.id === s.id ? { ...x, name } : x)) })}
              onColor={(color) => onChange({ ...board, storylines: board.storylines.map((x) => (x.id === s.id ? { ...x, color } : x)) })}
              onDelete={() =>
                onChange({
                  ...board,
                  storylines: board.storylines.filter((x) => x.id !== s.id),
                  cards: board.cards.map((c) => (c.storylineId === s.id ? { ...c, storylineId: undefined } : c)),
                })
              }
            />
          ))}
          <button
            className="ui-icon-btn !h-7 !w-7"
            title="Add storyline"
            onClick={() =>
              onChange({
                ...board,
                storylines: [
                  ...board.storylines,
                  { id: uid(), name: `${String.fromCharCode(65 + board.storylines.length)} Story`, color: STORYLINE_COLORS[board.storylines.length % STORYLINE_COLORS.length] },
                ],
              })
            }
          >
            <Plus size={14} />
          </button>
        </div>
        <div className="ml-2 w-56">
          <Toggle on={board.syncOrder} onChange={(v) => onChange({ ...board, syncOrder: v })} label="Reorder script with cards" />
        </div>
      </div>

      <div className="thin-scroll flex-1 overflow-auto p-4" onDragOver={(e) => drag && e.preventDefault()}>
        {board.acts.map((act) => {
          const cards = board.cards.filter((c) => c.actId === act.id)
          return (
            <section key={act.id} className="mb-5">
              <div className="group mb-2 flex items-center gap-2">
                <input
                  className="rounded bg-transparent px-1 text-[13px] font-semibold tracking-wide uppercase outline-none focus:bg-[var(--panel)]"
                  value={act.title}
                  onChange={(e) => onChange({ ...board, acts: board.acts.map((a) => (a.id === act.id ? { ...a, title: e.target.value } : a)) })}
                />
                <span className="text-[11px] text-[var(--faint)]">{cards.length} cards</span>
                {board.acts.length > 1 && (
                  <button
                    className="ui-icon-btn !h-6 !w-6 opacity-0 group-hover:opacity-100"
                    title="Remove act (its cards move to the previous act)"
                    onClick={() => {
                      const idx = board.acts.findIndex((a) => a.id === act.id)
                      const fallback = board.acts[idx - 1] ?? board.acts[idx + 1]
                      onChange({
                        ...board,
                        acts: board.acts.filter((a) => a.id !== act.id),
                        cards: board.cards.map((c) => (c.actId === act.id ? { ...c, actId: fallback.id } : c)),
                      })
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
              <div
                className={`grid gap-3 rounded-xl p-2 transition-colors ${drag ? 'bg-[var(--hover)]' : ''}`}
                style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${compact ? 180 : 210}px, 1fr))` }}
                onDragOver={(e) => {
                  if (!drag) return
                  e.preventDefault()
                  if (e.target === e.currentTarget) setTarget({ actId: act.id, index: cards.length })
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  drop()
                }}
              >
                {cards.map((card, i) => {
                  const story = board.storylines.find((s) => s.id === card.storylineId)
                  const scene = card.sceneId ? sceneBySid.get(card.sceneId) : undefined
                  const showMarker = target && drag && target.actId === act.id && target.index === i && drag !== card.id
                  return (
                    <div
                      key={card.id}
                      className={`group relative flex min-h-[132px] flex-col rounded-lg border border-[var(--border)] bg-[var(--paper)] shadow-sm transition-opacity ${drag === card.id ? 'opacity-40' : ''}`}
                      onDragOver={(e) => {
                        if (!drag) return
                        e.preventDefault()
                        e.stopPropagation()
                        const r = e.currentTarget.getBoundingClientRect()
                        setTarget({ actId: act.id, index: e.clientX < r.left + r.width / 2 ? i : i + 1 })
                      }}
                      onDrop={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        drop()
                      }}
                    >
                      {showMarker && <div className="absolute top-1 bottom-1 -left-2 w-1 rounded bg-[var(--accent)]" />}
                      <div
                        draggable
                        onDragStart={(e) => {
                          setDrag(card.id)
                          e.dataTransfer.effectAllowed = 'move'
                          e.dataTransfer.setData('text/plain', card.id)
                        }}
                        onDragEnd={() => {
                          setDrag(null)
                          setTarget(null)
                        }}
                        className="h-2.5 cursor-grab rounded-t-lg"
                        style={{ background: story?.color ?? 'var(--border)' }}
                        title="Drag to move"
                      />
                      <div className="flex flex-1 flex-col gap-1 p-2.5 pt-2" draggable={false}>
                        <input
                          className="w-full bg-transparent text-[13px] font-semibold outline-none placeholder:text-[var(--placeholder)]"
                          placeholder="Card title"
                          value={card.title}
                          onChange={(e) => patchCard(card.id, { title: e.target.value })}
                        />
                        <textarea
                          className="w-full flex-1 resize-none bg-transparent text-[12.5px] leading-snug text-[var(--muted)] outline-none placeholder:text-[var(--placeholder)]"
                          placeholder="Synopsis"
                          rows={3}
                          value={card.synopsis}
                          onChange={(e) => patchCard(card.id, { synopsis: e.target.value })}
                        />
                        <div className="flex items-center gap-1 pt-1 text-[11px] text-[var(--faint)]">
                          <Popover
                            className="w-40"
                            title="Storyline"
                            trigger={() => (
                              <span className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-[var(--hover)]">
                                <span className="h-2 w-2 rounded-full" style={{ background: story?.color ?? 'var(--border)' }} />
                                {story?.name ?? 'No storyline'}
                              </span>
                            )}
                          >
                            {(close) => (
                              <>
                                {board.storylines.map((s) => (
                                  <button
                                    key={s.id}
                                    className={`ui-menu-item ${s.id === card.storylineId ? 'selected' : ''}`}
                                    onClick={() => {
                                      patchCard(card.id, { storylineId: s.id })
                                      close()
                                    }}
                                  >
                                    <span className="flex items-center gap-2">
                                      <span className="h-2.5 w-2.5 rounded-full" style={{ background: s.color }} />
                                      {s.name}
                                    </span>
                                  </button>
                                ))}
                                <button
                                  className="ui-menu-item"
                                  onClick={() => {
                                    patchCard(card.id, { storylineId: undefined })
                                    close()
                                  }}
                                >
                                  None
                                </button>
                              </>
                            )}
                          </Popover>
                          <span className="flex-1" />
                          {card.sceneId &&
                            (scene ? (
                              <button className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-[var(--hover)] hover:text-[var(--accent)]" title={scene.heading} onClick={() => onJumpToScene(scene.sid)}>
                                <Link2 size={11} /> Sc {scene.number} · p.{scene.page}
                              </button>
                            ) : (
                              <button className="flex items-center gap-1 rounded px-1 py-0.5 text-[#e5484d] hover:bg-[var(--hover)]" title="This scene is no longer in the script. Click to unlink." onClick={() => patchCard(card.id, { sceneId: undefined })}>
                                <Link2Off size={11} /> Scene removed
                              </button>
                            ))}
                          <button
                            className="ui-icon-btn !h-5 !w-5 opacity-0 group-hover:opacity-100"
                            title="Delete card (the scene stays in the script)"
                            onClick={() => update(board.cards.filter((c) => c.id !== card.id))}
                          >
                            <X size={12} />
                          </button>
                        </div>
                      </div>
                    </div>
                  )
                })}
                <button
                  className="flex min-h-[132px] items-center justify-center gap-1 rounded-lg border border-dashed border-[var(--border)] text-[12.5px] text-[var(--faint)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  onClick={() => addCard(act.id)}
                  onDragOver={(e) => {
                    if (!drag) return
                    e.preventDefault()
                    e.stopPropagation()
                    setTarget({ actId: act.id, index: cards.length })
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    drop()
                  }}
                >
                  {target && drag && target.actId === act.id && target.index === cards.length ? 'Drop here' : <><Plus size={14} /> Card</>}
                </button>
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}

function StorylineChip({ name, color, onRename, onColor, onDelete }: { name: string; color: string; onRename: (n: string) => void; onColor: (c: string) => void; onDelete: () => void }) {
  return (
    <Popover
      align="right"
      className="w-56 p-3"
      title="Edit storyline"
      trigger={() => (
        <span className="flex items-center gap-1.5 rounded-full border border-[var(--border)] px-2 py-0.5 text-[12px] hover:bg-[var(--hover)]">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
          {name}
        </span>
      )}
    >
      {() => (
        <div className="space-y-2.5">
          <input className="ui-input" value={name} onChange={(e) => onRename(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            {STORYLINE_COLORS.map((c) => (
              <button key={c} className={`swatch ${c === color ? 'selected' : ''}`} style={{ background: c }} onClick={() => onColor(c)} />
            ))}
          </div>
          <button className="ui-btn !h-7 text-[#e5484d]" onClick={onDelete}>
            <Trash2 size={13} /> Remove storyline
          </button>
        </div>
      )}
    </Popover>
  )
}

/** Keep the card list grouped act by act, preserving order inside each act. */
export function orderByActs(cards: BeatCard[], actOrder: string[]): BeatCard[] {
  return actOrder.flatMap((a) => cards.filter((c) => c.actId === a)).concat(cards.filter((c) => !actOrder.includes(c.actId)))
}

/** After scenes move in the script, put linked cards back in script order (in the slots they hold). */
export function syncCardsToScript(cards: BeatCard[], sceneOrder: string[]): BeatCard[] {
  const pos = new Map(sceneOrder.map((sid, i) => [sid, i]))
  const linkedIdx = cards.map((c, i) => (c.sceneId && pos.has(c.sceneId) ? i : -1)).filter((i) => i >= 0)
  const sorted = linkedIdx.map((i) => cards[i]).sort((a, b) => pos.get(a.sceneId!)! - pos.get(b.sceneId!)!)
  const out = [...cards]
  linkedIdx.forEach((slot, k) => (out[slot] = { ...sorted[k], actId: cards[slot].actId }))
  return out
}
