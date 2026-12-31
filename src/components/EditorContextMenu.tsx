import type { Editor } from '@tiptap/react'
import { TextSelection } from '@tiptap/pm/state'
import {
  BookOpen,
  CaseUpper,
  Columns2,
  Bold,
  Check,
  ChevronRight,
  Clapperboard,
  ExternalLink,
  Hash,
  Link2,
  Italic,
  LayoutGrid,
  MessageSquarePlus,
  PaintBucket,
  Shapes,
  Table as TableIcon,
  Type,
  Underline,
  Volume2,
  Square,
  GitBranch,
  BookPlus,
  EyeOff,
  SpellCheck,
  Bookmark,
  BookmarkX,
  Flag,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { clearLeftOff, hasLeftOff, markerAt, removeMarker, setLeftOff } from '../editor/bookmarks'
import { altPreview, altsOf, clearAlts, saveAlt, swapAlt } from '../editor/alts'
import { DUAL_LABEL, DUAL_SHORTCUT, dualPairAt, toggleDualDialogue } from '../editor/dual'
import { characterName } from '../lib/layout'
import { DOC_STYLES, styleOf } from '../lib/document'
import { ELEMENT_LABELS, ELEMENT_ORDER, type ElementType } from '../lib/types'
import { MOD, isMac } from './Modals'
import { NARRATOR } from './TableRead'
import { spell } from '../spell/engine'
import { issueAt } from '../spell/plugin'
import type { Issue } from '../spell/scan'
import { WORD_RE, matchCase, uppercaseAtCursor, wordAt, wordHippoUrl } from '../editor/words'

/* ---------- Thesaurus lookups (via the Worker, see worker/thesaurus.ts) ---------- */

interface Lookup {
  synonyms: string[]
  related: string[]
}
const cache = new Map<string, Lookup>()

async function lookup(word: string): Promise<Lookup> {
  const key = word.toLowerCase()
  const hit = cache.get(key)
  if (hit) return hit
  const res = await fetch(`/api/thesaurus?word=${encodeURIComponent(key)}`)
  if (!res.ok) throw new Error(String(res.status))
  const body = (await res.json()) as Partial<Lookup>
  const data = { synonyms: body.synonyms ?? [], related: body.related ?? [] }
  cache.set(key, data)
  return data
}

/* ---------- Read one paragraph aloud ---------- */

function speak(editor: Editor, blockPos: number, blockIndex: number, saved: Record<string, string>) {
  if (typeof speechSynthesis === 'undefined') return
  const doc = editor.state.doc
  const node = doc.nodeAt(blockPos)
  if (!node) return
  const text = node.textBetween(0, node.content.size, undefined, ' ').trim()
  if (!text) return
  // Dialogue and parentheticals use the speaking character's voice from Table read, if one was picked.
  let who = NARRATOR
  const type = node.attrs.type as ElementType
  if (type === 'dialogue' || type === 'parenthetical' || type === 'character') {
    for (let i = blockIndex; i >= 0; i--) {
      const b = doc.child(i)
      if (b.attrs.type === 'character') {
        who = characterName(b.textContent)
        break
      }
      if (b.attrs.type !== 'dialogue' && b.attrs.type !== 'parenthetical') break
    }
  }
  const voices = speechSynthesis.getVoices()
  const voice = voices.find((v) => v.voiceURI === (saved[who] ?? saved[NARRATOR]))
  speechSynthesis.cancel()
  const u = new SpeechSynthesisUtterance(type === 'character' ? characterName(text) : text)
  if (voice) u.voice = voice
  speechSynthesis.speak(u)
}

/* ---------- The menu ---------- */

function isInTable(editor: Editor, pos: number): boolean {
  const $pos = editor.state.doc.resolve(pos)
  for (let d = $pos.depth; d > 0; d--) if ($pos.node(d).type.name === 'table') return true
  return false
}

interface Target {
  x: number
  y: number
  /** Position of the block (paragraph) node. */
  blockPos: number
  blockIndex: number
  type: ElementType
  /** What formatting and comments apply to: the selection, else the word, else the whole paragraph. */
  from: number
  to: number
  word: { word: string; from: number; to: number } | null
  /** Something is being read aloud right now. */
  speaking: boolean
  /** A misspelled word or grammar issue under the pointer. */
  issue: Issue | null
}

type Sub = 'synonyms' | 'element' | 'alts' | 'format' | 'table' | null

interface Props {
  editor: Editor
  /** In a general document: paragraph styles, links and tables instead of the screenplay tools. */
  document?: boolean
  sceneNumbers?: boolean
  voices?: Record<string, string>
  onToggleSceneNumbers?: (on: boolean) => void
  onComment: () => void
  onAddBeat?: (blockIndex: number) => void
  /** Add or edit a link on the current selection (documents). */
  onLink?: () => void
  onToast: (msg: string) => void
  /** "Ignore" a word or grammar issue in this script. */
  onIgnore: (key: string) => void
  /** Add a named marker on the paragraph at blockPos (and let the user name it). */
  onAddMarker: (blockPos: number) => void
}

const ALT = isMac ? '⌥' : 'Alt'
const key = (...k: string[]) => k.join(isMac ? '' : '+')

/**
 * Right-click menu for the script: synonyms for the word under the pointer, plus element,
 * alts, formatting, read aloud, beat, comment and scene number actions.
 * A misspelled word (red underline) gets spelling suggestions at the top, and a grammar
 * issue (blue underline) gets its explanation and fix.
 * Shift + right-click (or a second right-click while it's open) shows the browser's own menu.
 */
export function EditorContextMenu({ editor, document: inDocument = false, sceneNumbers = false, voices = {}, onToggleSceneNumbers, onComment, onAddBeat, onLink, onToast, onIgnore, onAddMarker }: Props) {
  const [t, setT] = useState<Target | null>(null)
  const [syn, setSyn] = useState<{ status: 'loading' | 'ready' | 'error'; data?: Lookup }>({ status: 'loading' })
  const [sugs, setSugs] = useState<{ status: 'loading' | 'ready'; list: string[] }>({ status: 'loading', list: [] })
  const [sub, setSub] = useState<Sub>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const [subPos, setSubPos] = useState<{ left: number; top: number } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const subRef = useRef<HTMLDivElement>(null)
  const rowRefs = useRef<Partial<Record<Exclude<Sub, null>, HTMLButtonElement | null>>>({})
  const openRef = useRef(false)
  const lookupId = useRef(0)

  useEffect(() => {
    openRef.current = !!t
  }, [t])

  const close = useCallback(() => {
    setT(null)
    setSub(null)
    setPos(null)
    setSubPos(null)
  }, [])

  /* Open on right-click inside the script. */
  useEffect(() => {
    const dom = editor.view.dom
    const onContextMenu = (e: MouseEvent) => {
      if (e.shiftKey || openRef.current || !editor.isEditable) {
        close()
        return
      }
      const hit = editor.view.posAtCoords({ left: e.clientX, top: e.clientY })
      if (!hit) return
      const $pos = editor.state.doc.resolve(hit.pos)
      if ($pos.depth < 1 || !$pos.parent.isTextblock) return
      e.preventDefault()
      const blockPos = $pos.before()
      const { selection } = editor.state
      const inSel = !selection.empty && hit.pos >= selection.from && hit.pos <= selection.to
      const issue = issueAt(editor.state, hit.pos)
      const misspelled = issue?.kind === 'spelling'
      const word = inSel ? null : wordAt(editor, hit.pos)
      // A selected single word still gets synonyms. A spelling or grammar issue gets its fixes instead.
      const selWord = inSel ? editor.state.doc.textBetween(selection.from, selection.to) : ''
      const w = issue ? null : (word ?? (inSel && WORD_RE.test(selWord.trim()) ? { word: selWord.trim(), from: selection.from, to: selection.to } : null))
      const range = inSel ? { from: selection.from, to: selection.to } : (word ?? { from: blockPos + 1, to: blockPos + 1 + $pos.parent.content.size })
      setT({ x: e.clientX, y: e.clientY, blockPos, blockIndex: $pos.index(0), type: ($pos.parent.attrs.type as ElementType) ?? 'action', ...range, word: w, speaking: typeof speechSynthesis !== 'undefined' && speechSynthesis.speaking, issue })
      setSub(null)
      setPos(null)
      setSubPos(null)
      if (misspelled) {
        const id = ++lookupId.current
        setSugs({ status: 'loading', list: [] })
        spell.suggest(issue.word).then((list) => id === lookupId.current && setSugs({ status: 'ready', list }))
      }
      if (w) {
        const id = ++lookupId.current
        setSyn({ status: 'loading' })
        lookup(w.word).then(
          (data) => id === lookupId.current && setSyn({ status: 'ready', data }),
          () => id === lookupId.current && setSyn({ status: 'error' }),
        )
      }
    }
    dom.addEventListener('contextmenu', onContextMenu)
    return () => dom.removeEventListener('contextmenu', onContextMenu)
  }, [editor, close])

  /* Close on outside click, scroll, resize, window blur or a document change. */
  useEffect(() => {
    if (!t) return
    const inside = (n: EventTarget | null) => !!n && (ref.current?.contains(n as Node) || subRef.current?.contains(n as Node))
    const onDown = (e: MouseEvent) => {
      if (inside(e.target)) return
      if (e.button === 2 && editor.view.dom.contains(e.target as Node)) return // the contextmenu listener decides
      close()
    }
    const onScroll = (e: Event) => !inside(e.target) && close()
    const onUpdate = () => close()
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    editor.on('update', onUpdate)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
      editor.off('update', onUpdate)
    }
  }, [t, editor, close])

  /* Take keyboard focus once the menu is placed, so arrows and Escape work right away. */
  const placed = !!pos
  useEffect(() => {
    if (t && placed) ref.current?.focus({ preventScroll: true })
  }, [t, placed])

  /* Keep the menu and its submenu on screen. */
  useLayoutEffect(() => {
    if (!t || !ref.current) return
    const r = ref.current.getBoundingClientRect()
    const left = Math.max(8, t.x + r.width + 8 > window.innerWidth ? t.x - r.width : t.x)
    const top = Math.max(8, t.y + r.height + 8 > window.innerHeight ? window.innerHeight - r.height - 8 : t.y)
    if (!pos || pos.left !== left || pos.top !== top) setPos({ left, top })
  }, [t, pos, syn, sub, sugs])
  useLayoutEffect(() => {
    if (!sub || !subRef.current || !ref.current) return
    const row = rowRefs.current[sub]?.getBoundingClientRect()
    const menu = ref.current.getBoundingClientRect()
    const r = subRef.current.getBoundingClientRect()
    if (!row) return
    const left = menu.right + r.width + 4 > window.innerWidth ? menu.left - r.width - 2 : menu.right + 2
    const top = Math.max(8, Math.min(row.top - 5, window.innerHeight - r.height - 8))
    if (!subPos || subPos.left !== left || subPos.top !== top) setSubPos({ left, top })
  }, [t, sub, subPos, syn])

  /** Run an action, close the menu and give the script the focus back. */
  const run = useCallback(
    (fn: () => void) => {
      close()
      editor.commands.focus()
      fn()
    },
    [editor, close],
  )
  const selectTarget = () => t && editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, t.from, t.to)))

  /* Keyboard: Up/Down to move, Right/Enter to open a submenu, Left to go back, Escape to close. */
  const onKeyDown = (e: React.KeyboardEvent) => {
    const panel = sub && subRef.current?.contains(document.activeElement) ? subRef.current : ref.current
    const items = [...(panel?.querySelectorAll<HTMLElement>('[role=menuitem]:not([disabled])') ?? [])]
    const i = items.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (panel === subRef.current) {
        setSub(null)
        rowRefs.current[sub!]?.focus()
      } else run(() => {})
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      e.stopPropagation()
      const n = items.length
      if (n) items[e.key === 'ArrowDown' ? (i + 1) % n : (i <= 0 ? n : i) - 1].focus()
    } else if (e.key === 'ArrowRight') {
      const s = (document.activeElement as HTMLElement)?.dataset.sub as Sub | undefined
      if (s) {
        e.preventDefault()
        setSub(s)
        requestAnimationFrame(() => subRef.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus())
      }
    } else if (e.key === 'ArrowLeft' && panel === subRef.current) {
      e.preventDefault()
      setSub(null)
      rowRefs.current[sub!]?.focus()
    } else if (e.key === 'Tab') {
      e.preventDefault()
    }
  }

  if (!t) return null

  const node = editor.state.doc.nodeAt(t.blockPos)
  const text = node?.textContent ?? ''
  const alts = altsOf(editor, t.blockPos)
  const synonyms = syn.data?.synonyms ?? []
  const related = syn.data?.related ?? []
  const allWords = [...synonyms, ...related]
  const quick = allWords.slice(0, 5)
  const canSpeak = typeof speechSynthesis !== 'undefined'
  const dual = !inDocument && !!dualPairAt(editor.state, t.blockIndex)
  const noun = inDocument ? 'document' : 'script'
  const inTable = inDocument && isInTable(editor, t.blockPos)
  const atBlock = () => editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, t.blockPos + 1)))

  const replaceWord = (w: string) =>
    run(() => {
      if (!t.word) return
      if (editor.state.doc.textBetween(t.word.from, t.word.to) !== t.word.word) return
      editor.chain().insertContentAt({ from: t.word.from, to: t.word.to }, matchCase(t.word.word, w)).run()
    })

  /** Apply a spelling or grammar fix. (The menu closes on any edit, so the positions are still right.) */
  const fixIssue = (from: number, to: number, text: string) => run(() => editor.view.dispatch(editor.state.tr.insertText(text, from, to)))

  const item = ({ id, icon, label, hint, onClick, checked, disabled, title }: { id: string; icon?: ReactNode; label: ReactNode; hint?: string; onClick: () => void; checked?: boolean; disabled?: boolean; title?: string }) => (
    <button key={id} role="menuitem" className="ui-menu-item !py-[5px] focus:bg-[var(--hover)] focus:outline-none disabled:opacity-40" onClick={onClick} onMouseEnter={(e) => (e.currentTarget.focus(), setSub((s) => (subRef.current?.contains(e.currentTarget) ? s : null)))} disabled={disabled} title={title}>
      <span className="flex min-w-0 items-center gap-2">
        <span className="flex w-4 flex-none justify-center text-[var(--muted)]">{checked ? <Check size={14} /> : icon}</span>
        <span className="truncate">{label}</span>
      </span>
      {hint && <span className="kbd flex-none">{hint}</span>}
    </button>
  )

  const subRow = ({ id, icon, label }: { id: Exclude<Sub, null>; icon: ReactNode; label: ReactNode }) => (
    <button
      key={id}
      ref={(el) => {
        rowRefs.current[id] = el
      }}
      role="menuitem"
      aria-haspopup="menu"
      aria-expanded={sub === id}
      data-sub={id}
      className={`ui-menu-item !py-[5px] focus:bg-[var(--hover)] focus:outline-none disabled:opacity-40 ${sub === id ? 'selected' : ''}`}
      onMouseEnter={(e) => {
        e.currentTarget.focus()
        setSub(id)
      }}
      onClick={() => {
        setSub(id)
        requestAnimationFrame(() => subRef.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus())
      }}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className="flex w-4 flex-none justify-center text-[var(--muted)]">{icon}</span>
        <span className="truncate">{label}</span>
      </span>
      <ChevronRight size={14} className="flex-none text-[var(--muted)]" />
    </button>
  )

  const label = (children: ReactNode) => <div className="px-2.5 pt-1.5 pb-1 text-[11px] font-semibold tracking-wide text-[var(--faint)] uppercase">{children}</div>
  const divider = <div className="my-1 h-px bg-[var(--border)]" />
  const note = (children: ReactNode) => <div className="px-2.5 py-1.5 text-[12.5px] text-[var(--muted)]">{children}</div>

  const submenu = (() => {
    switch (sub) {
      case 'synonyms':
        return (
          <>
            {label(`Synonyms for ${t.word?.word}`)}
            <div className="thin-scroll max-h-[min(340px,55vh)] overflow-y-auto">
              {synonyms.map((w) => (
                item({ id: String(w), label: matchCase(t.word!.word, w), onClick: () => replaceWord(w) })
              ))}
              {related.length > 0 && label(synonyms.length ? 'Related' : 'Similar words')}
              {related.map((w) => (
                item({ id: String(w), label: matchCase(t.word!.word, w), onClick: () => replaceWord(w) })
              ))}
              {syn.status === 'ready' && !allWords.length && note(<>No synonyms found.</>)}
            </div>
            {divider}
            <a role="menuitem" className="ui-menu-item !py-[5px] focus:bg-[var(--hover)] focus:outline-none" href={wordHippoUrl(t.word!.word)} target="_blank" rel="noopener noreferrer" onClick={close} onMouseEnter={(e) => e.currentTarget.focus()}>
              <span className="flex items-center gap-2">
                <ExternalLink size={14} className="w-4 text-[var(--muted)]" /> Look up on WordHippo
              </span>
            </a>
          </>
        )
      case 'table': {
        const op = (id: string, label: string, fn: () => void) =>
          item({
            id,
            label,
            onClick: () =>
              run(() => {
                // Keep a selection of several cells (for merging); otherwise use the cell under the pointer.
                if (!('$anchorCell' in editor.state.selection)) atBlock()
                fn()
              }),
          })
        const c = editor.commands
        return (
          <>
            {op('row-above', 'Insert row above', () => c.addRowBefore())}
            {op('row-below', 'Insert row below', () => c.addRowAfter())}
            {op('col-left', 'Insert column left', () => c.addColumnBefore())}
            {op('col-right', 'Insert column right', () => c.addColumnAfter())}
            {divider}
            {op('merge', 'Merge or split cells', () => c.mergeOrSplit())}
            {op('header', 'Header row on or off', () => c.toggleHeaderRow())}
            {divider}
            {op('del-row', 'Delete row', () => c.deleteRow())}
            {op('del-col', 'Delete column', () => c.deleteColumn())}
            {op('del-table', 'Delete table', () => c.deleteTable())}
          </>
        )
      }
      case 'element':
        if (inDocument) {
          const here = node ? styleOf(node.type.name, node.attrs).id : 'normal'
          return (
            <>
              {DOC_STYLES.map((s) => {
                const n = s.id === 'normal' ? '0' : s.id[0] === 'h' ? s.id[1] : null
                return item({ id: s.id, label: s.label, checked: s.id === here, hint: n ? key(MOD, ALT, n) : undefined, onClick: () => run(() => (atBlock(), editor.commands.setDocStyle(s.id))) })
              })}
            </>
          )
        }
        return (
          <>
            {ELEMENT_ORDER.map((type, i) => (
              item({ id: String(type), label: ELEMENT_LABELS[type], checked: type === t.type && !dual, hint: `${MOD}${isMac ? '' : '+'}${i + 1}`, onClick: () =>
                  run(() => {
                    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, t.blockPos + 1)))
                    editor.commands.setElement(type)
                  })
                 })
            ))}
            {item({
              id: 'dual',
              icon: <Columns2 size={14} />,
              label: DUAL_LABEL,
              checked: dual,
              hint: `${MOD}${isMac ? '' : '+'}${DUAL_SHORTCUT}`,
              title: dual ? 'Turn back into two speeches, one after the other' : 'Two characters speaking at the same time, side by side',
              onClick: () =>
                run(() => {
                  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, t.blockPos + 1)))
                  toggleDualDialogue(editor)
                }),
            })}
          </>
        )
      case 'alts':
        return (
          <>
            {item({ id: 'Save as an alt', icon: <GitBranch size={14} />, label: 'Save as an alt', title: 'Keeps a copy of this paragraph so you can rewrite it and swap back', disabled: !text.trim(), onClick: () =>
                run(() => {
                  if (saveAlt(editor, t.blockPos)) onToast('Saved a copy as an alt. Rewrite the line, then swap between versions here.')
                })
               })}
            {alts.length > 0 && label('Swap in')}
            {alts.map((a, i) => (
              item({ id: String(i), label: <span className="font-mono text-[12.5px]">{altPreview(a)}</span>, title: altPreview(a), onClick: () => run(() => swapAlt(editor, t.blockPos, i)) })
            ))}
            {alts.length > 0 && (
              <>
                {divider}
                {item({ id: 'x', label: `Delete ${alts.length === 1 ? 'the alt' : `all ${alts.length} alts`}`, onClick: () => run(() => clearAlts(editor, t.blockPos)) })}
              </>
            )}
          </>
        )
      case 'format': {
        const chain = () => {
          selectTarget()
          return editor.chain().focus()
        }
        const active = (m: string) => {
          const type = editor.schema.marks[m]
          return !!type && editor.state.doc.rangeHasMark(t.from, t.to, type)
        }
        return (
          <>
            {item({ id: 'Bold', icon: <Bold size={14} />, label: 'Bold', checked: active('bold'), hint: key(MOD, 'B'), onClick: () => run(() => chain().toggleBold().run()) })}
            {item({ id: 'Italic', icon: <Italic size={14} />, label: 'Italic', checked: active('italic'), hint: key(MOD, 'I'), onClick: () => run(() => chain().toggleItalic().run()) })}
            {item({ id: 'Uppercase', icon: <CaseUpper size={14} />, label: 'UPPERCASE', hint: inDocument ? key(isMac ? '⇧' : 'Shift', MOD, 'U') : key(MOD, 'U'), onClick: () => run(() => { selectTarget(); uppercaseAtCursor(editor) }) })}
            {item({ id: 'Underline', icon: <Underline size={14} />, label: 'Underline', checked: active('underline'), hint: inDocument ? key(MOD, 'U') : key(isMac ? '⇧' : 'Shift', MOD, 'U'), onClick: () => run(() => chain().toggleUnderline().run()) })}
            {divider}
            {item({ id: 'Remove color and highlight', icon: <PaintBucket size={14} />, label: 'Remove color and highlight', onClick: () => run(() => chain().unsetColor().unsetBackgroundColor().run()) })}
            {item({ id: 'Plain text', icon: <Type size={14} />, label: 'Plain text', title: 'Removes bold, italic, underline, color and highlight', onClick: () => run(() => chain().unsetBold().unsetItalic().unsetUnderline().unsetColor().unsetBackgroundColor().run()) })}
          </>
        )
      }
      default:
        return null
    }
  })()

  return (
    <>
      <div
        ref={ref}
        role="menu"
        tabIndex={-1}
        aria-label={inDocument ? 'Document menu' : 'Script menu'}
        className="ui-menu fixed z-[60] w-60 outline-none"
        style={{ left: pos?.left ?? t.x, top: pos?.top ?? t.y, visibility: pos ? 'visible' : 'hidden' }}
        onMouseDown={(e) => e.preventDefault()}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={onKeyDown}
      >
        {t.issue?.kind === 'spelling' && (
          <>
            <div className="flex items-center gap-1.5 px-2.5 pt-1.5 pb-1 text-[11px] font-semibold tracking-wide text-[var(--faint)] uppercase">
              <SpellCheck size={12} className="text-[#e5484d]" /> Spelling <span className="truncate normal-case tracking-normal text-[var(--muted)]">· {t.issue.word}</span>
            </div>
            {sugs.status === 'loading' && note(<>Finding suggestions...</>)}
            {sugs.status === 'ready' && !sugs.list.length && note(<>No suggestions.</>)}
            {sugs.list.slice(0, 6).map((w, i) =>
              item({ id: `s-${w}`, label: <span className={i === 0 ? 'font-semibold' : ''}>{w}</span>, onClick: () => fixIssue(t.issue!.from, t.issue!.to, w) }),
            )}
            {item({
              id: 'add-word',
              icon: <BookPlus size={14} />,
              label: 'Add to dictionary',
              title: 'Never flag this word again, in anything you write',
              onClick: () =>
                run(() => {
                  spell.addWord(t.issue!.word)
                  onToast(`Added “${t.issue!.word}” to your dictionary.`)
                }),
            })}
            {item({ id: 'ignore-word', icon: <EyeOff size={14} />, label: 'Ignore', title: `Stop flagging this word in this ${noun}`, onClick: () => run(() => onIgnore(t.issue!.ignoreKey)) })}
            {divider}
          </>
        )}
        {t.issue?.kind === 'grammar' && (
          <>
            <div className="flex items-center gap-1.5 px-2.5 pt-1.5 pb-1 text-[11px] font-semibold tracking-wide text-[var(--faint)] uppercase">
              <SpellCheck size={12} className="text-[#3e63dd]" /> Grammar
            </div>
            {note(<>{t.issue.message}</>)}
            {t.issue.fixes?.map((f, i) => item({ id: `g-${i}`, label: <span className="font-semibold">{f.label}</span>, onClick: () => fixIssue(f.from, f.to, f.text) }))}
            {item({ id: 'ignore-grammar', icon: <EyeOff size={14} />, label: 'Ignore', title: `Stop flagging this in this ${noun}`, onClick: () => run(() => onIgnore(t.issue!.ignoreKey)) })}
            {divider}
          </>
        )}
        {t.word && (
          <>
            <div className="flex items-center gap-1.5 px-2.5 pt-1.5 pb-1 text-[11px] font-semibold tracking-wide text-[var(--faint)] uppercase">
              <BookOpen size={12} /> Synonyms <span className="truncate normal-case tracking-normal text-[var(--muted)]">· {t.word.word}</span>
            </div>
            {syn.status === 'loading' && note(<>Looking up “{t.word.word}”...</>)}
            {syn.status === 'error' && note(<>Couldn't load synonyms. Check your connection.</>)}
            {syn.status === 'ready' && !allWords.length && note(<>No synonyms for “{t.word.word}”.</>)}
            {quick.map((w) => (
              item({ id: String(w), label: matchCase(t.word!.word, w), onClick: () => replaceWord(w) })
            ))}
            {subRow({ id: 'synonyms', icon: <BookOpen size={14} />, label: allWords.length > quick.length ? 'More synonyms' : 'Thesaurus' })}
            {divider}
          </>
        )}
        {subRow({ id: 'element', icon: <Shapes size={14} />, label: inDocument ? 'Paragraph style' : 'Change element' })}
        {inTable && subRow({ id: 'table', icon: <TableIcon size={14} />, label: 'Table' })}
        {subRow({ id: 'alts', icon: <GitBranch size={14} />, label: alts.length ? `Alts (${alts.length})` : 'Alts' })}
        {subRow({ id: 'format', icon: <Type size={14} />, label: 'Formatting' })}
        {divider}
        {item({
          id: 'read',
          icon: t.speaking ? <Square size={13} /> : <Volume2 size={14} />,
          label: t.speaking ? 'Stop reading' : 'Read paragraph',
          disabled: !t.speaking && (!canSpeak || !text.trim()),
          title: canSpeak ? (inDocument ? 'Reads this paragraph aloud' : 'Reads this paragraph aloud, in the voice picked in Table read') : "This browser can't read aloud",
          onClick: () => run(() => (t.speaking ? speechSynthesis.cancel() : speak(editor, t.blockPos, t.blockIndex, voices))),
        })}
        {onAddBeat && item({ id: 'Add beat', icon: <LayoutGrid size={14} />, label: 'Add beat', title: 'Adds a card for this scene to the Beat Board', onClick: () => run(() => onAddBeat(t.blockIndex)) })}
        {onLink && item({ id: 'Link', icon: <Link2 size={14} />, label: 'Link', hint: key(MOD, 'K'), disabled: t.from === t.to, onClick: () => run(() => (selectTarget(), onLink())) })}
        {item({ id: 'Comment', icon: <MessageSquarePlus size={14} />, label: 'Comment', hint: key(MOD, ALT, 'M'), disabled: t.from === t.to, onClick: () =>
            run(() => {
              selectTarget()
              onComment()
            })
           })}
        {hasLeftOff(editor, t.blockPos + 1)
          ? item({ id: 'leftoff', icon: <BookmarkX size={14} />, label: 'Remove left-off mark', onClick: () => run(() => clearLeftOff(editor)) })
          : item({ id: 'leftoff', icon: <Bookmark size={14} />, label: 'Mark where I left off', title: `Opens the ${noun} here next time`, onClick: () => run(() => (setLeftOff(editor, t.blockPos + 1), onToast(`Marked where you left off. The ${noun} opens here next time.`))) })}
        {markerAt(editor, t.blockPos + 1)
          ? item({ id: 'marker', icon: <Flag size={14} />, label: 'Remove marker', title: markerAt(editor, t.blockPos + 1)!.name, onClick: () => run(() => removeMarker(editor, markerAt(editor, t.blockPos + 1)!.id)) })
          : item({ id: 'marker', icon: <Flag size={14} />, label: 'Add marker', title: 'A named point you can jump or link to', onClick: () => run(() => onAddMarker(t.blockPos)) })}
        {onToggleSceneNumbers && item({ id: 'Scene numbers', icon: <Hash size={14} />, label: 'Scene numbers', checked: sceneNumbers, title: 'Show scene numbers in the margins, PDF and exports', onClick: () => run(() => onToggleSceneNumbers(!sceneNumbers)) })}
        {divider}
        <div className="flex items-center gap-1.5 px-2.5 pt-0.5 pb-1 text-[11px] text-[var(--faint)]">
          <Clapperboard size={11} /> Shift + right-click: browser menu
        </div>
      </div>
      {sub && (
        <div
          ref={subRef}
          role="menu"
          className="ui-menu fixed z-[61] w-60"
          style={{ left: subPos?.left ?? -9999, top: subPos?.top ?? 0, visibility: subPos ? 'visible' : 'hidden' }}
          onMouseDown={(e) => e.preventDefault()}
          onContextMenu={(e) => e.preventDefault()}
          onKeyDown={onKeyDown}
        >
          {submenu}
        </div>
      )}
    </>
  )
}
