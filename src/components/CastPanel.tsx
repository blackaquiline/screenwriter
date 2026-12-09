import { GripVertical, Palette, Pencil } from 'lucide-react'
import { useRef, useState } from 'react'
import type { CastEntry } from '../lib/docModel'
import { HIGHLIGHT_COLORS, TEXT_COLORS, type CastColor, type ScriptSettings } from '../lib/types'
import { Popover, Toggle } from './Popover'
import { RenameField } from './RenameField'

/** A starter set; any emoji can be typed or pasted into the field below it. */
const EMOJI = ['😀', '😎', '🤓', '😈', '👻', '🤖', '👽', '🦊', '🐺', '🐱', '🦁', '🐍', '🦉', '🌹', '🔥', '⭐', '💎', '❤️', '💀', '🎭', '🕵️', '👮', '👩‍⚕️', '👨‍🍳', '🧙', '👑', '🎸', '🔪', '💼', '🚀']

/** The first emoji (one user-perceived character) in a string, or undefined. */
function firstEmoji(s: string): string | undefined {
  const t = s.trim()
  if (!t) return undefined
  const seg = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? [...new Intl.Segmenter().segment(t)][0]?.segment : [...t][0]
  return seg && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(seg) ? seg : undefined
}

/**
 * Applies the user's custom order: names they placed come first in that order,
 * and characters they have not placed yet follow in the automatic order.
 */
function orderCast(cast: CastEntry[], sort: 'auto' | 'custom' | undefined, order: string[] | undefined): CastEntry[] {
  if (sort !== 'custom' || !order?.length) return cast
  const rank = new Map(order.map((n, i) => [n, i]))
  const placed = cast.filter((c) => rank.has(c.name)).sort((a, b) => rank.get(a.name)! - rank.get(b.name)!)
  return [...placed, ...cast.filter((c) => !rank.has(c.name))]
}

