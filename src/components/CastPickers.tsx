import { Search } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { loadEmoji, searchEmoji } from '../lib/emojiSearch'

/** Normalizes "#abc", "abc" or "#aabbcc" to "#aabbcc"; undefined when it is not a hex color. */
function normalizeHex(s: string): string | undefined {
  const t = s.trim().replace(/^#/, '').toLowerCase()
  if (/^[0-9a-f]{3}$/.test(t)) return `#${[...t].map((c) => c + c).join('')}`
  if (/^[0-9a-f]{6}$/.test(t)) return `#${t}`
  return undefined
}

/**
 * A rainbow swatch that opens the system color picker, plus a hex field. When
 * the current color is not one of the presets, the swatch shows it as selected.
 */
export function CustomColor({
  value,
  presets,
  square,
  label,
  onChange,
}: {
  value: string | undefined
  presets: string[]
  square?: boolean
  label: string
  onChange: (hex: string) => void
}) {
  const isCustom = !!value && !presets.some((p) => p.toLowerCase() === value.toLowerCase())
  const shown = isCustom ? value! : ''
  const [hex, setHex] = useState(shown)
  const [synced, setSynced] = useState(shown)
  if (synced !== shown) {
    // The color changed from outside this field (a preset, the picker, or ⨯): show it.
    setSynced(shown)
    setHex(shown)
  }
  const commit = () => {
    const h = normalizeHex(hex)
    if (h) onChange(h)
    else setHex(shown)
  }
  return (
    <div className="mt-2 flex items-center gap-2">
      <label
        className={`swatch relative overflow-hidden ${square ? '!rounded-[5px]' : ''} ${isCustom ? 'selected' : ''}`}
        style={{
          background: isCustom ? value : 'conic-gradient(#e5484d, #f76b15, #f5d90a, #2f9e64, #0f9b8e, #3e63dd, #8e4ec6, #d6409f, #e5484d)',
        }}
        title={`Custom ${label}`}
      >
        <input
          type="color"
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          aria-label={`Custom ${label}`}
          value={normalizeHex(value ?? '') ?? '#888888'}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      <input
        className="ui-input !h-6 min-w-0 flex-1 !px-2 font-mono !text-[12px]"
        placeholder="#hex"
        aria-label={`${label} hex code`}
        spellCheck={false}
        value={hex}
        onChange={(e) => {
          setHex(e.target.value)
          const h = normalizeHex(e.target.value)
          if (h && e.target.value.replace(/^#/, '').length === 6) onChange(h)
        }}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </div>
  )
}

/** The first emoji (one user-perceived character) in a string, or undefined. */
function firstEmoji(s: string): string | undefined {
  const t = s.trim()
  if (!t) return undefined
  const seg = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? [...new Intl.Segmenter().segment(t)][0]?.segment : [...t][0]
  return seg && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(seg) ? seg : undefined
}

/** Splits a string of emoji into single emoji (user-perceived characters). */
function splitEmoji(s: string | undefined): string[] {
  if (!s) return []
  const segs = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? [...new Intl.Segmenter().segment(s)].map((x) => x.segment) : [...s]
  return segs.filter((x) => x.trim())
}

/** Most emoji a character can have; more would crowd the cue. */
const MAX_EMOJI = 5

/**
 * A search field over every emoji by name and keyword. Each pick adds to the
 * character's emoji (picking one they already have removes it). Pasting an
 * emoji also works. `current` holds the emoji as one string, in order.
 * With a `max` of 1 (a project's icon), each pick replaces the last one.
 */
export function EmojiSearch({
  current,
  onPick,
  max = MAX_EMOJI,
  title = 'Emoji',
}: {
  current: string | undefined
  onPick: (emoji: string | undefined) => void
  max?: number
  title?: string
}) {
  const [q, setQ] = useState('')
  const [all, setAll] = useState<Awaited<ReturnType<typeof loadEmoji>> | null>(null)
  const [active, setActive] = useState(0)
  useEffect(() => {
    let live = true
    loadEmoji().then((d) => live && setAll(d))
    return () => {
      live = false
    }
  }, [])
  const results = useMemo(() => (all ? searchEmoji(all, q) : []), [all, q])

  const have = splitEmoji(current)
  const set = (list: string[]) => onPick(list.length ? list.join('') : undefined)
  const single = max === 1
  const full = !single && have.length >= max
  const pick = (em: string) => {
    if (have.includes(em)) set(have.filter((x) => x !== em))
    else if (!full) set(single ? [em] : [...have, em])
    setQ('')
    setActive(0)
  }

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <span className="text-[11px] font-semibold text-[var(--muted)] uppercase">{title}</span>
        {have.length > 1 && (
          <button className="rounded px-1 text-[11px] text-[var(--muted)] hover:bg-[var(--hover)]" title="Remove all emoji" onClick={() => set([])}>
            Clear all
          </button>
        )}
      </div>
      {have.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1">
          {have.map((em) => (
            <button
              key={em}
              className="group/chip flex h-[26px] items-center gap-0.5 rounded-md border border-[var(--border)] px-1.5 text-[15px] hover:bg-[var(--hover)]"
              title={`Remove ${em}`}
              aria-label={`Remove ${em}`}
              onClick={() => set(have.filter((x) => x !== em))}
            >
              {em}
              <span className="text-[10px] text-[var(--faint)] group-hover/chip:text-[var(--muted)]">⨯</span>
            </button>
          ))}
        </div>
      )}
      <div className="relative">
        <Search size={13} className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-[var(--faint)]" />
        <input
          className="ui-input !h-7 !pl-7 !text-[12.5px]"
          placeholder={full ? `${max} is the limit` : have.length && !single ? 'Add another emoji' : 'Search emoji, e.g. detective'}
          aria-label="Search emoji"
          value={q}
          onChange={(e) => {
            const pasted = splitEmoji(e.target.value).filter((x) => firstEmoji(x))
            if (pasted.length && !/[a-z]/i.test(e.target.value)) {
              set(single ? pasted.slice(0, 1) : [...have, ...pasted.filter((x) => !have.includes(x))].slice(0, max))
              setQ('')
            }
            else {
              setQ(e.target.value)
              setActive(0)
            }
          }}
          onKeyDown={(e) => {
            if (!results.length) return
            const cols = 8
            const moves: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }
            if (e.key in moves) {
              e.preventDefault()
              setActive((a) => Math.min(results.length - 1, Math.max(0, a + moves[e.key])))
            } else if (e.key === 'Enter') {
              e.preventDefault()
              pick(results[active].emoji)
            }
          }}
        />
      </div>
      {q.trim() && (
        <div className="thin-scroll mt-2 max-h-[148px] overflow-y-auto">
          {!all ? (
            <div className="py-2 text-center text-[12px] text-[var(--muted)]">Loading…</div>
          ) : results.length ? (
            <div className="grid grid-cols-8 gap-0.5" role="listbox" aria-label="Emoji results">
              {results.map((r, i) => (
                <button
                  key={r.emoji}
                  role="option"
                  aria-selected={i === active}
                  className={`flex h-[26px] items-center justify-center rounded-md text-[15px] hover:bg-[var(--hover)] ${
                    have.includes(r.emoji) ? 'bg-[var(--accent-soft)] ring-2 ring-[var(--accent)]' : i === active ? 'bg-[var(--hover)]' : ''
                  }`}
                  title={have.includes(r.emoji) ? `${r.name} (click to remove)` : r.name}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(r.emoji)}
                >
                  {r.emoji}
                </button>
              ))}
            </div>
          ) : (
            <div className="py-2 text-center text-[12px] text-[var(--muted)]">No emoji match “{q.trim()}”</div>
          )}
        </div>
      )}
      {full && q.trim() && <div className="mt-1 text-[11px] text-[var(--muted)]">{max} emoji is the limit. Remove one to add another.</div>}
      {!full && q.trim() && all && results[active] && <div className="mt-1 truncate text-[11px] text-[var(--muted)]">{results[active].name}</div>}
    </div>
  )
}
