import type { Editor } from '@tiptap/react'
import { ArrowLeft, ExternalLink, Search } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { WORD_RE, matchCase, wordAt, wordHippoUrl } from '../editor/words'
import { isMac } from './Modals'

const ALT_CLICK = isMac ? 'Option-click' : 'Alt-click'

/* ---------- Lookups (via the Worker, see worker/wordhippo.ts) ---------- */

interface Sense {
  pos: string
  meaning: string
  words: string[]
  more: string[]
  example: string
}

interface Result {
  word: string
  senses: Sense[]
  /** WordHippo couldn't be reached, so these are basic synonyms from /api/thesaurus instead. */
  fallback?: boolean
}

const cache = new Map<string, Result>()

async function lookup(word: string): Promise<Result> {
  const key = word.toLowerCase()
  const hit = cache.get(key)
  if (hit) return hit
  let out: Result
  try {
    const res = await fetch(`/api/wordhippo?word=${encodeURIComponent(key)}`)
    if (!res.ok) throw new Error(String(res.status))
    const body = (await res.json()) as Partial<Result>
    out = { word: key, senses: body.senses ?? [] }
  } catch {
    // WordHippo refused or changed its pages: fall back to the right-click thesaurus's synonyms.
    const res = await fetch(`/api/thesaurus?word=${encodeURIComponent(key)}`)
    if (!res.ok) throw new Error(String(res.status))
    const body = (await res.json()) as { synonyms?: string[]; related?: string[] }
    const senses: Sense[] = []
    if (body.synonyms?.length) senses.push({ pos: 'Synonyms', meaning: '', words: body.synonyms, more: [], example: '' })
    if (body.related?.length) senses.push({ pos: 'Related', meaning: '', words: body.related, more: [], example: '' })
    return { word: key, senses, fallback: true } // not cached, so the next lookup tries WordHippo again
  }
  cache.set(key, out)
  return out
}

type State = { status: 'idle' } | { status: 'loading'; word: string } | { status: 'error'; word: string } | { status: 'ready'; data: Result }

/** Where a clicked word sits in the script, so a synonym can replace it. */
interface Target {
  word: string
  from: number
  to: number
}

/**
 * Thesaurus tab in the right panel. While it's open, clicking a word in the script shows every
 * WordHippo synonym for it, grouped by meaning. Clicking a synonym puts it in the script in place
 * of that word; Alt-click (Option-click on a Mac) looks the synonym up instead.
 */