export function CastPanel({
  cast,
  colors,
  settings,
  sort,
  order,
  onColor,
  onRename,
  onSettings,
  onOrder,
  onJump,
}: {
  /** Cast in the automatic order (most cues first). */
  cast: CastEntry[]
  colors: Record<string, CastColor>
  settings: ScriptSettings
  sort: 'auto' | 'custom'
  order: string[]
  onColor: (name: string, c: CastColor) => void
  /** Rename a character everywhere in the script. */
  onRename: (oldName: string, newName: string) => void
  onSettings: (s: Partial<ScriptSettings>) => void
  onOrder: (sort: 'auto' | 'custom', order?: string[]) => void
  onJump: (name: string) => void
}) {
  const [drag, setDrag] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [emojiText, setEmojiText] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const shown = orderCast(cast, sort, order)

  /** Moves the character at `from` so it lands before index `to`, and switches to the custom order. */
  const move = (from: number, to: number) => {
    const names = shown.map((c) => c.name)
    const [n] = names.splice(from, 1)
    names.splice(to > from ? to - 1 : to, 0, n)
    // Keep names that are not in the script right now, so a cut character keeps its place if it returns.
    const kept = order.filter((x) => !names.includes(x))
    onOrder('custom', [...names, ...kept])
  }

  const drop = (target: number) => {
    if (drag !== null && target !== drag && target !== drag + 1) move(drag, target)
    setDrag(null)
    setOver(null)
  }

  const nudge = (i: number, dir: -1 | 1) => {
    const to = i + dir
    if (to < 0 || to >= shown.length) return
    move(i, dir === 1 ? to + 1 : to)
    // Keep keyboard focus on the moved character's handle.
    requestAnimationFrame(() => listRef.current?.querySelectorAll<HTMLElement>('[data-cast-grip]')[to]?.focus())
  }

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-[var(--border)] px-4 pb-3">
        <Toggle on={settings.autoColor} onChange={(v) => onSettings({ autoColor: v })} label="Auto-Color Character Names" />
        <div className={settings.autoColor ? '' : 'pointer-events-none opacity-40'}>
          <Toggle
            on={settings.autoColorInText}
            onChange={(v) => onSettings({ autoColorInText: v })}
            label="Also inside action & dialogue"
            hint="Colors names like Maya or MAYA wherever they appear."
          />
        </div>
        <Toggle on={settings.exportClean} onChange={(v) => onSettings({ exportClean: v })} label="Print/Export Clean" hint="Strip all colors and highlights from PDF exports." />
      </div>
      {cast.length > 1 && (
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-4 py-2">
          <span className="text-[11px] font-semibold tracking-wider text-[var(--muted)] uppercase">Order</span>
          <div className="flex flex-1 gap-1" role="group" aria-label="Character order">
            <button
              className={`ui-btn !h-6 flex-1 justify-center !text-[12px] ${sort === 'auto' ? 'active' : 'text-[var(--muted)]'}`}
              aria-pressed={sort === 'auto'}
              title="Most cues first (default)"
              onClick={() => onOrder('auto')}
            >
              Most lines
            </button>
            <button
              className={`ui-btn !h-6 flex-1 justify-center !text-[12px] ${sort === 'custom' ? 'active' : 'text-[var(--muted)]'}`}
              aria-pressed={sort === 'custom'}
              title="Your own order. Drag the handles, or focus a handle and use the arrow keys."
              onClick={() => onOrder('custom')}
            >
              Custom
            </button>
          </div>
          {sort === 'custom' && order.length > 0 && (
            <button className="text-[11.5px] text-[var(--muted)] underline-offset-2 hover:text-[var(--text)] hover:underline" title="Clear your custom order" onClick={() => onOrder('auto', [])}>
              Reset
            </button>
          )}
        </div>
      )}
      <div ref={listRef} className="thin-scroll flex-1 overflow-y-auto px-2 py-2" onDragOver={(e) => e.preventDefault()}>
        {cast.length === 0 && (
          <p className="px-2 py-3 text-[12.5px] leading-relaxed text-[var(--muted)]">
            Characters appear here as soon as you write a character cue. Press <span className="kbd">Tab</span> on an empty action line to start one.
          </p>
        )}
        {shown.map((c, i) => {
          const col = colors[c.name] ?? {}
          return (
            <div
              key={c.name}
              className={`group relative flex items-center gap-2 rounded-lg py-1.5 pr-2 pl-0.5 hover:bg-[var(--hover)] ${drag === i ? 'opacity-40' : ''}`}
              draggable={shown.length > 1 && renaming !== c.name}
              onDragStart={(e) => {
                setDrag(i)
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('text/plain', c.name)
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
            >
              {over === i && drag !== null && <div className="absolute -top-px right-2 left-2 h-0.5 rounded bg-[var(--accent)]" />}
              {i === shown.length - 1 && over === shown.length && drag !== null && <div className="absolute right-2 -bottom-px left-2 h-0.5 rounded bg-[var(--accent)]" />}
              {shown.length > 1 ? (
                <button
                  data-cast-grip
                  className="flex-none cursor-grab rounded text-[var(--faint)] opacity-0 group-hover:opacity-100 focus:opacity-100"
                  title="Drag to reorder, or use the arrow keys"
                  aria-label={`Reorder ${c.name}. Use the up and down arrow keys to move.`}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                      e.preventDefault()
                      nudge(i, e.key === 'ArrowUp' ? -1 : 1)
                    }
                  }}
                >
                  <GripVertical size={14} />
                </button>
              ) : (
                <span className="w-3.5 flex-none" />
              )}
              {renaming === c.name ? (
                <RenameField
                  value={c.name}
                  existing={cast.map((x) => x.name)}
                  what="character"
                  onCancel={() => setRenaming(null)}
                  onRename={(next) => {
                    setRenaming(null)
                    onRename(c.name, next)
                  }}
                />
              ) : (
                <>
                  {col.emoji ? (
                    <span className="flex h-3.5 w-3.5 flex-none items-center justify-center text-[13px] leading-none" aria-hidden="true">
                      {col.emoji}
                    </span>
                  ) : (
                    <span className="swatch !h-3.5 !w-3.5 !cursor-default" style={{ background: col.color ?? 'transparent', borderColor: col.color ? 'transparent' : 'var(--border)' }} />
                  )}
                  <button
                    className="min-w-0 flex-1 truncate text-left text-[13px]"
                    onClick={() => onJump(c.name)}
                    onDoubleClick={() => setRenaming(c.name)}
                    title="Jump to first appearance. Double-click to rename."
                  >
                    <span className="rounded px-0.5 font-medium" style={{ color: col.color, background: col.bg, ...(col.bg ? { color: col.color ?? '#1a1a1a' } : {}) }}>
                      {c.name}
                    </span>
                    <span className="ml-1.5 text-[11px] text-[var(--faint)]">{c.cues}</span>
                  </button>
                  <button
                    className="ui-icon-btn !h-7 !w-7 opacity-0 group-hover:opacity-60 hover:!opacity-100 focus:opacity-100"
                    title={`Rename ${c.name} everywhere`}
                    aria-label={`Rename ${c.name}`}
                    onClick={() => setRenaming(c.name)}
                  >
                    <Pencil size={14} />
                  </button>
                </>
              )}
              {renaming !== c.name && (
                <Popover
                  align="right"
                  className="w-[244px] p-3"
                  title={`Color and emoji for ${c.name}`}
                  trigger={() => (
                    <span className="ui-icon-btn !h-7 !w-7 opacity-60 group-hover:opacity-100">
                      <Palette size={15} />
                    </span>
                  )}
                >
                  {() => (
                    <div className="space-y-3">
                      <div>
                        <div className="mb-1.5 text-[11px] font-semibold text-[var(--muted)] uppercase">Text color</div>
                        <div className="flex flex-wrap gap-2">
                          {TEXT_COLORS.map((t) => (
                            <button
                              key={t.value}
                              className={`swatch ${col.color === t.value ? 'selected' : ''}`}
                              style={{ background: t.value }}
                              title={t.name}
                              onClick={() => onColor(c.name, { ...col, color: t.value })}
                            />
                          ))}
                          <button
                            className="swatch flex items-center justify-center text-[10px] text-[var(--muted)]"
                            title="No text color"
                            onClick={() => onColor(c.name, { ...col, color: undefined })}
                          >
                            ⨯
                          </button>
                        </div>
                      </div>
                      <div>
                        <div className="mb-1.5 text-[11px] font-semibold text-[var(--muted)] uppercase">Highlight</div>
                        <div className="flex flex-wrap gap-2">
                          {HIGHLIGHT_COLORS.map((t) => (
                            <button
                              key={t.value}
                              className={`swatch !rounded-[5px] ${col.bg === t.value ? 'selected' : ''}`}
                              style={{ background: t.value }}
                              title={t.name}
                              onClick={() => onColor(c.name, { ...col, bg: t.value })}
                            />
                          ))}
                          <button
                            className="swatch !rounded-[5px] flex items-center justify-center text-[10px] text-[var(--muted)]"
                            title="No highlight"
                            onClick={() => onColor(c.name, { ...col, bg: undefined })}
                          >
                            ⨯
                          </button>
                        </div>
                      </div>
                      <div>
                        <div className="mb-1.5 text-[11px] font-semibold text-[var(--muted)] uppercase">Emoji</div>
                        <div className="grid grid-cols-8 gap-0.5">
                          {EMOJI.map((em) => (
                            <button
                              key={em}
                              className={`flex h-[26px] items-center justify-center rounded-md text-[15px] hover:bg-[var(--hover)] ${col.emoji === em ? 'bg-[var(--accent-soft)] ring-2 ring-[var(--accent)]' : ''}`}
                              title={em}
                              onClick={() => onColor(c.name, { ...col, emoji: col.emoji === em ? undefined : em })}
                            >
                              {em}
                            </button>
                          ))}
                          <button
                            className="flex h-[26px] items-center justify-center rounded-md text-[10px] text-[var(--muted)] hover:bg-[var(--hover)]"
                            title="No emoji"
                            onClick={() => onColor(c.name, { ...col, emoji: undefined })}
                          >
                            ⨯
                          </button>
                        </div>
                        <input
                          className="ui-input mt-2 !h-7 !text-[12.5px]"
                          placeholder="Or type or paste any emoji"
                          value={emojiText}
                          onChange={(e) => {
                            const em = firstEmoji(e.target.value)
                            setEmojiText(em ? '' : e.target.value)
                            if (em) onColor(c.name, { ...col, emoji: em })
                          }}
                        />
                      </div>
                    </div>
                  )}
                </Popover>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
