import { Extension } from '@tiptap/core'
import Bold from '@tiptap/extension-bold'
import Document from '@tiptap/extension-document'
import HardBreak from '@tiptap/extension-hard-break'
import Italic from '@tiptap/extension-italic'
import Text from '@tiptap/extension-text'
import { BackgroundColor, Color, TextStyle } from '@tiptap/extension-text-style'
import Underline from '@tiptap/extension-underline'
import { Placeholder, UndoRedo } from '@tiptap/extensions'
import { EditorContent, useEditor } from '@tiptap/react'
import {
  ChevronDown,
  Download,
  FileText,
  Focus,
  HelpCircle,
  LogOut,
  Moon,
  PanelLeft,
  PanelRight,
  Plus,
  Sun,
  Trash2,
  Upload,
  Coffee,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CastPanel } from './components/CastPanel'
import { FloatingToolbar } from './components/FloatingToolbar'
import { ExportModal, HelpModal, MOD, TitlePageModal } from './components/Modals'
import { Popover } from './components/Popover'
import { DailyGoal, SprintTimer } from './components/Productivity'
import { SceneNavigator, type SceneItem } from './components/SceneNavigator'
import { SuggestionMenu } from './components/SuggestionMenu'
import { bridge, REFRESH_META } from './editor/bridge'
import { layoutKey } from './editor/decorations'
import { ScreenplayLayout } from './editor/decorations'
import { currentElement, ScreenplayBlock, ScreenplayKeymap } from './editor/ScreenplayBlock'
import { suggestionPlugin } from './editor/suggestions'
import { applyCastColors, blocksToJSON, detectCast, stripColors } from './lib/docModel'
import { exportFountain, importFountain } from './lib/fountain'
import { blockText } from './lib/layout'
import {
  createScript,
  dailyBaseline,
  deleteScript,
  listScripts,
  loadInitialScript,
  loadPrefs,
  loadScript,
  savePrefs,
  saveScript,
  type Prefs,
  type Theme,
} from './lib/storage'
import { ELEMENT_LABELS, ELEMENT_ORDER, PAGE, type CastColor, type ElementType, type Script, type ScriptSettings } from './lib/types'

const Suggestions = Extension.create({
  name: 'screenplaySuggestions',
  addProseMirrorPlugins: () => [suggestionPlugin],
})

const PLACEHOLDERS: Record<ElementType, string> = {
  scene: 'INT. LOCATION - DAY',
  action: 'Action',
  character: 'CHARACTER',
  parenthetical: '(parenthetical)',
  dialogue: 'Dialogue',
  transition: 'CUT TO:',
  shot: 'SHOT',
}

/**
 * Save a generated file. Inside a Claude artifact preview, browser downloads are blocked,
 * so the platform's downloads capability is used when it is there.
 */