export function ThesaurusPanel({ editor, noun = 'script' }: { editor: Editor | null; noun?: string }) {
  const [state, setState] = useState<State>({ status: 'idle' })
  const [target, setTarget] = useState<Target | null>(null)
  const [history, setHistory] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [pos, setPos] = useState<string>('all')
  const [open, setOpen] = useState<Set<number>>(new Set())
  const reqId = useRef(0)
  const scroller = useRef<HTMLDivElement>(null)
  /** The word on screen, for the Back history. */
  const currentRef = useRef('')

  const show = useCallback((word: string, opts: { push?: boolean } = {}) => {
    const w = word.trim()
    if (!w) return
    const id = ++reqId.current
    const prev = currentRef.current
    if (opts.push && prev && prev.toLowerCase() !== w.toLowerCase()) setHistory((h) => [...h.slice(-29), prev])
    currentRef.current = w
    setState({ status: 'loading', word: w })
    setQuery(w)
    setPos('all')
    setOpen(new Set())
    scroller.current?.scrollTo({ top: 0 })
    lookup(w).then(
      (data) => id === reqId.current && setState({ status: 'ready', data }),
      () => id === reqId.current && setState({ status: 'error', word: w }),
    )
  }, [])

  /* Clicking a word in the script looks it up while this tab is open. */
  useEffect(() => {
    if (!editor) return
    const pick = (e?: MouseEvent): Target | null => {
      const { selection } = editor.state
      if (!selection.empty) {
        const s = editor.state.doc.textBetween(selection.from, selection.to).trim()
        return WORD_RE.test(s) && s.length <= 40 ? { word: s, from: selection.from, to: selection.to } : null
      }
      const hit = e ? editor.view.posAtCoords({ left: e.clientX, top: e.clientY }) : null
      return wordAt(editor, hit?.pos ?? selection.head)
    }
    // Look up the word at the cursor when the tab opens.
    const timer = setTimeout(() => {
      const first = pick()
      if (!first) return
      setTarget(first)
      show(first.word)
    }, 0)
    const onUp = (e: MouseEvent) => {
      if (e.button !== 0 || e.shiftKey) return
      // Wait a tick so a double-click's word selection has landed.
      setTimeout(() => {
        const t = pick(e)
        if (!t) return
        setTarget(t)
        show(t.word, { push: true })
      }, 0)
    }
    const dom = editor.view.dom
    dom.addEventListener('mouseup', onUp)
    return () => {
      clearTimeout(timer)
      dom.removeEventListener('mouseup', onUp)
    }
  }, [editor, show])

  /* Put a synonym in the script in place of the clicked word. */
  const replaceWith = (synonym: string) => {
    if (!editor || !target) return
    const doc = editor.state.doc
    // The script may have changed since the click: only replace if the word is still there.
    if (target.to > doc.content.size || doc.textBetween(target.from, target.to) !== target.word) {
      setTarget(null)
      return
    }
    const text = matchCase(target.word, synonym)
    editor.chain().focus().insertContentAt({ from: target.from, to: target.to }, text).run()
    setTarget({ word: text, from: target.from, to: target.from + text.length })
  }

  const onWord = (e: React.MouseEvent, w: string) => {
    if (e.altKey || !target || !editor?.isEditable) show(w, { push: true })
    else replaceWith(w)
  }

  const back = () => {
    const prev = history[history.length - 1]
    if (!prev) return
    setHistory((h) => h.slice(0, -1))
    show(prev)
  }

  const senses = state.status === 'ready' ? state.data.senses : []
  const kinds = [...new Set(senses.map((s) => s.pos))]
  const shown = senses.map((s, i) => [s, i] as const).filter(([s]) => pos === 'all' || s.pos === pos)
  const total = senses.reduce((n, s) => n + s.words.length + s.more.length, 0)

  return (
    <div className="flex h-full flex-col">
      <form
        className="flex flex-none items-center gap-1 px-3 pb-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (query.trim()) show(query, { push: true })
        }}
      >
        <button type="button" className="ui-icon-btn !h-7 !w-7 flex-none disabled:opacity-30" title="Back" disabled={!history.length} onClick={back}>
          <ArrowLeft size={14} />
        </button>
        <div className="relative min-w-0 flex-1">
          <Search size={13} className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-[var(--faint)]" />
          <input className="ui-input !h-7 !pl-7 !text-[12.5px]" placeholder="Look up a word" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Look up a word" />
        </div>
      </form>

      <div ref={scroller} className="thin-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {state.status === 'idle' && (
          <div className="rounded-lg border border-dashed border-[var(--border)] px-3 py-6 text-center text-[12.5px] leading-relaxed text-[var(--faint)]">
            Click a word in the {noun} to see its synonyms from WordHippo.
          </div>
        )}
        {state.status === 'loading' && <div className="px-1 py-4 text-[12.5px] text-[var(--muted)]">Looking up “{state.word}”…</div>}
        {state.status === 'error' && (
          <div className="px-1 py-4 text-[12.5px] leading-relaxed text-[var(--muted)]">
            Couldn't load synonyms for “{state.word}”. Check your connection, or{' '}
            <a className="text-[var(--accent)] underline" href={wordHippoUrl(state.word)} target="_blank" rel="noopener noreferrer">
              open it on WordHippo
            </a>
            .
          </div>
        )}
        {state.status === 'ready' && (
          <>
            <div className="flex items-baseline gap-2 px-1 pt-1 pb-1">
              <h3 className="min-w-0 flex-1 truncate text-[15px] font-semibold">{state.data.word}</h3>
              <a className="flex flex-none items-center gap-1 text-[11.5px] text-[var(--muted)] hover:text-[var(--accent)]" href={wordHippoUrl(state.data.word)} target="_blank" rel="noopener noreferrer" title="Open on WordHippo">
                WordHippo <ExternalLink size={11} />
              </a>
            </div>
            {state.data.fallback && (
              <div className="mb-2 rounded-md bg-[var(--hover)] px-2 py-1.5 text-[11.5px] leading-snug text-[var(--muted)]">WordHippo couldn't be reached, so these are basic synonyms. Use the link above for the full list.</div>
            )}
            {!senses.length && <div className="px-1 py-3 text-[12.5px] text-[var(--muted)]">No synonyms for “{state.data.word}”.</div>}
            {senses.length > 0 && (
              <div className="px-1 pb-2 text-[11.5px] text-[var(--faint)]">
                {total.toLocaleString()} words in {senses.length} {senses.length === 1 ? 'meaning' : 'meanings'}. {target && editor?.isEditable ? `Click one to use it, ${ALT_CLICK} to look it up.` : 'Click one to look it up.'}
              </div>
            )}
            {kinds.length > 1 && (
              <div className="mb-2 flex flex-wrap gap-1">
                {['all', ...kinds].map((k) => (
                  <button key={k} className={`ui-btn !h-6 !px-2 !text-[11.5px] ${pos === k ? 'active' : 'text-[var(--muted)]'}`} onClick={() => setPos(k)}>
                    {k === 'all' ? 'All' : k}
                  </button>
                ))}
              </div>
            )}
            <div className="space-y-2">
              {shown.map(([s, i]) => {
                const expanded = open.has(i)
                const list = expanded ? [...s.words, ...s.more] : s.words.length ? s.words : s.more
                const hidden = s.words.length && !expanded ? s.more.length : 0
                return (
                  <section key={i} className="rounded-lg border border-[var(--border)] bg-[var(--panel)] px-2.5 py-2 shadow-sm">
                    <div className="text-[10.5px] font-semibold tracking-wide text-[var(--accent)] uppercase">{s.pos}</div>
                    {s.meaning && <div className="mt-0.5 text-[12.5px] leading-snug font-medium">{s.meaning}</div>}
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {list.map((w, j) => (
                        <button
                          key={w}
                          className={`rounded-md border border-[var(--border)] px-1.5 py-[1px] text-[12px] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] ${j >= s.words.length ? 'text-[var(--muted)]' : ''}`}
                          onClick={(e) => onWord(e, w)}
                          title={target && editor?.isEditable ? `Use “${w}” (${ALT_CLICK} to look it up)` : `Look up “${w}”`}
                        >
                          {w}
                        </button>
                      ))}
                    </div>
                    {(hidden > 0 || (expanded && s.more.length > 0)) && (
                      <button
                        className="mt-1.5 text-[11.5px] font-medium text-[var(--accent)] hover:underline"
                        onClick={() =>
                          setOpen((o) => {
                            const n = new Set(o)
                            if (n.has(i)) n.delete(i)
                            else n.add(i)
                            return n
                          })
                        }
                      >
                        {expanded ? 'Show fewer' : `${hidden.toLocaleString()} more`}
                      </button>
                    )}
                    {s.example && <div className="mt-1.5 text-[11.5px] leading-snug text-[var(--muted)] italic">{s.example}</div>}
                  </section>
                )
              })}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
