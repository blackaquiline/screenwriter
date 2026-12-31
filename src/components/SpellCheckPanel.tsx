import type { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { BookPlus, Check, ChevronRight, Loader2, SpellCheck, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { matchCase } from '../spell/core'
import { spell, type SpellLang } from '../spell/engine'
import { refreshSpelling, setCurrentIssue } from '../spell/plugin'
import { collectIssues, type Issue } from '../spell/scan'

/**
 * Tools > Spelling and grammar: steps through every issue in the script from the cursor,
 * wrapping around once, like a word processor's spelling check. Also holds the settings
 * and the person's dictionary.
 */
export function SpellCheckPanel({ editor, cast, noun = 'script', onIgnore, onClose, onToast }: { editor: Editor; cast: string[]; noun?: string; onIgnore: (key: string) => void; onClose: () => void; onToast: (msg: string) => void }) {
  const view = editor.view
  const [issue, setIssue] = useState<Issue | null>(null)
  const [state, setState] = useState<'checking' | 'ready' | 'done' | 'failed'>('checking')
  const [sugs, setSugs] = useState<string[] | null>(null)
  const [choice, setChoice] = useState('')
  const [fixed, setFixed] = useState(0)
  const [showOptions, setShowOptions] = useState(false)
  const [settings, setSettings] = useState(spell.settings)
  const [words, setWords] = useState(() => spell.words())
  const walk = useRef({ pos: view.state.selection.from, start: view.state.selection.from, wrapped: false })
  const panelRef = useRef<HTMLDivElement>(null)
  const castRef = useRef(cast)
  castRef.current = cast

  const scan = useCallback(async () => {
    collectIssues(view.state.doc, { spelling: true, grammar: true, cast: castRef.current }) // asks about every word
    await spell.whenIdle()
    return collectIssues(view.state.doc, { spelling: true, grammar: true, cast: castRef.current })
  }, [view])

  /** Move to the next issue at or after the walk position. */
  const next = useCallback(async () => {
    setState('checking')
    spell.start()
    const issues = await scan()
    if (spell.failed) {
      setState('failed')
      return
    }
    const w = walk.current
    let found = issues.find((i) => i.from >= w.pos && (!w.wrapped || i.from < w.start))
    if (!found && !w.wrapped) {
      w.wrapped = true
      w.pos = 0
      found = issues.find((i) => i.from < w.start)
    }
    setIssue(found ?? null)
    setSugs(null)
    setChoice('')
    if (!found) {
      setState('done')
      setCurrentIssue(view, null)
      return
    }
    setState('ready')
    // Put the cursor before it (no selection, so the formatting toolbar stays hidden) and highlight it.
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, found.from)).setMeta('addToHistory', false))
    setCurrentIssue(view, { from: found.from, to: found.to })
    requestAnimationFrame(() => view.dom.querySelector('.spell-current')?.scrollIntoView({ block: 'center', behavior: 'smooth' }))
    if (found.kind === 'spelling') {
      const list = await spell.suggest(found.word)
      setSugs(list)
      setChoice(list[0] ?? '')
    } else {
      setSugs(found.fixes?.map((f) => f.label) ?? [])
      setChoice(found.fixes?.[0]?.label ?? '')
    }
  }, [scan, view])

  useEffect(() => {
    void next()
    return () => {
      if (!view.isDestroyed) setCurrentIssue(view, null)
    }
  }, [next, view])

  /** Keep the start of the check in place when text before it changes length. */
  const shift = (at: number, delta: number) => {
    const w = walk.current
    if (at < w.start) w.start += delta
  }

  const skip = () => {
    if (!issue) return
    walk.current.pos = issue.to
    void next()
  }

  const change = (text: string) => {
    if (!issue) return
    let from = issue.from
    let to = issue.to
    if (issue.kind === 'grammar') {
      const f = issue.fixes?.find((x) => x.label === text) ?? issue.fixes?.[0]
      if (!f) return skip()
      from = f.from
      to = f.to
      text = f.text
    }
    view.dispatch(view.state.tr.insertText(text, from, to))
    shift(from, text.length - (to - from))
    walk.current.pos = from + text.length
    setFixed((n) => n + 1)
    void next()
  }

  const changeAll = async (text: string) => {
    if (!issue || issue.kind !== 'spelling') return
    const key = issue.word.toLowerCase()
    const all = (await scan()).filter((i) => i.kind === 'spelling' && i.word.toLowerCase() === key)
    const tr = view.state.tr
    for (const i of [...all].reverse()) {
      const rep = matchCase(i.word, text)
      tr.insertText(rep, i.from, i.to)
      shift(i.from, rep.length - (i.to - i.from))
      if (i.from < walk.current.pos) walk.current.pos += rep.length - (i.to - i.from)
    }
    view.dispatch(tr)
    setFixed((n) => n + all.length)
    onToast(`Changed ${all.length} ${all.length === 1 ? 'place' : 'places'}.`)
    void next()
  }

  const ignoreAll = () => {
    if (!issue) return
    onIgnore(issue.ignoreKey)
    walk.current.pos = issue.to
    void next()
  }

  const addWord = () => {
    if (!issue) return
    spell.addWord(issue.word)
    setWords(spell.words())
    walk.current.pos = issue.to
    void next()
  }

  const updateSettings = (patch: { spelling?: boolean; grammar?: boolean; lang?: SpellLang }) => {
    spell.setSettings(patch)
    setSettings(spell.settings)
    refreshSpelling(view)
  }

  const close = () => {
    setCurrentIssue(view, null)
    onClose()
    view.focus()
  }

  const restart = () => {
    walk.current = { pos: 0, start: 0, wrapped: true }
    setFixed(0)
    void next()
  }

  // Put the focus in the panel so Enter changes and Escape closes.
  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true })
  }, [])

  const context = (() => {
    if (!issue) return null
    const $from = view.state.doc.resolve(issue.from)
    const para = $from.parent
    const start = $from.start()
    const text = para.textBetween(0, para.content.size, undefined, ' ')
    const a = issue.from - start
    const b = issue.to - start
    const left = text.slice(Math.max(0, a - 60), a)
    const right = text.slice(b, b + 60)
    return (
      <>
        {a > 60 && '…'}
        {left}
        <mark className={`rounded-[2px] bg-transparent font-semibold ${issue.kind === 'spelling' ? 'spell-error' : 'grammar-error'}`}>{text.slice(a, b) || ' '}</mark>
        {right}
        {b + 60 < text.length && '…'}
      </>
    )
  })()

  const btn = 'ui-btn !h-7 justify-center !px-2 text-[12.5px] disabled:opacity-40'

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      className="spell-panel ui-menu w-[360px] max-w-[calc(100vw-24px)] !p-3 text-[13px] outline-none"
      role="dialog"
      aria-label="Spelling and grammar"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          close()
        } else if (e.key === 'Enter' && state === 'ready' && (e.target as HTMLElement).tagName !== 'BUTTON') {
          e.preventDefault()
          if (choice) change(choice)
        }
      }}
    >
      <div className="mb-2 flex items-center gap-2">
        <SpellCheck size={15} className="text-[var(--muted)]" />
        <span className="flex-1 font-semibold">Spelling and grammar</span>
        <button type="button" className="ui-icon-btn !h-7 !w-7" title="Close (Esc)" aria-label="Close" onClick={close}>
          <X size={14} />
        </button>
      </div>

      {state === 'checking' && !issue && (
        <div className="flex items-center gap-2 py-3 text-[var(--muted)]">
          <Loader2 size={14} className="animate-spin" /> Checking the {noun}...
        </div>
      )}
      {state === 'failed' && <div className="py-3 text-[var(--muted)]">The dictionary couldn't load. Check your connection and try again.</div>}
      {state === 'done' && (
        <div className="py-2">
          <div className="flex items-center gap-2 font-medium">
            <Check size={15} className="text-[#2f9e64]" /> {fixed ? `Done. ${fixed} ${fixed === 1 ? 'fix' : 'fixes'} made.` : 'No spelling or grammar issues found.'}
          </div>
          <div className="mt-3 flex gap-2">
            <button type="button" className={btn} onClick={restart}>
              Check again
            </button>
            <button type="button" className={`${btn} !bg-[var(--accent)] !text-white`} onClick={close}>
              Close
            </button>
          </div>
        </div>
      )}

      {issue && state !== 'done' && state !== 'failed' && (
        <div className={state === 'checking' ? 'pointer-events-none opacity-60' : ''}>
          <div className="mb-1 text-[11px] font-semibold tracking-wide uppercase" style={{ color: issue.kind === 'spelling' ? '#e5484d' : '#3e63dd' }}>
            {issue.kind === 'spelling' ? 'Not in dictionary' : 'Grammar'}
          </div>
          {issue.kind === 'grammar' && <div className="mb-1.5 text-[12.5px] text-[var(--muted)]">{issue.message}</div>}
          <div className="mb-2 rounded-[7px] border border-[var(--border)] bg-[var(--panel)] px-2.5 py-2 font-mono text-[12.5px] leading-5 break-words">{context}</div>

          <div className="mb-1 text-[11px] font-semibold tracking-wide text-[var(--faint)] uppercase">{issue.kind === 'spelling' ? 'Suggestions' : 'Fix'}</div>
          <div className="thin-scroll mb-2 max-h-[150px] overflow-y-auto rounded-[7px] border border-[var(--border)] bg-[var(--panel)]" role="listbox" aria-label="Suggestions">
            {sugs === null && <div className="px-2.5 py-1.5 text-[var(--muted)]">Finding suggestions...</div>}
            {sugs?.length === 0 && <div className="px-2.5 py-1.5 text-[var(--muted)]">No suggestions.</div>}
            {sugs?.map((s) => (
              <button
                key={s}
                type="button"
                role="option"
                aria-selected={choice === s}
                className={`block w-full px-2.5 py-1 text-left hover:bg-[var(--hover)] ${choice === s ? '!bg-[var(--accent-soft)] font-medium' : ''}`}
                onClick={() => setChoice(s)}
                onDoubleClick={() => change(s)}
              >
                {s}
              </button>
            ))}
          </div>
          {issue.kind === 'spelling' && (
            <input
              className="mb-2 w-full rounded-[7px] border border-[var(--border)] bg-[var(--panel)] px-2 py-1 outline-none focus:border-[var(--accent)]"
              placeholder="Or type the correction"
              aria-label="Change to"
              value={choice}
              onChange={(e) => setChoice(e.target.value)}
            />
          )}

          <div className="grid grid-cols-2 gap-1.5">
            <button type="button" className={`${btn} !bg-[var(--accent)] !text-white`} disabled={!choice} onClick={() => change(choice)} title="Change this one (Enter)">
              Change
            </button>
            {issue.kind === 'spelling' && (
              <button type="button" className={btn} disabled={!choice} onClick={() => void changeAll(choice)} title={`Change every “${issue.word}” in the ${noun}`}>
                Change all
              </button>
            )}
            <button type="button" className={btn} onClick={skip} title="Leave this one and go to the next">
              Skip
            </button>
            <button type="button" className={btn} onClick={ignoreAll} title={issue.kind === 'spelling' ? `Stop flagging “${issue.word}” in this ${noun}` : `Stop flagging this in this ${noun}`}>
              Ignore all
            </button>
            {issue.kind === 'spelling' && (
              <button type="button" className={`${btn} col-span-2`} onClick={addWord} title="Never flag this word again, in anything you write">
                <BookPlus size={13} /> Add to dictionary
              </button>
            )}
          </div>
        </div>
      )}

      <div className="mt-3 border-t border-[var(--border)] pt-2">
        <button type="button" className="flex w-full items-center gap-1 text-[12px] text-[var(--muted)]" onClick={() => setShowOptions((v) => !v)} aria-expanded={showOptions}>
          <ChevronRight size={13} className={`transition-transform ${showOptions ? 'rotate-90' : ''}`} /> Options and your dictionary
        </button>
        {showOptions && (
          <div className="mt-2 space-y-2 text-[12.5px]">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={settings.spelling} onChange={(e) => updateSettings({ spelling: e.target.checked })} />
              Underline spelling mistakes as I type <span className="ml-auto h-0 w-6 border-b-2 border-dotted border-[#e5484d]" />
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={settings.grammar} onChange={(e) => updateSettings({ grammar: e.target.checked })} />
              Underline grammar issues as I type <span className="ml-auto h-0 w-6 border-b-2 border-dotted border-[#3e63dd]" />
            </label>
            <label className="flex items-center gap-2">
              Dictionary
              <select className="ml-auto rounded-[6px] border border-[var(--border)] bg-[var(--panel)] px-1.5 py-0.5" value={settings.lang} onChange={(e) => updateSettings({ lang: e.target.value as SpellLang })}>
                <option value="en-US">English (US)</option>
                <option value="en-GB">English (UK)</option>
              </select>
            </label>
            <div>
              <div className="mb-1 text-[var(--muted)]">
                Your dictionary ({words.length} {words.length === 1 ? 'word' : 'words'}){' '}
              </div>
              {words.length ? (
                <div className="thin-scroll flex max-h-[110px] flex-wrap gap-1 overflow-y-auto">
                  {words.map((w) => (
                    <span key={w} className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--panel)] py-0.5 pr-1 pl-2 text-[12px]">
                      {w}
                      <button
                        type="button"
                        className="rounded-full text-[var(--muted)] hover:text-[var(--text)]"
                        title={`Remove “${w}”`}
                        aria-label={`Remove ${w}`}
                        onClick={() => {
                          spell.removeWord(w)
                          setWords(spell.words())
                        }}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <div className="text-[12px] text-[var(--faint)]">Words you add with “Add to dictionary” show up here and work in everything you write.</div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