async function download(name: string, blob: Blob) {
  const host = (window as unknown as { claude?: { use: (n: string) => Promise<unknown> } }).claude
  if (host?.use) {
    const dl = (await host.use('downloads')) as { save: (r: { filename: string; data: Blob }) => Promise<unknown> } | null
    if (dl) {
      // The preview host only accepts common extensions, so .fountain travels as .fountain.txt there.
      const filename = name.endsWith('.fountain') ? `${name}.txt` : name
      try {
        await dl.save({ filename, data: blob })
      } catch (e) {
        if ((e as { code?: string }).code !== 'declined') alertFallback(e)
      }
      return
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

function alertFallback(e: unknown) {
  console.error('Download failed', e)
}

const safeName = (s: string) => (s || 'screenplay').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'screenplay'

export default function App() {
  const [script, setScript] = useState<Script>(() => loadInitialScript())
  const [prefs, setPrefs] = useState<Prefs>(() => loadPrefs())
  const [focusMode, setFocusMode] = useState(false)
  const [modal, setModal] = useState<'title' | 'export' | 'help' | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [saved, setSaved] = useState(true)
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const [, setTick] = useState(0)
  const scriptRef = useRef(script)
  scriptRef.current = script
  const fileInput = useRef<HTMLInputElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  // Keep the editor's decoration plugins in sync with the script's settings.
  bridge.cast = script.cast
  bridge.autoColor = script.settings.autoColor
  bridge.autoColorInText = script.settings.autoColorInText
  bridge.sceneNumbers = script.settings.sceneNumbers

  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme
    savePrefs(prefs)
  }, [prefs])

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    setTimeout(() => setToast((t) => (t === msg ? null : t)), 4000)
  }, [])

  const editor = useEditor(
    {
      extensions: [
        Document,
        Text,
        ScreenplayBlock,
        ScreenplayKeymap,
        HardBreak.configure({ keepMarks: true }),
        Bold,
        Italic,
        Underline,
        TextStyle,
        Color,
        BackgroundColor,
        UndoRedo,
        Placeholder.configure({
          placeholder: ({ node }) => PLACEHOLDERS[(node.attrs.type as ElementType) ?? 'action'] ?? '',
        }),
        Suggestions,
        ScreenplayLayout,
      ],
      content: script.content as object,
      autofocus: 'end',
      editorProps: { attributes: { spellcheck: 'true', 'aria-label': 'Screenplay editor' } },
    },
    [script.id],
  )

  // Re-render on every transaction (cheap: the heavy lifting happens in the layout plugin).
  useEffect(() => {
    if (!editor) return
    let raf = 0
    const onTr = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => setTick((t) => t + 1))
    }
    editor.on('transaction', onTr)
    return () => {
      editor.off('transaction', onTr)
      cancelAnimationFrame(raf)
    }
  }, [editor])

  // Auto-save a couple of seconds after the last edit.
  useEffect(() => {
    if (!editor) return
    let t: ReturnType<typeof setTimeout>
    const onUpdate = () => {
      setSaved(false)
      clearTimeout(t)
      t = setTimeout(() => {
        const next = { ...scriptRef.current, content: editor.getJSON(), updatedAt: Date.now() }
        scriptRef.current = next
        saveScript(next)
        setScript(next)
        setSaved(true)
      }, 1500)
    }
    editor.on('update', onUpdate)
    return () => {
      editor.off('update', onUpdate)
      clearTimeout(t)
      // Flush on script switch / unmount.
      if (!editor.isDestroyed) saveScript({ ...scriptRef.current, content: editor.getJSON(), updatedAt: Date.now() })
    }
  }, [editor])

  useEffect(() => {
    const flush = () => editor && !editor.isDestroyed && saveScript({ ...scriptRef.current, content: editor.getJSON(), updatedAt: Date.now() })
    window.addEventListener('beforeunload', flush)
    return () => window.removeEventListener('beforeunload', flush)
  }, [editor])

  const refreshDecorations = useCallback(() => {
    if (editor && !editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(REFRESH_META, true))
  }, [editor])

  const updateScript = useCallback(
    (patch: Partial<Script>) => {
      const next = { ...scriptRef.current, ...patch, updatedAt: Date.now() }
      if (editor && !editor.isDestroyed) next.content = editor.getJSON()
      scriptRef.current = next
      setScript(next)
      saveScript(next)
      bridge.cast = next.cast
      bridge.autoColor = next.settings.autoColor
      bridge.autoColorInText = next.settings.autoColorInText
      bridge.sceneNumbers = next.settings.sceneNumbers
      refreshDecorations()
    },
    [editor, refreshDecorations],
  )

  const updateSettings = useCallback((s: Partial<ScriptSettings>) => updateScript({ settings: { ...scriptRef.current.settings, ...s } }), [updateScript])
  const setCastColor = useCallback(
    (name: string, c: CastColor) => {
      const cast = { ...scriptRef.current.cast }
      if (!c.color && !c.bg) delete cast[name]
      else cast[name] = { ...(c.color && { color: c.color }), ...(c.bg && { bg: c.bg }) }
      updateScript({ cast, settings: { ...scriptRef.current.settings, autoColor: true } })
    },
    [updateScript],
  )

  /* ---------- Derived data from the layout plugin ---------- */
  const layout = editor && !editor.isDestroyed ? layoutKey.getState(editor.state) : undefined
  const blocks = layout?.blocks ?? []
  const positions = layout?.positions ?? []
  const pagination = layout?.pagination
  const pageCount = pagination?.pages.length ?? 1
  const totalLines = pagination ? (pagination.pages.length - 1) * PAGE.linesPerPage + pagination.linesOnLastPage : 0

  const cursorBlock = useMemo(() => {
    if (!editor || editor.isDestroyed || !positions.length) return 0
    const pos = editor.state.selection.from
    let lo = 0
    let hi = positions.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (positions[mid] < pos) lo = mid
      else hi = mid - 1
    }
    return lo
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, editor?.state.selection.from, positions])

  const scenes: SceneItem[] = useMemo(() => {
    if (!pagination) return []
    const items: SceneItem[] = []
    const lineCount = new Map<number, number>()
    for (const page of pagination.pages) for (const l of page) lineCount.set(l.blockIndex, (lineCount.get(l.blockIndex) ?? 0) + 1)
    blocks.forEach((b, i) => {
      if (b.type === 'scene') items.push({ index: i, heading: blockText(b).toUpperCase(), number: items.length + 1, page: pagination.blockPages[i], pages: 0 })
      if (items.length) items[items.length - 1].pages += (lineCount.get(i) ?? 0) / PAGE.linesPerPage
    })
    return items
  }, [blocks, pagination])

  const currentScene = useMemo(() => {
    let idx = -1
    scenes.forEach((s, i) => s.index <= cursorBlock && (idx = i))
    return idx
  }, [scenes, cursorBlock])

  const cast = useMemo(() => detectCast(blocks), [blocks])
  const words = useMemo(() => blocks.reduce((n, b) => n + (blockText(b).match(/\S+/g)?.length ?? 0), 0), [blocks])
  // Today's starting length is taken once the editor for this script has laid out its pages.
  const [baseline, setBaseline] = useState<number | null>(null)
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const pg = layoutKey.getState(editor.state)?.pagination
    if (!pg) return
    const lines = (pg.pages.length - 1) * PAGE.linesPerPage + pg.linesOnLastPage
    setBaseline(dailyBaseline(scriptRef.current.id, lines))
  }, [editor])
  const writtenToday = baseline === null ? 0 : Math.max(0, (totalLines - baseline) / PAGE.linesPerPage)
  const element: ElementType = editor && !editor.isDestroyed ? currentElement(editor) : 'action'
  const currentPage = pagination?.blockPages[cursorBlock] ?? 1

  /* ---------- Actions ---------- */
  const scrollToBlock = useCallback(
    (i: number) => {
      if (!editor || positions[i] === undefined) return
      const pos = positions[i] + 1
      editor.chain().focus().setTextSelection(pos).run()
      const dom = editor.view.nodeDOM(positions[i]) as HTMLElement | null
      dom?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    },
    [editor, positions],
  )

  const moveScene = useCallback(
    (from: number, to: number) => {
      if (!editor) return
      const { state } = editor
      const idx = scenes.map((s) => s.index)
      const end = (k: number) => (k + 1 < idx.length ? positions[idx[k + 1]] : state.doc.content.size)
      const start = positions[idx[from]]
      const stop = end(from)
      const slice = state.doc.slice(start, stop)
      const tr = state.tr
      if (to > from) {
        const insertAt = to < idx.length ? positions[idx[to]] : state.doc.content.size
        tr.insert(insertAt, slice.content)
        tr.delete(start, stop)
      } else {
        const insertAt = positions[idx[to]]
        tr.delete(start, stop)
        tr.insert(insertAt, slice.content)
      }
      editor.view.dispatch(tr)
      showToast(`Moved scene ${from + 1} to position ${to > from ? to : to + 1}`)
    },
    [editor, scenes, positions, showToast],
  )

  const switchScript = (s: Script) => {
    setScript(s)
    saveScript(s)
  }

  const onImport = async (file: File) => {
    const text = await file.text()
    const { titlePage, blocks: imported } = importFountain(text)
    const s = createScript('blank')
    s.titlePage = { ...s.titlePage, title: file.name.replace(/\.[^.]+$/, ''), ...titlePage }
    s.content = blocksToJSON(imported)
    saveScript(s)
    switchScript(s)
    showToast(`Imported ${imported.length} elements from ${file.name}`)
  }

  const exportBlocks = () => {
    const withColors = applyCastColors(blocks, { cast: script.cast, autoColor: script.settings.autoColor, autoColorInText: script.settings.autoColorInText })
    return script.settings.exportClean ? stripColors(withColors) : withColors
  }

  const onPdf = async (includeTitle: boolean) => {
    const { buildPdf } = await import('./lib/pdf')
    const blob = buildPdf(exportBlocks(), {
      titlePage: script.titlePage,
      includeTitlePage: includeTitle,
      sceneNumbers: script.settings.sceneNumbers,
      clean: script.settings.exportClean,
    })
    await download(`${safeName(script.titlePage.title)}.pdf`, blob)
    setModal(null)
  }

  const onFountain = () => {
    const text = exportFountain(blocks, script.titlePage, script.settings.sceneNumbers)
    download(`${safeName(script.titlePage.title)}.fountain`, new Blob([text], { type: 'text/plain;charset=utf-8' }))
    setModal(null)
  }

  // Global shortcuts: focus mode.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        setFocusMode((f) => !f)
      } else if (e.key === 'Escape' && focusMode && !modal) {
        setFocusMode(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focusMode, modal])

  const themeIcon = prefs.theme === 'dark' ? <Moon size={16} /> : prefs.theme === 'sepia' ? <Coffee size={16} /> : <Sun size={16} />
  const showLeft = prefs.leftOpen && !focusMode
  const showRight = prefs.rightOpen && !focusMode

  return (
    <div className={`flex h-full flex-col ${focusMode ? 'focus-mode' : ''}`}>
      {/* ---------- Top bar ---------- */}
      {!focusMode && (
        <header className="flex h-12 flex-none items-center gap-1 border-b border-[var(--border)] bg-[var(--panel)] px-2">
          <button className={`ui-icon-btn ${prefs.leftOpen ? 'active' : ''}`} title="Scene navigator" onClick={() => setPrefs({ ...prefs, leftOpen: !prefs.leftOpen })}>
            <PanelLeft size={17} />
          </button>
          <Popover
            className="w-72"
            title="Your scripts"
            trigger={() => (
              <span className="ui-btn max-w-[260px] font-semibold">
                <FileText size={15} className="flex-none text-[var(--muted)]" />
                <span className="truncate">{script.titlePage.title || 'Untitled'}</span>
                <ChevronDown size={14} className="flex-none text-[var(--muted)]" />
              </span>
            )}
          >
            {(close) => (
              <div>
                <button
                  className="ui-menu-item"
                  onClick={() => {
                    setModal('title')
                    close()
                  }}
                >
                  Edit title page…
                </button>
                <div className="my-1 h-px bg-[var(--border)]" />
                <div className="px-2.5 pt-1 pb-1 text-[11px] font-semibold text-[var(--muted)] uppercase">Scripts</div>
                <div className="thin-scroll max-h-64 overflow-y-auto">
                  {listScripts().map((m) => (
                    <div key={m.id} className={`ui-menu-item group ${m.id === script.id ? 'selected' : ''}`}>
                      <button
                        className="min-w-0 flex-1 truncate text-left"
                        onClick={() => {
                          const s = loadScript(m.id)
                          if (s) switchScript(s)
                          close()
                        }}
                      >
                        {m.title}
                        <span className="block text-[11px] text-[var(--faint)]">{new Date(m.updatedAt).toLocaleString()}</span>
                      </button>
                      {m.id !== script.id && (
                        <button
                          className={`ui-icon-btn !h-6 ${pendingDelete === m.id ? '!w-auto px-1.5 opacity-100' : '!w-6 opacity-0 group-hover:opacity-100'}`}
                          title="Delete script (click twice)"
                          onClick={() => {
                            if (pendingDelete === m.id) {
                              deleteScript(m.id)
                              setPendingDelete(null)
                              setTick((t) => t + 1)
                            } else setPendingDelete(m.id)
                          }}
                        >
                          {pendingDelete === m.id ? <span className="text-[11px] font-semibold text-[#e5484d]">Delete?</span> : <Trash2 size={13} />}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                <div className="my-1 h-px bg-[var(--border)]" />
                <button
                  className="ui-menu-item"
                  onClick={() => {
                    switchScript(createScript('blank'))
                    close()
                  }}
                >
                  <span className="flex items-center gap-2">
                    <Plus size={14} /> New script
                  </span>
                </button>
                <button
                  className="ui-menu-item"
                  onClick={() => {
                    fileInput.current?.click()
                    close()
                  }}
                >
                  <span className="flex items-center gap-2">
                    <Upload size={14} /> Import .fountain…
                  </span>
                </button>
                {window.self === window.top && (
                  <>
                    <div className="my-1 h-px bg-[var(--border)]" />
                    <a className="ui-menu-item" href="/logout">
                      <span className="flex items-center gap-2">
                        <LogOut size={14} /> Sign out
                      </span>
                    </a>
                  </>
                )}
              </div>
            )}
          </Popover>

          <div className="mx-2 h-5 w-px bg-[var(--border)]" />

          <Popover
            className="w-64"
            title="Element type"
            trigger={() => (
              <span className="ui-btn w-40 justify-between border border-[var(--border)]">
                {ELEMENT_LABELS[element]}
                <ChevronDown size={14} className="text-[var(--muted)]" />
              </span>
            )}
          >
            {(close) =>
              ELEMENT_ORDER.map((t, i) => (
                <button
                  key={t}
                  className={`ui-menu-item ${t === element ? 'selected' : ''}`}
                  onClick={() => {
                    editor?.chain().focus().setElement(t).run()
                    close()
                  }}
                >
                  {ELEMENT_LABELS[t]}
                  <span className="kbd">
                    {MOD}+{i + 1}
                  </span>
                </button>
              ))
            }
          </Popover>

          <div className="flex-1" />

          <SprintTimer words={words} lines={totalLines} onDone={showToast} />
          <DailyGoal written={writtenToday} goal={prefs.dailyGoal} onGoal={(g) => setPrefs({ ...prefs, dailyGoal: g })} />
          <Popover
            align="right"
            className="w-40"
            title="Theme"
            trigger={() => <span className="ui-icon-btn">{themeIcon}</span>}
          >
            {(close) =>
              (['light', 'dark', 'sepia'] as Theme[]).map((t) => (
                <button
                  key={t}
                  className={`ui-menu-item capitalize ${prefs.theme === t ? 'selected' : ''}`}
                  onClick={() => {
                    setPrefs({ ...prefs, theme: t })
                    close()
                  }}
                >
                  {t === 'sepia' ? 'Sepia paper' : `${t} mode`}
                </button>
              ))
            }
          </Popover>
          <button className="ui-icon-btn" title={`Focus mode (${MOD}+Shift+F)`} onClick={() => setFocusMode(true)}>
            <Focus size={16} />
          </button>
          <button className="ui-icon-btn" title="Keyboard shortcuts" onClick={() => setModal('help')}>
            <HelpCircle size={16} />
          </button>
          <button className="ui-btn ml-1 !bg-[var(--accent)] !text-white" onClick={() => setModal('export')}>
            <Download size={15} /> Export
          </button>
          <button className={`ui-icon-btn ml-1 ${prefs.rightOpen ? 'active' : ''}`} title="Cast & colors" onClick={() => setPrefs({ ...prefs, rightOpen: !prefs.rightOpen })}>
            <PanelRight size={17} />
          </button>
        </header>
      )}

      <div className="flex min-h-0 flex-1">
        {showLeft && (
          <aside className="w-64 flex-none border-r border-[var(--border)] bg-[var(--panel-2)]">
            <SceneNavigator
              scenes={scenes}
              currentScene={currentScene}
              sceneNumbers={script.settings.sceneNumbers}
              onToggleNumbers={(v) => updateSettings({ sceneNumbers: v })}
              onJump={(i) => scrollToBlock(scenes[i].index)}
              onMove={moveScene}
            />
          </aside>
        )}

        <main ref={scrollRef} className="thin-scroll relative min-w-0 flex-1 overflow-auto">
          <div className="flex justify-center px-6 py-10">
            <div className="paper" onMouseDown={(e) => {
              // Clicking the page margin focuses the editor.
              if (e.target === e.currentTarget) {
                e.preventDefault()
                editor?.commands.focus()
              }
            }}>
              <EditorContent editor={editor} />
            </div>
          </div>
          {editor && <FloatingToolbar editor={editor} />}
          {editor && <SuggestionMenu editor={editor} />}
        </main>

        {showRight && (
          <aside className="w-72 flex-none border-l border-[var(--border)] bg-[var(--panel-2)]">
            <CastPanel
              cast={cast}
              colors={script.cast}
              settings={script.settings}
              onColor={setCastColor}
              onSettings={updateSettings}
              onJump={(name) => {
                const c = cast.find((x) => x.name === name)
                if (c) scrollToBlock(c.firstBlock)
              }}
            />
          </aside>
        )}
      </div>

      {/* ---------- Status bar ---------- */}
      <footer
        className={`flex h-8 flex-none items-center gap-4 border-t border-[var(--border)] px-4 text-[12px] text-[var(--muted)] tabular-nums ${focusMode ? 'border-transparent bg-transparent opacity-0 transition-opacity hover:opacity-100' : 'bg-[var(--panel)]'}`}
      >
        <span>
          Page {currentPage} of {pageCount}
        </span>
        <span>~{pageCount} min</span>
        <span>{scenes.length} scenes</span>
        <span>{words.toLocaleString()} words</span>
        <span className="flex-1" />
        <span>{ELEMENT_LABELS[element]}</span>
        <span>{saved ? 'Saved on this device' : 'Saving…'}</span>
        {focusMode && (
          <button className="ui-btn !h-6" onClick={() => setFocusMode(false)}>
            Exit focus (Esc)
          </button>
        )}
      </footer>

      <input
        ref={fileInput}
        type="file"
        accept=".fountain,.spmd,.txt,text/plain"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) onImport(f)
          e.target.value = ''
        }}
      />

      {modal === 'title' && <TitlePageModal value={script.titlePage} onSave={(t) => updateScript({ titlePage: t })} onClose={() => setModal(null)} />}
      {modal === 'export' && <ExportModal settings={script.settings} onSettings={updateSettings} onPdf={onPdf} onFountain={onFountain} onClose={() => setModal(null)} />}
      {modal === 'help' && <HelpModal onClose={() => setModal(null)} />}

      {toast && (
        <div className="fixed bottom-12 left-1/2 z-[200] -translate-x-1/2 rounded-lg bg-[#1d1f23] px-4 py-2.5 text-[13px] text-white shadow-xl">{toast}</div>
      )}
    </div>
  )
}
