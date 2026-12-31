import type { Editor } from '@tiptap/core'
import { ArrowDown, ArrowUp, CaseSensitive, ChevronRight, Regex, Replace, ReplaceAll, SlidersHorizontal, WholeWord, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { sceneRanges } from '../editor/sceneOps'
import { EMPTY_QUERY, getSearch, gotoMatch, replaceAll, replaceCurrent, scrollToCurrent, setSearch, type SearchQuery } from '../editor/search'
import { ELEMENT_LABELS, ELEMENT_ORDER, type ElementType } from '../lib/types'
import { MOD } from './Modals'

type Scope = 'script' | 'scene' | 'selection'

const SHORT: Record<ElementType, string> = {
  scene: 'Scene headings',
  action: 'Action',
  character: 'Character cues',
  parenthetical: 'Parentheticals',
  dialogue: 'Dialogue',
  transition: 'Transitions',
  shot: 'Shots',
}

// Options stay as they were between openings of the panel.
let saved: { query: SearchQuery; replace: string; preserveCase: boolean; showFilters: boolean } = {
  query: EMPTY_QUERY,
  replace: '',
  preserveCase: false,
  showFilters: true,
}

export function FindReplace({
  editor,
  replaceMode,
  focusKey,
  names,
  document = false,
  onClose,
  onToast,
}: {
  editor: Editor
  /** Show the replace row. */
  replaceMode: boolean
  /** Changes each time the panel is asked to open, to refocus the find box. */
  focusKey: number
  names: string[]
  /** Searching a general document: no element types or speakers. */
  document?: boolean
  onClose: () => void
  onToast: (msg: string) => void
}) {
  const [query, setQuery] = useState<SearchQuery>(document ? { ...saved.query, elements: [], speaker: null, cueNameOnly: false } : saved.query)
  const [replace, setReplace] = useState(saved.replace)
  const [preserveCase, setPreserveCase] = useState(saved.preserveCase)
  const [showReplace, setShowReplace] = useState(replaceMode)
  const [showFilters, setShowFilters] = useState(saved.showFilters)
  const [scope, setScope] = useState<Scope>('script')
  const [selRange, setSelRange] = useState<{ from: number; to: number } | null>(null)
  const findRef = useRef<HTMLInputElement>(null)
  const replaceRef = useRef<HTMLInputElement>(null)
  const [, setTick] = useState(0)
  const view = editor.view

  useEffect(() => {
    saved = { query, replace, preserveCase, showFilters }
  }, [query, replace, preserveCase, showFilters])

  // Re-render when the document or the matches change.
  useEffect(() => {
    const on = () => setTick((t) => t + 1)
    editor.on('transaction', on)
    return () => {
      editor.off('transaction', on)
    }
  }, [editor])

  // Each open: pick up the selected text (one line) or offer the selection as the search range.
  useEffect(() => {
    if (replaceMode) setShowReplace(true)
    const { from, to, $from, $to } = editor.state.selection
    if (from !== to) {
      if ($from.parent === $to.parent && to - from <= 200) {
        const text = editor.state.doc.textBetween(from, to, undefined, '\n')
        if (text.trim()) setQuery((q) => ({ ...q, find: text }))
        setSelRange(null)
        setScope((s) => (s === 'selection' ? 'script' : s))
      } else {
        setSelRange({ from, to })
        setScope('selection')
      }
    }
    requestAnimationFrame(() => {
      findRef.current?.focus()
      findRef.current?.select()
    })
  }, [focusKey, replaceMode, editor])

  // Push the query and range into the editor plugin.
  useEffect(() => {
    let range: { from: number; to: number } | null = null
    if (scope === 'selection') range = selRange
    else if (scope === 'scene') {
      const at = editor.state.selection.from
      const r = sceneRanges(editor.state.doc).find((x) => at >= x.from && at <= x.to)
      range = r ? { from: r.from, to: r.to } : null
    }
    setSearch(view, query, range)
    scrollToCurrent(view)
  }, [query, scope, selRange, view, editor])

  // Clear highlights when the panel closes.
  useEffect(() => () => setSearch(view, null, null), [view])

  const s = getSearch(view)
  const set = (patch: Partial<SearchQuery>) => setQuery((q) => ({ ...q, ...patch }))
  const close = () => {
    onClose()
    // Back to the page, keeping the current match selected.
    requestAnimationFrame(() => editor.view.focus())
  }
  const opts = { replace, preserveCase }
  const doReplaceAll = () => {
    const n = replaceAll(view, opts)
    replaceRef.current?.focus()
    onToast(n ? `Replaced ${n} ${n === 1 ? 'match' : 'matches'}. ${MOD}+Z undoes all of them.` : 'Nothing to replace')
  }
  const toggleElement = (t: ElementType) => {
    const has = query.elements.includes(t)
    set({ elements: has ? query.elements.filter((x) => x !== t) : [...query.elements, t] })
  }
  const filtersOn = query.elements.length > 0 || !!query.speaker || scope !== 'script'

  const count = s.error
    ? 'Invalid pattern'
    : !query.find
      ? ''
      : s.matches.length
        ? `${s.current + 1} of ${s.matches.length}${s.capped ? '+' : ''}`
        : 'No results'

  // Spaces at the ends of a field are easy to miss, and they change what matches, so say so.
  const ends = (v: string) => {
    const lead = /^\s/.test(v)
    const trail = /\s$/.test(v)
    return lead && trail ? 'start and end' : lead ? 'start' : trail ? 'end' : ''
  }
  const findEnds = query.find.trim() ? ends(query.find) : ''
  const replaceEnds = showReplace && replace.trim() ? ends(replace) : ''
  const edgeSpaces = [findEnds && `Find has a space at the ${findEnds}.`, replaceEnds && `Replace has a space at the ${replaceEnds}.`].filter(Boolean).join(' ')

  const optBtn = (on: boolean, label: string, onClick: () => void, icon: React.ReactNode) => (
    <button type="button" className={`ui-icon-btn !h-6 !w-6 ${on ? 'active' : ''}`} title={label} aria-label={label} aria-pressed={on} onClick={onClick}>
      {icon}
    </button>
  )

  return (
    <div
      className="find-panel ui-menu w-[400px] max-w-[calc(100vw-24px)] !p-2 text-[13px]"
      role="search"
      aria-label="Find and replace"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          close()
        }
      }}
    >
      <div className="flex items-start gap-1">
        <button
          type="button"
          className="ui-icon-btn !h-7 !w-5 flex-none"
          title={showReplace ? 'Hide replace' : 'Show replace'}
          aria-label="Toggle replace"
          onClick={() => setShowReplace((v) => !v)}
        >
          <ChevronRight size={14} className={`transition-transform ${showReplace ? 'rotate-90' : ''}`} />
        </button>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-1">
            <div className={`find-input flex min-w-0 flex-1 items-center rounded-[7px] border bg-[var(--panel)] pr-1 ${s.error ? 'border-[#e5484d]' : 'border-[var(--border)]'}`}>
              <input
                ref={findRef}
                className="min-w-0 flex-1 bg-transparent px-2 py-1 outline-none"
                placeholder="Find"
                aria-label="Find"
                value={query.find}
                onChange={(e) => set({ find: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    gotoMatch(view, e.shiftKey ? -1 : 1)
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    e.stopPropagation()
                    close()
                  }
                }}
              />
              {optBtn(query.matchCase, 'Match case', () => set({ matchCase: !query.matchCase }), <CaseSensitive size={15} />)}
              {optBtn(query.wholeWord, 'Whole word', () => set({ wholeWord: !query.wholeWord }), <WholeWord size={15} />)}
              {optBtn(query.regex, 'Regular expression', () => set({ regex: !query.regex }), <Regex size={14} />)}
            </div>
            <span className={`w-[68px] flex-none text-center text-[11.5px] tabular-nums ${s.error || (query.find && !s.matches.length) ? 'text-[#e5484d]' : 'text-[var(--muted)]'}`} title={s.error ?? undefined}>
              {count}
            </span>
            <button type="button" className="ui-icon-btn !h-7 !w-7" title="Previous match (Shift+Enter)" aria-label="Previous match" disabled={!s.matches.length} onClick={() => gotoMatch(view, -1)}>
              <ArrowUp size={14} />
            </button>
            <button type="button" className="ui-icon-btn !h-7 !w-7" title="Next match (Enter)" aria-label="Next match" disabled={!s.matches.length} onClick={() => gotoMatch(view, 1)}>
              <ArrowDown size={14} />
            </button>
            <button
              type="button"
              className={`ui-icon-btn !h-7 !w-7 ${showFilters ? 'active' : ''} relative`}
              title={document ? 'Filters: range' : 'Filters: element types, speaker, range'}
              aria-label="Filters"
              aria-pressed={showFilters}
              onClick={() => setShowFilters((v) => !v)}
            >
              <SlidersHorizontal size={14} />
              {filtersOn && !showFilters && <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />}
            </button>
            <button type="button" className="ui-icon-btn !h-7 !w-7" title="Close (Esc)" aria-label="Close find" onClick={close}>
              <X size={14} />
            </button>
          </div>

          {edgeSpaces && <p className="px-1 text-[11.5px] text-[var(--muted)]">{edgeSpaces}</p>}

          {showReplace && (
            <div className="flex items-center gap-1">
              <div className="flex min-w-0 flex-1 items-center rounded-[7px] border border-[var(--border)] bg-[var(--panel)] pr-1">
                <input
                  ref={replaceRef}
                  className="min-w-0 flex-1 bg-transparent px-2 py-1 outline-none"
                  placeholder={query.regex ? 'Replace ($1 for groups)' : 'Replace'}
                  aria-label="Replace"
                  value={replace}
                  onChange={(e) => setReplace(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      if (e.metaKey || e.ctrlKey) doReplaceAll()
                      else replaceCurrent(view, opts)
                    } else if (e.key === 'Escape') {
                      e.preventDefault()
                      e.stopPropagation()
                      close()
                    }
                  }}
                />
                {optBtn(preserveCase, 'Preserve case (JOHN to MIKE, John to Mike)', () => setPreserveCase((v) => !v), <span className="text-[10.5px] font-semibold">AB</span>)}
              </div>
              <button type="button" className="ui-icon-btn !h-7 !w-7" title="Replace (Enter)" aria-label="Replace" disabled={!s.matches.length} onClick={() => replaceCurrent(view, opts)}>
                <Replace size={14} />
              </button>
              <button
                type="button"
                className="ui-btn !h-7 !px-2 !text-[12px]"
                title={`Replace all (${MOD}+Enter)`}
                disabled={!s.matches.length}
                onClick={doReplaceAll}
              >
                <ReplaceAll size={14} /> All
              </button>
            </div>
          )}

          {showFilters && (
            <div className="space-y-2 border-t border-[var(--border)] pt-2">
              {!document && <div>
                <div className="mb-1 text-[11px] font-semibold text-[var(--muted)] uppercase">Look in</div>
                <div className="flex flex-wrap gap-1">
                  <button type="button" className={`find-chip ${query.elements.length === 0 ? 'on' : ''}`} onClick={() => set({ elements: [] })}>
                    Everything
                  </button>
                  {ELEMENT_ORDER.map((t) => (
                    <button
                      key={t}
                      type="button"
                      className={`find-chip ${query.elements.includes(t) ? 'on' : ''}`}
                      title={`Only ${ELEMENT_LABELS[t].toLowerCase()} lines (click more to combine)`}
                      aria-pressed={query.elements.includes(t)}
                      onClick={() => toggleElement(t)}
                    >
                      {SHORT[t]}
                    </button>
                  ))}
                </div>
                {(query.elements.length === 0 || query.elements.includes('character')) && (
                  <label className="mt-1.5 flex cursor-pointer items-center gap-2 text-[12px] text-[var(--muted)]">
                    <input type="checkbox" checked={query.cueNameOnly} onChange={(e) => set({ cueNameOnly: e.target.checked })} />
                    In cues, match the name only (skip V.O., O.S., CONT'D)
                  </label>
                )}
              </div>}
              <div className="grid grid-cols-2 gap-2">
                {!document && <label className="block">
                  <span className="mb-1 block text-[11px] font-semibold text-[var(--muted)] uppercase">Spoken by</span>
                  <select className="ui-input !py-1" value={query.speaker ?? ''} onChange={(e) => set({ speaker: e.target.value || null })}>
                    <option value="">Anyone</option>
                    {names.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>}
                <label className="block">
                  <span className="mb-1 block text-[11px] font-semibold text-[var(--muted)] uppercase">Range</span>
                  <select className="ui-input !py-1" value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
                    <option value="script">{document ? 'Whole document' : 'Whole script'}</option>
                    {!document && <option value="scene">Current scene</option>}
                    <option value="selection" disabled={!selRange}>
                      Selected text
                    </option>
                  </select>
                </label>
              </div>
              {query.speaker && <p className="text-[11.5px] text-[var(--muted)]">Searching {query.speaker}'s cues, parentheticals and dialogue only.</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
