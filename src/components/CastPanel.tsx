import { Check, ChevronDown, ChevronRight, FolderPlus, GripVertical, ListChecks, MoreHorizontal, Palette, Pencil, X } from 'lucide-react'
import { useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import type { CastEntry } from '../lib/docModel'
import { HIGHLIGHT_COLORS, TEXT_COLORS, uid, type CastColor, type CastGroup, type ScriptSettings } from '../lib/types'
import { Popover, Toggle } from './Popover'
import { RenameField } from './RenameField'
import { CustomColor, EmojiSearch } from './CastPickers'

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

/** A list section: one group, or (group null) the characters in no group. */
interface Section {
  group: CastGroup | null
  items: CastEntry[]
}

/** The shared value of one setting across characters: the value, or 'mixed' when they differ. */
function common<T>(values: (T | undefined)[]): T | undefined | 'mixed' {
  const first = values[0]
  return values.every((v) => v === first) ? first : 'mixed'
}

/**
 * Text color, highlight and emoji pickers. Used for one character, and for many at
 * once (a group, or the selected characters), where a setting the characters do not
 * share shows as "Mixed" and picking a value sets it for all of them.
 */
function StylePanel({
  values,
  onChange,
  onClear,
}: {
  values: CastColor[]
  /** Keys present change; a key set to undefined clears that setting. */
  onChange: (patch: Partial<CastColor>) => void
  /** Shown for many characters: clears every color and emoji. */
  onClear?: () => void
}) {
  const color = common(values.map((v) => v.color))
  const bg = common(values.map((v) => v.bg))
  const emoji = common(values.map((v) => v.emoji))
  const mixed = <span className="ml-1.5 font-normal tracking-normal normal-case text-[var(--faint)]">Mixed</span>
  return (
    <div className="space-y-3">
      <div>
        <div className="mb-1.5 text-[11px] font-semibold text-[var(--muted)] uppercase">Text color{color === 'mixed' && mixed}</div>
        <div className="flex flex-wrap gap-2">
          {TEXT_COLORS.map((t) => (
            <button key={t.value} className={`swatch ${color === t.value ? 'selected' : ''}`} style={{ background: t.value }} title={t.name} onClick={() => onChange({ color: t.value })} />
          ))}
          <button className="swatch flex items-center justify-center text-[10px] text-[var(--muted)]" title="No text color" onClick={() => onChange({ color: undefined })}>
            ⨯
          </button>
        </div>
        <CustomColor label="text color" value={color === 'mixed' ? undefined : color} presets={TEXT_COLORS.map((t) => t.value)} onChange={(v) => onChange({ color: v })} />
      </div>
      <div>
        <div className="mb-1.5 text-[11px] font-semibold text-[var(--muted)] uppercase">Highlight{bg === 'mixed' && mixed}</div>
        <div className="flex flex-wrap gap-2">
          {HIGHLIGHT_COLORS.map((t) => (
            <button key={t.value} className={`swatch !rounded-[5px] ${bg === t.value ? 'selected' : ''}`} style={{ background: t.value }} title={t.name} onClick={() => onChange({ bg: t.value })} />
          ))}
          <button className="swatch !rounded-[5px] flex items-center justify-center text-[10px] text-[var(--muted)]" title="No highlight" onClick={() => onChange({ bg: undefined })}>
            ⨯
          </button>
        </div>
        <CustomColor square label="highlight" value={bg === 'mixed' ? undefined : bg} presets={HIGHLIGHT_COLORS.map((t) => t.value)} onChange={(v) => onChange({ bg: v })} />
      </div>
      <EmojiSearch current={emoji === 'mixed' ? undefined : emoji} onPick={(em) => onChange({ emoji: em })} />
      {emoji === 'mixed' && <div className="-mt-1 text-[11px] text-[var(--muted)]">Their emoji differ. Picking one gives it to all of them.</div>}
      {onClear && (
        <button className="ui-btn !h-7 w-full justify-center !text-[12px] text-[var(--muted)]" onClick={onClear}>
          Clear all colors and emoji
        </button>
      )}
    </div>
  )
}

/** Inline field for naming a new group or renaming one. Enter saves; Escape or clicking away cancels. */
function GroupNameField({ value, onSave, onCancel }: { value: string; onSave: (name: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(value)
  const commit = () => (text.trim() ? onSave(text.trim().replace(/\s+/g, ' ')) : onCancel())
  return (
    <div
      className="flex min-w-0 flex-1 items-center gap-1"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onCancel()
      }}
    >
      <input
        autoFocus
        className="ui-input !h-7 min-w-0 flex-1 !px-1.5 !text-[12.5px] font-semibold"
        value={text}
        placeholder="Group name, e.g. Family"
        aria-label="Group name"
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
      <button className="ui-icon-btn !h-7 !w-7" title="Save (Enter)" disabled={!text.trim()} onClick={commit}>
        <Check size={15} />
      </button>
      <button className="ui-icon-btn !h-7 !w-7" title="Cancel (Esc)" onClick={onCancel}>
        <X size={15} />
      </button>
    </div>
  )
}

/** A checkbox drawn to match the panel; `state` 'some' shows a dash. */
function Box({ state }: { state: 'all' | 'some' | 'none' }) {
  return (
    <span
      className={`flex h-3.5 w-3.5 flex-none items-center justify-center rounded-[4px] border ${
        state === 'none' ? 'border-[var(--faint)] bg-transparent' : 'border-[var(--accent)] bg-[var(--accent)] text-white'
      }`}
      aria-hidden="true"
    >
      {state === 'all' && <Check size={11} strokeWidth={3} />}
      {state === 'some' && <span className="h-[2px] w-2 rounded bg-white" />}
    </span>
  )
}

/** Where a dragged character would land: before a character, or at the end of a section. */
type DropTarget = { before: string } | { end: string | null }

export function CastPanel({
  cast,
  colors,
  settings,
  sort,
  order,
  groups,
  onColor,
  onColors,
  onGroups,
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
  groups: CastGroup[]
  onColor: (name: string, c: CastColor) => void
  /** Change several characters at once. Only the keys in `patch` change. */
  onColors: (names: string[], patch: Partial<CastColor>) => void
  onGroups: (groups: CastGroup[]) => void
  /** Rename a character everywhere in the script. */
  onRename: (oldName: string, newName: string) => void
  onSettings: (s: Partial<ScriptSettings>) => void
  onOrder: (sort: 'auto' | 'custom', order?: string[]) => void
  onJump: (name: string) => void
}) {
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<DropTarget | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  /** Group being renamed, or 'new' while naming a new group. */
  const [naming, setNaming] = useState<string | null>(null)
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const anchor = useRef<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const shown = orderCast(cast, sort, order)
  const present = new Set(cast.map((c) => c.name))

  const groupOf = (name: string) => groups.find((g) => g.members.includes(name)) ?? null
  const sections: Section[] = groups.length
    ? [
        ...groups.map((g) => ({ group: g, items: shown.filter((c) => g.members.includes(c.name)) })),
        { group: null, items: shown.filter((c) => !groupOf(c.name)) },
      ]
    : [{ group: null, items: shown }]
  /** Characters as listed on screen, skipping folded groups. */
  const visible = sections.flatMap((s) => (s.group?.collapsed ? [] : s.items.map((c) => c.name)))
  const sel = [...selected].filter((n) => present.has(n))

  /** Puts `names` in group `gid` (null: no group), keeping names not in the script. */
  const assign = (names: string[], gid: string | null, base = groups) =>
    base.map((g) => {
      const members = g.members.filter((m) => !names.includes(m))
      return { ...g, members: g.id === gid ? [...members, ...names] : members }
    })

  /**
   * Moves a character before `before`, or to the end of section `gid` (null: no group),
   * joining that section's group. Switches to the custom order.
   */
  const place = (name: string, gid: string | null, before: string | null) => {
    const nextGroups = assign([name], gid)
    const memberOf = (n: string) => nextGroups.find((g) => g.members.includes(n))?.id ?? null
    const names = shown.map((c) => c.name).filter((n) => n !== name)
    let at: number
    if (before) at = names.indexOf(before)
    else {
      const last = names.map(memberOf).lastIndexOf(gid)
      at = last === -1 ? names.length : last + 1
    }
    names.splice(at === -1 ? names.length : at, 0, name)
    // Keep names that are not in the script right now, so a cut character keeps its place if it returns.
    const kept = order.filter((x) => !names.includes(x))
    onOrder('custom', [...names, ...kept])
    if ((groupOf(name)?.id ?? null) !== gid) onGroups(nextGroups)
  }

  const drop = () => {
    if (drag && over) {
      if ('before' in over) {
        if (over.before !== drag) place(drag, groupOf(over.before)?.id ?? null, over.before)
      } else place(drag, over.end, null)
    }
    setDrag(null)
    setOver(null)
  }

  /** Arrow-key reordering. Moving past the first or last character of a section moves into the next section. */
  const nudge = (name: string, dir: -1 | 1) => {
    const si = sections.findIndex((s) => s.items.some((c) => c.name === name))
    const items = sections[si].items.map((c) => c.name)
    const i = items.indexOf(name)
    const gid = sections[si].group?.id ?? null
    if (dir === -1) {
      if (i > 0) place(name, gid, items[i - 1])
      else if (si > 0) place(name, sections[si - 1].group?.id ?? null, null)
      else return
    } else {
      if (i < items.length - 1) place(name, gid, items[i + 2] ?? null)
      else if (si < sections.length - 1) place(name, sections[si + 1].group?.id ?? null, sections[si + 1].items[0]?.name ?? null)
      else return
    }
    // Keep keyboard focus on the moved character's handle.
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-cast-grip="${CSS.escape(name)}"]`)?.focus())
  }

  /** Toggles a character; Shift-click selects everyone on screen between it and the last one clicked. */
  const toggle = (name: string, e: ReactMouseEvent) => {
    const next = new Set(selected)
    if (e.shiftKey && anchor.current && visible.includes(anchor.current)) {
      const [a, b] = [visible.indexOf(anchor.current), visible.indexOf(name)].sort((x, y) => x - y)
      visible.slice(a, b + 1).forEach((n) => next.add(n))
    } else if (next.has(name)) next.delete(name)
    else next.add(name)
    anchor.current = name
    setSelected(next)
  }

  const selectSection = (s: Section) => {
    const names = s.items.map((c) => c.name)
    const all = names.length > 0 && names.every((n) => selected.has(n))
    const next = new Set(selected)
    names.forEach((n) => (all ? next.delete(n) : next.add(n)))
    setSelected(next)
  }

  const stopSelecting = () => {
    setSelecting(false)
    setSelected(new Set())
  }

  const newGroup = (name: string) => {
    const g: CastGroup = { id: uid(), name, members: [] }
    // A new group made while characters are selected starts with them in it.
    onGroups(selecting && sel.length ? assign(sel, g.id, [...groups, g]) : [...groups, g])
    setNaming(null)
  }

  const updateGroup = (id: string, patch: Partial<CastGroup>) => onGroups(groups.map((g) => (g.id === id ? { ...g, ...patch } : g)))

  const moveGroup = (id: string, dir: -1 | 1) => {
    const i = groups.findIndex((g) => g.id === id)
    const j = i + dir
    if (j < 0 || j >= groups.length) return
    const next = [...groups]
    ;[next[i], next[j]] = [next[j], next[i]]
    onGroups(next)
  }

  const groupMenu = (s: Section, g: CastGroup, close: () => void) => {
    const gi = groups.indexOf(g)
    const item = (label: string, run: () => void, disabled = false) => (
      <button
        className={`ui-menu-item ${disabled ? 'pointer-events-none opacity-40' : ''}`}
        onClick={() => {
          run()
          close()
        }}
      >
        {label}
      </button>
    )
    return (
      <div className="w-[190px]">
        {item('Rename group', () => setNaming(g.id))}
        {item('Select its characters', () => {
          setSelecting(true)
          setSelected(new Set(s.items.map((c) => c.name)))
        }, !s.items.length)}
        {item('Move group up', () => moveGroup(g.id, -1), gi === 0)}
        {item('Move group down', () => moveGroup(g.id, 1), gi === groups.length - 1)}
        <div className="my-1 border-t border-[var(--border)]" />
        {item('Delete group', () => onGroups(groups.filter((x) => x.id !== g.id)))}
        <div className="px-2.5 pb-1 text-[11px] leading-snug text-[var(--muted)]">Deleting a group keeps its characters and their colors.</div>
      </div>
    )
  }

  const row = (c: CastEntry) => {
    const col = colors[c.name] ?? {}
    const isSel = selected.has(c.name)
    const ov = over && 'before' in over && over.before === c.name && drag !== null && drag !== c.name
    return (
      <div
        key={c.name}
        className={`group relative flex items-center gap-2 rounded-lg py-1.5 pr-2 pl-0.5 ${selecting && isSel ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--hover)]'} ${drag === c.name ? 'opacity-40' : ''}`}
        draggable={cast.length > 1 && renaming !== c.name}
        onDragStart={(e) => {
          setDrag(c.name)
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/plain', c.name)
        }}
        onDragEnd={() => {
          setDrag(null)
          setOver(null)
        }}
        onDragOver={(e) => {
          e.preventDefault()
          e.stopPropagation()
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
          if (e.clientY < r.top + r.height / 2) setOver({ before: c.name })
          else {
            // The lower half of a row means "before the next character in this section".
            const s = sections.find((x) => x.items.includes(c))!
            const next = s.items[s.items.indexOf(c) + 1]
            setOver(next ? { before: next.name } : { end: s.group?.id ?? null })
          }
        }}
        onDrop={(e) => {
          e.preventDefault()
          e.stopPropagation()
          drop()
        }}
      >
        {ov && <div className="absolute -top-px right-2 left-2 h-0.5 rounded bg-[var(--accent)]" />}
        {selecting ? (
          <button
            className="flex h-3.5 w-3.5 flex-none items-center justify-center"
            role="checkbox"
            aria-checked={isSel}
            aria-label={`Select ${c.name}`}
            onClick={(e) => toggle(c.name, e)}
          >
            <Box state={isSel ? 'all' : 'none'} />
          </button>
        ) : cast.length > 1 ? (
          <button
            data-cast-grip={c.name}
            className="flex-none cursor-grab rounded text-[var(--faint)] opacity-0 group-hover:opacity-100 focus:opacity-100"
            title="Drag to reorder or into a group, or use the arrow keys"
            aria-label={`Reorder ${c.name}. Use the up and down arrow keys to move.`}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault()
                nudge(c.name, e.key === 'ArrowUp' ? -1 : 1)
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
              <span className="flex h-3.5 min-w-3.5 flex-none items-center justify-center text-[13px] leading-none whitespace-nowrap" aria-hidden="true">
                {col.emoji}
              </span>
            ) : (
              <span className="swatch !h-3.5 !w-3.5 !cursor-default" style={{ background: col.color ?? 'transparent', borderColor: col.color ? 'transparent' : 'var(--border)' }} />
            )}
            <button
              className="min-w-0 flex-1 truncate text-left text-[13px]"
              onClick={(e) => {
                if (selecting) toggle(c.name, e)
                else if (e.metaKey || e.ctrlKey || e.shiftKey) {
                  // Cmd/Ctrl-click (or Shift-click) starts selecting for bulk changes.
                  setSelecting(true)
                  toggle(c.name, e)
                } else onJump(c.name)
              }}
              onDoubleClick={() => !selecting && setRenaming(c.name)}
              title={selecting ? 'Click to select. Shift-click selects a range.' : 'Jump to first appearance. Double-click to rename. Cmd/Ctrl-click to select several.'}
            >
              <span className="rounded px-0.5 font-medium" style={{ color: col.color, background: col.bg, ...(col.bg ? { color: col.color ?? '#1a1a1a' } : {}) }}>
                {c.name}
              </span>
              <span className="ml-1.5 text-[11px] text-[var(--faint)]">{c.cues}</span>
            </button>
            {!selecting && (
              <button
                className="ui-icon-btn !h-7 !w-7 opacity-0 group-hover:opacity-60 hover:!opacity-100 focus:opacity-100"
                title={`Rename ${c.name} everywhere`}
                aria-label={`Rename ${c.name}`}
                onClick={() => setRenaming(c.name)}
              >
                <Pencil size={14} />
              </button>
            )}
          </>
        )}
        {renaming !== c.name && !selecting && (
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
            {() => <StylePanel values={[col]} onChange={(patch) => onColor(c.name, { ...col, ...patch })} />}
          </Popover>
        )}
      </div>
    )
  }

  const header = (s: Section) => {
    const g = s.group
    const gid = g?.id ?? null
    const names = s.items.map((c) => c.name)
    const n = names.filter((x) => selected.has(x)).length
    const state = !names.length || n === 0 ? 'none' : n === names.length ? 'all' : 'some'
    const dropHere = drag !== null && over && 'end' in over && over.end === gid
    return (
      <div
        className={`group/h mt-1 flex items-center gap-1.5 rounded-lg py-1 pr-1 pl-0.5 ${dropHere ? 'bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          e.stopPropagation()
          setOver({ end: gid })
        }}
        onDrop={(e) => {
          e.preventDefault()
          e.stopPropagation()
          drop()
        }}
      >
        {selecting && names.length > 0 ? (
          <button className="flex h-3.5 w-3.5 flex-none items-center justify-center" role="checkbox" aria-checked={state === 'all' ? true : state === 'some' ? 'mixed' : false} aria-label={`Select everyone in ${g?.name ?? 'No group'}`} onClick={() => selectSection(s)}>
            <Box state={state} />
          </button>
        ) : g ? (
          <button
            className="flex h-3.5 w-3.5 flex-none items-center justify-center text-[var(--muted)]"
            aria-label={g.collapsed ? `Show ${g.name}` : `Hide ${g.name}`}
            aria-expanded={!g.collapsed}
            onClick={() => updateGroup(g.id, { collapsed: !g.collapsed })}
          >
            {g.collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
          </button>
        ) : (
          <span className="w-3.5 flex-none" />
        )}
        {g && naming === g.id ? (
          <GroupNameField
            value={g.name}
            onCancel={() => setNaming(null)}
            onSave={(name) => {
              updateGroup(g.id, { name })
              setNaming(null)
            }}
          />
        ) : (
          <>
            <button
              className="min-w-0 flex-1 truncate text-left text-[11.5px] font-semibold tracking-wider text-[var(--muted)] uppercase"
              title={g ? 'Click to fold. Double-click to rename.' : undefined}
              onClick={() => g && updateGroup(g.id, { collapsed: !g.collapsed })}
              onDoubleClick={() => g && setNaming(g.id)}
            >
              {g?.name ?? 'No group'}
              <span className="ml-1.5 font-normal tracking-normal text-[var(--faint)]">{names.length}</span>
            </button>
            {names.length > 0 && (
              <Popover
                align="right"
                className="w-[244px] p-3"
                title={`Color and emoji for everyone in ${g?.name ?? 'No group'}`}
                trigger={() => (
                  <span className="ui-icon-btn !h-6 !w-6 opacity-50 group-hover/h:opacity-100">
                    <Palette size={14} />
                  </span>
                )}
              >
                {() => (
                  <div>
                    <div className="mb-2.5 text-[12px] text-[var(--muted)]">
                      Applies to all {names.length} in {g?.name ?? 'No group'}.
                    </div>
                    <StylePanel values={names.map((x) => colors[x] ?? {})} onChange={(patch) => onColors(names, patch)} onClear={() => onColors(names, { color: undefined, bg: undefined, emoji: undefined })} />
                  </div>
                )}
              </Popover>
            )}
            {g && (
              <Popover
                align="right"
                className="p-1"
                title={`More for ${g.name}`}
                trigger={() => (
                  <span className="ui-icon-btn !h-6 !w-6 opacity-50 group-hover/h:opacity-100">
                    <MoreHorizontal size={14} />
                  </span>
                )}
              >
                {(close) => groupMenu(s, g, close)}
              </Popover>
            )}
          </>
        )}
      </div>
    )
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
      {cast.length > 0 && (
        <div className="flex items-center gap-1 border-b border-[var(--border)] px-3 py-1.5">
          <button
            className={`ui-btn !h-7 !px-2 !text-[12px] ${selecting ? 'active' : 'text-[var(--muted)]'}`}
            aria-pressed={selecting}
            title="Select several characters to change their colors, emoji or group together"
            onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
          >
            <ListChecks size={14} />
            Select
          </button>
          <button
            className="ui-btn !h-7 !px-2 !text-[12px] text-[var(--muted)]"
            title={selecting && sel.length ? `New group with the ${sel.length} selected` : 'New group'}
            onClick={() => setNaming('new')}
          >
            <FolderPlus size={14} />
            New group
          </button>
        </div>
      )}
      <div ref={listRef} className="thin-scroll flex-1 overflow-y-auto px-2 py-2" onDragOver={(e) => e.preventDefault()} onDrop={drop}>
        {cast.length === 0 && (
          <p className="px-2 py-3 text-[12.5px] leading-relaxed text-[var(--muted)]">
            Characters appear here as soon as you write a character cue. Press <span className="kbd">Tab</span> on an empty action line to start one.
          </p>
        )}
        {naming === 'new' && (
          <div className="mb-1 flex items-center gap-1.5 py-1 pl-0.5">
            <FolderPlus size={14} className="flex-none text-[var(--muted)]" />
            <GroupNameField value="" onCancel={() => setNaming(null)} onSave={newGroup} />
          </div>
        )}
        {cast.length > 0 &&
          sections.map((s) => {
            if (!s.group && groups.length && !s.items.length && drag === null) return null
            return (
              <div key={s.group?.id ?? 'none'}>
                {groups.length > 0 && header(s)}
                {!s.group?.collapsed && s.items.map(row)}
                {!s.group?.collapsed && s.group && !s.items.length && (
                  <div
                    className="mx-1 mb-1 rounded-lg border border-dashed border-[var(--border)] px-3 py-2 text-[11.5px] leading-snug text-[var(--faint)]"
                    onDragOver={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      setOver({ end: s.group!.id })
                    }}
                    onDrop={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      drop()
                    }}
                  >
                    Drag characters here, or select some and choose Group.
                  </div>
                )}
                {drag !== null && over && 'end' in over && over.end === (s.group?.id ?? null) && s.items.length > 0 && !s.group?.collapsed && (
                  <div className="mx-2 h-0.5 rounded bg-[var(--accent)]" />
                )}
              </div>
            )
          })}
      </div>
      {selecting && (
        <div className="flex flex-none flex-wrap items-center gap-1 border-t border-[var(--border)] bg-[var(--panel)] px-3 py-2">
          <span className="mr-auto text-[12px] font-medium">{sel.length ? `${sel.length} selected` : 'None selected'}</span>
          <button
            className="ui-btn !h-7 !px-2 !text-[12px] text-[var(--muted)]"
            onClick={() => setSelected(sel.length === visible.length && visible.length ? new Set() : new Set(visible))}
          >
            {sel.length === visible.length && visible.length ? 'None' : 'All'}
          </button>
          <div className={sel.length ? '' : 'pointer-events-none opacity-40'}>
            <Popover
              up
              align="right"
              className="w-[244px] p-3"
              title="Color and emoji for the selected characters"
              trigger={() => (
                <span className="ui-btn !h-7 !px-2 !text-[12px]">
                  <Palette size={14} />
                  Style
                </span>
              )}
            >
              {() => (
                <div>
                  <div className="mb-2.5 text-[12px] text-[var(--muted)]">Applies to the {sel.length} selected.</div>
                  <StylePanel values={sel.map((x) => colors[x] ?? {})} onChange={(patch) => onColors(sel, patch)} onClear={() => onColors(sel, { color: undefined, bg: undefined, emoji: undefined })} />
                </div>
              )}
            </Popover>
          </div>
          <div className={sel.length ? '' : 'pointer-events-none opacity-40'}>
            <Popover
              up
              align="right"
              className="w-[200px] p-1"
              title="Put the selected characters in a group"
              trigger={() => (
                <span className="ui-btn !h-7 !px-2 !text-[12px]">
                  <FolderPlus size={14} />
                  Group
                </span>
              )}
            >
              {(close) => (
                <div>
                  {groups.map((g) => {
                    const all = sel.length > 0 && sel.every((x) => g.members.includes(x))
                    return (
                      <button
                        key={g.id}
                        className={`ui-menu-item ${all ? 'selected' : ''}`}
                        onClick={() => {
                          onGroups(assign(sel, g.id))
                          close()
                        }}
                      >
                        <span className="truncate">{g.name}</span>
                        {all && <Check size={13} className="flex-none text-[var(--accent)]" />}
                      </button>
                    )
                  })}
                  {groups.length > 0 && (
                    <button
                      className="ui-menu-item text-[var(--muted)]"
                      onClick={() => {
                        onGroups(assign(sel, null))
                        close()
                      }}
                    >
                      No group
                    </button>
                  )}
                  {groups.length > 0 && <div className="my-1 border-t border-[var(--border)]" />}
                  <button
                    className="ui-menu-item"
                    onClick={() => {
                      setNaming('new')
                      close()
                    }}
                  >
                    New group with these…
                  </button>
                </div>
              )}
            </Popover>
          </div>
          <button className="ui-btn !h-7 !px-2 !text-[12px] text-[var(--muted)]" onClick={stopSelecting}>
            Done
          </button>
        </div>
      )}
    </div>
  )
}
