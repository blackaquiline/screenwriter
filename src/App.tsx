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
import { CloudButton } from './components/CloudButton'
import { setOpenScript } from './lib/cloud'
import {
  ChevronDown,
  BarChart3,
  ClipboardList,
  CloudUpload,
  History,
  MessageSquareText,
  Mic,
  Wrench,
  Download,
  FileText,
  Copy,
  Pencil,
  Settings,
  Focus,
  HelpCircle,
  LogIn,
  LogOut,
  Home,
  Users,
  UserCog,
  Moon,
  PanelLeft,
  PanelRight,
  Plus,
  Sun,
  Trash2,
  Upload,
  Coffee,
  Search,
  SpellCheck,
  ArrowUp,
  Bookmark,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { BeatBoard, orderByActs, syncCardsToScript, type BoardScene } from './components/BeatBoard'
import { BreakdownModal, breakdownCsv, buildBreakdown } from './components/BreakdownModal'
import { CastPanel } from './components/CastPanel'
import { CommentsMargin } from './components/CommentsMargin'
import { DraftsModal } from './components/DraftsModal'
import { DriveModal } from './components/DriveModal'
import { InsightsModal } from './components/InsightsModal'
import { TableRead } from './components/TableRead'
import { NotesPanel } from './components/NotesPanel'
import { STASH_MIME, StashPanel } from './components/StashPanel'
import { FloatingToolbar } from './components/FloatingToolbar'
import { EditorContextMenu } from './components/EditorContextMenu'
import { FindReplace } from './components/FindReplace'
import { SpellCheckPanel } from './components/SpellCheckPanel'
import { ThesaurusPanel } from './components/ThesaurusPanel'
import { spell } from './spell/engine'
import { SpellCheck as SpellCheckExtension } from './spell/plugin'
import { ExportModal, HelpModal, isMac, MOD } from './components/Modals'
import { stepZoom, ZoomControl, ZOOM_MAX, ZOOM_MIN } from './components/ZoomControl'
import { CoverDesigner } from './components/CoverDesigner'
import { coverFor } from './lib/cover'
import { Popover } from './components/Popover'
import { ScriptsHome } from './components/ScriptsHome'
import { DailyGoal, SprintTimer } from './components/Productivity'
import { SceneNavigator, type NavTab, type SceneItem } from './components/SceneNavigator'
import { SuggestionMenu } from './components/SuggestionMenu'
import { bridge, REFRESH_META } from './editor/bridge'
import { layoutKey } from './editor/decorations'
import { ScreenplayLayout } from './editor/decorations'
import { currentElement, ScreenplayBlock, ScreenplayKeymap } from './editor/ScreenplayBlock'
import { DUAL_LABEL, DUAL_SHORTCUT, inDualDialogue, toggleDualDialogue } from './editor/dual'
import { suggestionPlugin } from './editor/suggestions'
import { gotoMatch, ScreenplaySearch } from './editor/search'
import { blockBoundary, cutRange, insertBlocks, previewText, reorderScenes, sceneRanges } from './editor/sceneOps'
import { applyCastColors, blocksToJSON, detectCast, detectLocations, stripColors } from './lib/docModel'
import { renameCharacter, renameLocation } from './editor/rename'
import { exportFountain, importFountain } from './lib/fountain'
import { exportFdx, importFdx } from './lib/fdx'
import { loadPdf, pdfErrorMessage, preloadPdf } from './lib/pdfLoader'
import * as gdrive from './lib/gdrive'
import { listSnapshots, saveSnapshot } from './lib/snapshots'
import { BreakdownTag, CommentAnchor } from './editor/marks'
import { addMarker, Bookmarks, goToBookmark, LEFT_OFF_ID, listBookmarks, markerLink, parseMarkerHash, removeMarker, renameMarker, setLeftOff, suggestMarkerName } from './editor/bookmarks'
import { looksLikeScreenplay, parsePastedScreenplay } from './lib/pasteParser'
import { blockText } from './lib/layout'
import {
  createScript,
  dailyBaseline,
  deleteScript,
  listScripts,
  loadInitialScript,
  loadPrefs,
  loadScript,
  FREE_MODE,
  IS_ADMIN,
  ME,
  lastExported,
  markExported,
  normalizeScript,
  newId,
  savePrefs,
  saveOtherScript,
  saveScript,
  type Prefs,
  type Theme,
} from './lib/storage'
import { ELEMENT_LABELS, ELEMENT_ORDER, PAGE, defaultBoard, uid, type BeatBoard as Board, type CastColor, type ElementType, type Script, type ScriptSettings, type CommentThread, type StashItem, type StoryNotes } from './lib/types'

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
  // A marker link (#marker=<script>.<marker>) opens that script; otherwise the last one.
  const [script, setScript] = useState<Script>(() => {
    const h = parseMarkerHash(location.hash)
    return (h && loadScript(h.scriptId)) || loadInitialScript()
  })
  const [prefs, setPrefs] = useState<Prefs>(() => {
    const p = loadPrefs()
    // Small screens start with the sidebars tucked away.
    if (window.innerWidth < 1100) return { ...p, leftOpen: false, rightOpen: false }
    // The Script view always opens with the Navigator and Cast/Notes panels showing.
    return p.view === 'script' ? { ...p, leftOpen: true, rightOpen: true } : p
  })
  const [focusMode, setFocusMode] = useState(false)
  const [modal, setModal] = useState<'title' | 'export' | 'help' | 'drafts' | 'insights' | 'breakdown' | 'drive' | 'home' | null>(null)
  const [tableRead, setTableRead] = useState(false)
  const [find, setFind] = useState<{ replace: boolean; key: number } | null>(null)
  const [spellOpen, setSpellOpen] = useState(false)
  const openFind = useCallback((replace: boolean) => {
    setSpellOpen(false)
    setFind((f) => ({ replace: replace || !!f?.replace, key: (f?.key ?? 0) + 1 }))
  }, [])
  const [activeComment, setActiveComment] = useState<string | null>(null)
  const [showResolved, setShowResolved] = useState(false)
  const [hideTags, setHideTags] = useState(false)
  const paperRef = useRef<HTMLDivElement>(null)
  const commentClickRef = useRef<((id: string | null) => void) | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [saved, setSaved] = useState(true)
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const [settingsFor, setSettingsFor] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null)
  const [tick, setTick] = useState(0)
  const refreshScriptList = useCallback(() => setTick((t) => t + 1), [])
  useEffect(() => setOpenScript(script.id), [script.id])
  const scriptRef = useRef(script)
  /** True while there is typing that the autosave hasn't written yet. */
  const unsavedRef = useRef(false)
  scriptRef.current = script
  const fileInput = useRef<HTMLInputElement>(null)
  const pasteToastRef = useRef<((n: number) => void) | null>(null)
  const stashDropRef = useRef<((id: string, pos: number) => void) | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  /* Page zoom. Only the script page scales; the app UI and PDF export are untouched. */
  const [pageAreaWidth, setPageAreaWidth] = useState(0)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const measure = () => el.clientWidth && setPageAreaWidth(el.clientWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const commentsShown = !focusMode && (script.comments ?? []).some((t) => showResolved || !t.resolved)
  // Paper is 8.5in (816px); the page area has 24px padding each side, plus the comments column when it shows.
  const fitZoom = pageAreaWidth ? Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, (pageAreaWidth - 48 - (commentsShown ? 264 + 16 : 0)) / 816)) * 100) / 100 : 1
  const zoom = prefs.zoom === 'fit' ? fitZoom : Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number(prefs.zoom) || 1))
  const setZoom = useCallback((z: number | 'fit') => setPrefs((p) => ({ ...p, zoom: z })), [])
  // Keep the same spot of the script in view when the zoom changes.
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  const lastZoom = useRef(zoom)
  useLayoutEffect(() => {
    const el = scrollRef.current
    const prev = lastZoom.current
    lastZoom.current = zoom
    if (!el || prev === zoom) return
    const mid = el.scrollTop + el.clientHeight / 2
    el.scrollTop = Math.max(0, mid * (zoom / prev) - el.clientHeight / 2)
  }, [zoom])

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
        ScreenplaySearch,
        SpellCheckExtension,
        ScreenplayLayout,
        BreakdownTag,
        CommentAnchor,
        Bookmarks,
      ],
      content: script.content as object,
      autofocus: 'end',
      editorProps: {
        attributes: { 'aria-label': 'Screenplay editor' },
        // Pasting screenplay text from other apps keeps scenes, cues, parentheticals and dialogue.
        handlePaste: (view, event) => {
          const data = event.clipboardData
          if (!data) return false
          const html = data.getData('text/html')
          if (html.includes('data-type=')) return false // copied from this app: keep as is
          const text = data.getData('text/plain')
          if (!text.includes('\n') || !looksLikeScreenplay(text)) return false
          const blocks = parsePastedScreenplay(text)
          if (!blocks.length) return false
          event.preventDefault()
          const { state } = view
          const json = blocksToJSON(blocks).content as unknown[]
          const nodes = json.map((j) => state.schema.nodeFromJSON(j))
          const { $from } = state.selection
          let tr = state.tr
          if (!state.selection.empty) tr = tr.deleteSelection()
          const $pos = tr.doc.resolve(tr.mapping.map($from.pos))
          const blockNode = $pos.depth >= 1 ? $pos.node(1) : null
          if (blockNode && blockNode.content.size === 0) {
            tr = tr.replaceWith($pos.before(1), $pos.after(1), nodes)
          } else {
            tr = tr.insert($pos.depth >= 1 ? $pos.after(1) : $pos.pos, nodes)
          }
          view.dispatch(tr.setMeta('ensureSceneIds', true).scrollIntoView())
          pasteToastRef.current?.(blocks.length)
          return true
        },
        handleClick: (view, pos) => {
          const $pos = view.state.doc.resolve(pos)
          const mark = [...($pos.marks() ?? []), ...($pos.nodeAfter?.marks ?? [])].find((m) => m.type.name === 'commentAnchor')
          commentClickRef.current?.(mark ? (mark.attrs.id as string) : null)
          return false
        },
        handleDrop: (view, event) => {
          const id = event.dataTransfer?.getData(STASH_MIME)
          if (!id) return false
          event.preventDefault()
          const at = view.posAtCoords({ left: event.clientX, top: event.clientY })
          stashDropRef.current?.(id, at ? at.pos : view.state.doc.content.size)
          return true
        },
      },
    },
    [script.id],
  )

  // Give every scene heading a stable id as soon as the script opens.
  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta('ensureSceneIds', true).setMeta('addToHistory', false))
  }, [editor])

  /* ---------- Left-off mark and markers ---------- */
  // When a script opens (including after a refresh), go to a linked marker, else to where the user left off.
  const pendingMarker = useRef<string | null>(parseMarkerHash(location.hash)?.markerId ?? null)
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    let raf = 0
    // Wait a frame so the page layout (page breaks) is in place before scrolling.
    const t = setTimeout(() => {
      raf = requestAnimationFrame(() => {
        if (editor.isDestroyed) return
        const linked = pendingMarker.current
        pendingMarker.current = null
        if (linked && goToBookmark(editor, linked, 'auto')) {
          history.replaceState(null, '', location.pathname + location.search)
          return
        }
        goToBookmark(editor, LEFT_OFF_ID, 'auto')
      })
    }, 30)
    return () => {
      clearTimeout(t)
      cancelAnimationFrame(raf)
    }
  }, [editor])
  const [navTab, setNavTab] = useState<NavTab>('scenes')
  const [editingMarker, setEditingMarker] = useState<string | null>(null)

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
      unsavedRef.current = true
      setSaved(false)
      clearTimeout(t)
      t = setTimeout(() => {
        const next = { ...scriptRef.current, content: editor.getJSON(), updatedAt: Date.now() }
        scriptRef.current = next
        saveScript(next)
        unsavedRef.current = false
        setScript(next)
        setSaved(true)
      }, 1500)
    }
    editor.on('update', onUpdate)
    return () => {
      editor.off('update', onUpdate)
      clearTimeout(t)
      // Flush unsaved typing on script switch / unmount.
      if (unsavedRef.current && !editor.isDestroyed) saveScript({ ...scriptRef.current, content: editor.getJSON(), updatedAt: Date.now() })
      unsavedRef.current = false
    }
  }, [editor])

  // Free version: warn before leaving if the latest changes were never downloaded.
  useEffect(() => {
    if (!FREE_MODE) return
    const warn = (e: BeforeUnloadEvent) => {
      if (scriptRef.current.updatedAt > lastExported(scriptRef.current.id) + 1000) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])

  useEffect(() => {
    const flush = () => unsavedRef.current && editor && !editor.isDestroyed && saveScript({ ...scriptRef.current, content: editor.getJSON(), updatedAt: Date.now() })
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

  // Words and grammar issues the writer chose to ignore in this script.
  spell.setIgnored(script.spellIgnore ?? [])
  const ignoreIssue = useCallback(
    (key: string) => {
      const list = scriptRef.current.spellIgnore ?? []
      if (!list.includes(key)) updateScript({ spellIgnore: [...list, key] })
    },
    [updateScript],
  )
  const openSpelling = useCallback(() => {
    setFind(null)
    setSpellOpen(true)
  }, [])

  const updateSettings = useCallback((s: Partial<ScriptSettings>) => updateScript({ settings: { ...scriptRef.current.settings, ...s } }), [updateScript])
  const setCastColor = useCallback(
    (name: string, c: CastColor) => {
      const cast = { ...scriptRef.current.cast }
      if (!c.color && !c.bg && !c.emoji) delete cast[name]
      else cast[name] = { ...(c.color && { color: c.color }), ...(c.bg && { bg: c.bg }), ...(c.emoji && { emoji: c.emoji }) }
      updateScript({ cast, settings: { ...scriptRef.current.settings, autoColor: true } })
    },
    [updateScript],
  )
  /**
   * Change several characters' colors or emoji at once. Only the keys present in
   * `patch` change; a key set to undefined clears that setting.
   */
  const setCastColors = useCallback(
    (names: string[], patch: Partial<CastColor>) => {
      const cast = { ...scriptRef.current.cast }
      for (const name of names) {
        const c = { ...cast[name], ...patch }
        if (!c.color && !c.bg && !c.emoji) delete cast[name]
        else cast[name] = { ...(c.color && { color: c.color }), ...(c.bg && { bg: c.bg }), ...(c.emoji && { emoji: c.emoji }) }
      }
      updateScript({ cast, settings: { ...scriptRef.current.settings, autoColor: true } })
    },
    [updateScript],
  )

  /**
   * Rename a character in the script and carry their colors, emoji, place in the custom
   * order, table read voice and character note over to the new name. The script edit is
   * one undo step. The old name's settings are kept, so undoing brings the old name back
   * with its colors.
   */
  const renameCast = useCallback(
    (oldName: string, newName: string) => {
      if (!editor || editor.isDestroyed) return
      const next = newName.trim().replace(/\s+/g, ' ').toUpperCase()
      const n = renameCharacter(editor.view, oldName, newName)
      if (!n) return
      const cur = scriptRef.current
      const cast = { ...cur.cast }
      if (cast[oldName] && !cast[next]) cast[next] = { ...cast[oldName] }
      const castOrder = cur.castOrder?.includes(oldName) && !cur.castOrder.includes(next) ? cur.castOrder.flatMap((x) => (x === oldName ? [next, x] : [x])) : cur.castOrder
      const voices = cur.voices?.[oldName] && !cur.voices[next] ? { ...cur.voices, [next]: cur.voices[oldName] } : cur.voices
      const notes = renameNoteTitles(cur.notes, 'characters', oldName, newName)
      // The new name joins the old name's group, unless it is already in one.
      const inGroup = (x: string) => cur.castGroups?.some((g) => g.members.includes(x))
      const castGroups =
        inGroup(oldName) && !inGroup(next)
          ? cur.castGroups!.map((g) => (g.members.includes(oldName) ? { ...g, members: g.members.flatMap((x) => (x === oldName ? [next, x] : [x])) } : g))
          : cur.castGroups
      updateScript({ cast, castOrder, castGroups, voices, notes })
      showToast(`Renamed ${oldName} to ${next} in ${n} ${n === 1 ? 'place' : 'places'}. ${MOD}+Z to undo.`)
    },
    [editor, updateScript, showToast],
  )

  const renameLoc = useCallback(
    (oldName: string, newName: string) => {
      if (!editor || editor.isDestroyed) return
      const n = renameLocation(editor.view, oldName, newName)
      if (!n) return
      const notes = renameNoteTitles(scriptRef.current.notes, 'locations', oldName, newName)
      if (notes !== scriptRef.current.notes) updateScript({ notes })
      showToast(`Renamed ${oldName} to ${newName.trim().toUpperCase()} in ${n} ${n === 1 ? 'scene' : 'scenes'}. ${MOD}+Z to undo.`)
    },
    [editor, updateScript, showToast],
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
  const dualHere = !!editor && !editor.isDestroyed && inDualDialogue(editor)
  const elementLabel = dualHere ? DUAL_LABEL : ELEMENT_LABELS[element]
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
      const board = scriptRef.current.board
      if (board) {
        const order = sceneRanges(editor.state.doc).map((r) => r.sid!).filter(Boolean)
        updateScript({ board: { ...board, cards: syncCardsToScript(board.cards, order) } })
      }
      showToast(`Moved scene ${from + 1} to position ${to > from ? to : to + 1}`)
    },
    [editor, scenes, positions, showToast, updateScript],
  )

  /* ---------- Beat Board ---------- */
  const board: Board = script.board ?? defaultBoard()
  const boardScenes: BoardScene[] = useMemo(() => {
    if (!editor || editor.isDestroyed) return []
    return scenes
      .map((s) => ({ sid: editor.state.doc.child(s.index)?.attrs.sid as string, number: s.number, heading: s.heading, page: s.page }))
      .filter((s) => s.sid)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scenes, editor])

  const jumpToSceneId = useCallback(
    (sid: string) => {
      const sc = boardScenes.find((s) => s.sid === sid)
      const item = sc && scenes[sc.number - 1]
      if (!item) return
      if (prefs.view === 'board') setPrefs((p) => ({ ...p, view: 'split' }))
      setTimeout(() => scrollToBlock(item.index), 30)
    },
    [boardScenes, scenes, prefs.view, scrollToBlock],
  )

  const changeBoard = useCallback(
    (next: Board, movedLinked?: boolean) => {
      updateScript({ board: next })
      if (movedLinked && next.syncOrder && editor) {
        const order = orderByActs(next.cards, next.acts.map((a) => a.id))
          .map((c) => c.sceneId)
          .filter((x): x is string => !!x)
        if (reorderScenes(editor, order)) showToast('Scenes reordered to match the board')
      }
    },
    [updateScript, editor, showToast],
  )

  const createCardsFromScenes = useCallback(() => {
    const b = scriptRef.current.board ?? defaultBoard()
    const linked = new Set(b.cards.map((c) => c.sceneId))
    let cards = [...b.cards]
    let lastAct = b.acts[0].id
    for (const s of boardScenes) {
      if (!s.heading.trim()) continue
      const existing = cards.find((c) => c.sceneId === s.sid)
      if (existing) {
        lastAct = existing.actId
        continue
      }
      if (linked.has(s.sid)) continue
      const card = { id: uid(), actId: lastAct, title: s.heading || 'Untitled scene', synopsis: '', storylineId: b.storylines[0]?.id, sceneId: s.sid }
      // Place it right after the card of the previous scene, if there is one.
      const prevIdx = cards.map((c) => c.actId).lastIndexOf(lastAct)
      cards.splice(prevIdx + 1, 0, card)
    }
    cards = orderByActs(cards, b.acts.map((a) => a.id))
    updateScript({ board: { ...b, cards } })
    showToast('Cards created from scenes')
  }, [boardScenes, updateScript, showToast])

  /** Right-click "Add beat": a Beat Board card for the scene around this paragraph. */
  const addBeat = useCallback(
    (blockIndex: number) => {
      if (!editor) return
      const doc = editor.state.doc
      let heading: { sid?: string; text: string } | null = null
      for (let i = Math.min(blockIndex, doc.childCount - 1); i >= 0; i--) {
        const n = doc.child(i)
        if (n.attrs.type === 'scene') {
          heading = { sid: (n.attrs.sid as string) ?? undefined, text: n.textContent.trim() }
          break
        }
      }
      const b = scriptRef.current.board ?? defaultBoard()
      const existing = heading?.sid ? b.cards.find((c) => c.sceneId === heading.sid) : undefined
      if (existing) {
        showToast(`"${existing.title || 'This scene'}" already has a beat card`)
        return
      }
      // Same act as the card of the closest earlier scene that has one, else the first act.
      const order = sceneRanges(doc).map((r) => r.sid)
      const here = heading?.sid ? order.indexOf(heading.sid) : -1
      let actId = b.acts[0].id
      for (let i = here - 1; i >= 0; i--) {
        const c = b.cards.find((x) => x.sceneId === order[i])
        if (c) {
          actId = c.actId
          break
        }
      }
      const para = doc.child(Math.min(blockIndex, doc.childCount - 1)).textContent.trim()
      const title = heading?.text || para.slice(0, 60) || 'New beat'
      const card = { id: uid(), actId, title, synopsis: heading && para !== heading.text ? para.slice(0, 200) : '', storylineId: b.storylines[0]?.id, sceneId: heading?.sid }
      const lastInAct = b.cards.map((c) => c.actId).lastIndexOf(actId)
      const cards = [...b.cards]
      cards.splice(lastInAct + 1, 0, card)
      updateScript({ board: { ...b, cards: orderByActs(cards, b.acts.map((a) => a.id)) } })
      showToast(`Added a beat card to ${b.acts.find((a) => a.id === actId)?.title ?? 'the Beat Board'}`)
    },
    [editor, updateScript, showToast],
  )

  /* ---------- Stash ---------- */
  const stash: StashItem[] = script.stash ?? []
  const addToStash = useCallback(
    (content: unknown[], title: string) => {
      const item: StashItem = { id: uid(), title: title.slice(0, 60), content, createdAt: Date.now() }
      updateScript({ stash: [item, ...(scriptRef.current.stash ?? [])] })
      setPrefs((p) => ({ ...p, rightOpen: true, rightTab: 'stash' }))
      showToast('Moved to the Stash')
    },
    [updateScript, showToast],
  )

  const stashSelection = useCallback(() => {
    if (!editor) return
    const { from, to, empty } = editor.state.selection
    if (empty) return
    const content = cutRange(editor, from, to)
    addToStash(content, previewText(content, 40))
  }, [editor, addToStash])

  const stashScene = useCallback(
    (sceneIdx: number) => {
      if (!editor) return
      const r = sceneRanges(editor.state.doc)[sceneIdx]
      if (!r) return
      const content = cutRange(editor, r.from, r.to)
      addToStash(content, r.heading || 'Untitled scene')
    },
    [editor, addToStash],
  )

  const restoreStash = useCallback(
    (id: string, pos?: number) => {
      if (!editor) return
      const item = (scriptRef.current.stash ?? []).find((x) => x.id === id)
      if (!item) return
      const doc = editor.state.doc
      const target = pos ?? editor.state.selection.to
      let at = blockBoundary(doc, target, pos === undefined)
      // A stashed scene goes back between scenes, never inside one.
      if ((item.content[0] as { attrs?: { type?: string } })?.attrs?.type === 'scene') {
        const ranges = sceneRanges(doc)
        const r = ranges.find((x) => target >= x.from && target < x.to)
        if (r) {
          const onHeading = target <= r.from + doc.nodeAt(r.from)!.nodeSize
          at = onHeading && pos !== undefined ? r.from : r.to
        }
      }
      insertBlocks(editor, item.content, at)
      updateScript({ stash: (scriptRef.current.stash ?? []).filter((x) => x.id !== id) })
      showToast(`Put "${item.title || 'snippet'}" back in the script`)
    },
    [editor, updateScript, showToast],
  )
  stashDropRef.current = restoreStash
  pasteToastRef.current = (n) => showToast(`Pasted ${n} screenplay elements with their formatting`)

  /* ---------- Notes ---------- */
  const locationList = useMemo(() => detectLocations(blocks), [blocks])
  const locations = useMemo(() => locationList.map((l) => l.name), [locationList])

  /* ---------- Comments ---------- */
  const threads: CommentThread[] = script.comments ?? []
  const deleteThread = useCallback(
    (id: string) => {
      editor?.commands.removeCommentAnchor(id)
      updateScript({ comments: (scriptRef.current.comments ?? []).filter((t) => t.id !== id) })
      setActiveComment((a) => (a === id ? null : a))
    },
    [editor, updateScript],
  )
  const activateComment = useCallback(
    (id: string | null) => {
      setActiveComment((prev) => {
        // A thread that never got a message is dropped when you move away from it.
        if (prev && prev !== id) {
          const t = (scriptRef.current.comments ?? []).find((x) => x.id === prev)
          if (t && t.messages.length === 0) setTimeout(() => deleteThread(prev), 0)
        }
        return id
      })
    },
    [deleteThread],
  )
  commentClickRef.current = (id) => {
    if (id || activeComment) activateComment(id)
  }
  const addComment = useCallback(() => {
    if (!editor) return
    const { from, to, empty } = editor.state.selection
    if (empty) return
    const id = uid()
    const quote = editor.state.doc.textBetween(from, to, ' ').slice(0, 80)
    editor.chain().setCommentAnchor(id).setTextSelection(to).run()
    updateScript({ comments: [...(scriptRef.current.comments ?? []), { id, quote, createdAt: Date.now(), resolved: false, messages: [] }] })
    activateComment(id)
  }, [editor, updateScript, activateComment])

  /* ---------- Drafts ---------- */
  const getContent = useCallback(() => (editor ? (editor.getJSON() as { content?: unknown[] }) : { content: [] }), [editor])
  const restoreLine = useCallback(
    (node: unknown, afterIndex: number) => {
      if (!editor) return
      const doc = editor.state.doc
      let pos = 0
      if (afterIndex >= 0) {
        const i = Math.min(afterIndex, doc.childCount - 1)
        let p = 0
        for (let k = 0; k <= i; k++) p += doc.child(k).nodeSize
        pos = p
      }
      insertBlocks(editor, [node], pos)
      showToast('Line restored')
    },
    [editor, showToast],
  )
  const restoreDraft = useCallback(
    async (content: unknown) => {
      if (!editor) return
      await saveSnapshot({ id: uid(), scriptId: scriptRef.current.id, name: 'Before restoring a draft', createdAt: Date.now(), content: editor.getJSON(), pages: pageCount, auto: true })
      editor.commands.setContent(content as object)
      editor.view.dispatch(editor.state.tr.setMeta('ensureSceneIds', true))
      showToast('Draft restored. Your previous version was saved as a snapshot.')
    },
    [editor, pageCount, showToast],
  )
  // One automatic snapshot per script per day, the first time it is opened.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const id = scriptRef.current.id
    const today = new Date().toDateString()
    listSnapshots(id)
      .then((snaps) => {
        if (snaps.some((x) => x.auto && new Date(x.createdAt).toDateString() === today)) return
        const pg = layoutKey.getState(editor.state)?.pagination.pages.length ?? 1
        return saveSnapshot({ id: uid(), scriptId: id, name: `Start of ${new Date().toLocaleDateString()}`, createdAt: Date.now(), content: editor.getJSON(), pages: pg, auto: true })
      })
      .catch(() => {})
  }, [editor])

  /* ---------- Google Drive ---------- */
  const backupToDrive = useCallback(async () => {
    const current = { ...scriptRef.current, content: editor?.getJSON() ?? scriptRef.current.content }
    const ids = await gdrive.backup(current.titlePage.title, JSON.stringify({ app: 'screenwriter', version: 1, script: current }), exportFountain(blocks, current.titlePage, current.settings.sceneNumbers), current.drive ?? {})
    updateScript({ drive: ids })
    showToast('Backed up to Google Drive')
  }, [editor, blocks, updateScript, showToast])
  const restoreFromDrive = useCallback(
    (raw: string) => {
      const data = JSON.parse(raw) as { script?: Script }
      if (!data.script) throw new Error('That file is not a WP Screenwriter backup.')
      const s = normalizeScript({ ...data.script, id: newId(), drive: undefined, updatedAt: Date.now() })
      s.titlePage = { ...s.titlePage, title: `${s.titlePage.title || 'Untitled'} (from Drive)` }
      saveScript(s)
      setScript(s)
      setModal(null)
      showToast('Backup opened as a new script')
    },
    [showToast],
  )

  const renameScript = (id: string, title: string) => {
    const t = title.trim()
    if (id === scriptRef.current.id) updateScript({ titlePage: { ...scriptRef.current.titlePage, title: t } })
    else {
      const s = loadScript(id)
      if (s) saveOtherScript({ ...s, titlePage: { ...s.titlePage, title: t }, updatedAt: Date.now() })
    }
    setTick((n) => n + 1)
  }

  const switchScript = (s: Script) => {
    setScript(s)
    saveScript(s)
  }

  // Following a marker link while the app is open: open its script if needed, then jump.
  useEffect(() => {
    const onHash = () => {
      const h = parseMarkerHash(location.hash)
      if (!h) return
      if (h.scriptId === scriptRef.current.id) {
        if (editor && !editor.isDestroyed && goToBookmark(editor, h.markerId)) history.replaceState(null, '', location.pathname + location.search)
        else showToast('That marker is no longer in this script')
        return
      }
      const s = loadScript(h.scriptId)
      if (!s) return showToast("That marker's script isn't on this device")
      pendingMarker.current = h.markerId
      setScript(s)
      saveScript(s)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [editor, showToast])

  const liveDoc = editor && !editor.isDestroyed ? editor.state.doc : null
  const bookmarks = useMemo(() => (liveDoc ? listBookmarks(liveDoc) : []), [liveDoc])
  const leftOffMark = bookmarks.find((b) => b.kind === 'leftOff')
  const markLeftOff = () => {
    if (!editor) return
    setLeftOff(editor)
    showToast('Marked where you left off. The script opens here next time.')
  }
  const addMarkerAt = (blockPos?: number) => {
    if (!editor) return
    const at = blockPos === undefined ? undefined : blockPos + 1
    const id = addMarker(editor, suggestMarkerName(editor, at), at)
    if (!id) return
    setPrefs((p) => ({ ...p, leftOpen: true }))
    setNavTab('markers')
    setEditingMarker(id)
  }
  const copyMarkerLink = (id: string) => {
    const url = markerLink(script.id, id)
    navigator.clipboard?.writeText(url).then(
      () => showToast('Link copied. Opening it in this browser jumps to the marker.'),
      () => showToast(url),
    )
  }

  const onImport = async (file: File) => {
    const text = await file.text()
    let parsed: { titlePage: Partial<Script['titlePage']>; blocks: ReturnType<typeof importFountain>['blocks'] }
    try {
      parsed = /\.fdx$/i.test(file.name) || text.trimStart().startsWith('<?xml') ? importFdx(text) : importFountain(text)
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not read that file')
      return
    }
    const { titlePage, blocks: imported } = parsed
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

  // Load the PDF writer in the background so Download PDF still works after a deploy.
  useEffect(() => preloadPdf(), [])

  const onPdf = async (includeTitle: boolean) => {
    try {
      const { buildPdf } = await loadPdf()
      const blob = await buildPdf(exportBlocks(), {
        titlePage: script.titlePage,
        cover: script.cover ? coverFor(script) : undefined,
        includeTitlePage: includeTitle,
        sceneNumbers: script.settings.sceneNumbers,
        clean: script.settings.exportClean,
        boldSceneHeadings: !!script.settings.boldSceneHeadings,
      })
      await download(`${safeName(script.titlePage.title)}.pdf`, blob)
      markExported(script.id)
      setModal(null)
    } catch (e) {
      console.error('PDF export failed', e)
      showToast(pdfErrorMessage(e))
    }
  }

  const onFdx = () => {
    const text = exportFdx(blocks, script.titlePage, script.settings.sceneNumbers)
    download(`${safeName(script.titlePage.title)}.fdx`, new Blob([text], { type: 'application/xml' }))
    markExported(script.id)
    setModal(null)
  }

  const onFountain = () => {
    const text = exportFountain(blocks, script.titlePage, script.settings.sceneNumbers)
    download(`${safeName(script.titlePage.title)}.fountain`, new Blob([text], { type: 'text/plain;charset=utf-8' }))
    markExported(script.id)
    setModal(null)
  }

  // Global shortcuts: focus mode, find and replace.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      const k = e.key.toLowerCase()
      if (mod && e.shiftKey && k === 'f') {
        e.preventDefault()
        setFocusMode((f) => !f)
      } else if (mod && !e.altKey && !modal && ['Equal', 'NumpadAdd', 'Minus', 'NumpadSubtract', 'Digit0', 'Numpad0'].includes(e.code)) {
        // Zoom the page, not the browser.
        e.preventDefault()
        if (e.code === 'Digit0' || e.code === 'Numpad0') setZoom(1)
        else setZoom(stepZoom(zoomRef.current, e.code === 'Minus' || e.code === 'NumpadSubtract' ? -1 : 1))
      } else if (mod && !e.shiftKey && !e.altKey && k === 'f' && !modal) {
        e.preventDefault()
        openFind(false)
      } else if (!modal && ((mod && e.shiftKey && k === 'h') || (e.ctrlKey && !e.metaKey && !e.shiftKey && k === 'h' && !isMac))) {
        e.preventDefault()
        openFind(true)
      } else if (e.key === 'F7' && !modal && editor) {
        e.preventDefault()
        openSpelling()
      } else if (find && editor && ((mod && k === 'g') || e.key === 'F3')) {
        e.preventDefault()
        gotoMatch(editor.view, e.shiftKey ? -1 : 1)
      } else if (mod && e.altKey && !e.shiftKey && e.code === 'KeyM' && !modal && editor?.isFocused) {
        e.preventDefault()
        addComment()
      } else if (e.key === 'Escape' && find && !modal && !e.defaultPrevented) {
        setFind(null)
        editor?.view.focus()
      } else if (e.key === 'Escape' && focusMode && !modal) {
        setFocusMode(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focusMode, modal, find, editor, openFind, addComment, openSpelling, setZoom])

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
              // Inverse of the current theme (dark on light, light on dark) so the scripts menu stands out.
              <span className="ui-btn max-w-[280px] !bg-[var(--text)] font-semibold !text-[var(--panel)] shadow-sm hover:opacity-85">
                <FileText size={15} className="flex-none opacity-70" />
                <span className="truncate">{script.titlePage.title || 'Untitled'}</span>
                <ChevronDown size={14} className="flex-none opacity-70" />
              </span>
            )}
          >
            {(close) => (
              <div>
                <button
                  className="ui-menu-item"
                  onClick={() => {
                    setModal('home')
                    close()
                  }}
                >
                  <span className="flex items-center gap-2">
                    <Home size={14} /> Scripts home
                  </span>
                  <span className="text-[11px] text-[var(--faint)]">pages, export, delete</span>
                </button>
                <div className="my-1 h-px bg-[var(--border)]" />
                <div className="px-2.5 pt-1 pb-1 text-[11px] font-semibold text-[var(--muted)] uppercase">Scripts</div>
                <div className="thin-scroll max-h-80 overflow-y-auto">
                  {listScripts().map((m) => (
                    <div key={m.id}>
                    <div className={`ui-menu-item group ${m.id === script.id ? 'selected' : ''}`}>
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
                      <button
                        className={`ui-icon-btn !h-6 !w-6 ${settingsFor === m.id ? 'active opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
                        title="Script settings"
                        onClick={() => {
                          setPendingDelete(null)
                          setRenaming(null)
                          setSettingsFor((v) => (v === m.id ? null : m.id))
                        }}
                      >
                        <Settings size={13} />
                      </button>
                      {(m.id !== script.id || !FREE_MODE) && (
                        <button
                          className={`ui-icon-btn !h-6 ${pendingDelete === m.id ? '!w-auto px-1.5 opacity-100' : '!w-6 opacity-0 group-hover:opacity-100'}`}
                          title="Delete script (click twice)"
                          onClick={() => {
                            if (pendingDelete === m.id) {
                              deleteScript(m.id)
                              setPendingDelete(null)
                              setTick((t) => t + 1)
                              if (m.id === script.id) {
                                // Deleted the open script: open the next one, or a blank page if none are left.
                                const next = listScripts()[0]
                                switchScript((next && loadScript(next.id)) || createScript('blank'))
                                close()
                              }
                            } else setPendingDelete(m.id)
                          }}
                        >
                          {pendingDelete === m.id ? <span className="text-[11px] font-semibold text-[#e5484d]">Delete?</span> : <Trash2 size={13} />}
                        </button>
                      )}
                    </div>
                    {settingsFor === m.id && (
                      <div className="mx-1 mb-1 rounded-md border border-[var(--border)] bg-[var(--panel-2)] p-1">
                        {renaming?.id === m.id ? (
                          <form
                            className="flex gap-1 p-1"
                            onSubmit={(e) => {
                              e.preventDefault()
                              renameScript(m.id, renaming.title)
                              setRenaming(null)
                            }}
                          >
                            <input
                              autoFocus
                              className="ui-input min-w-0 flex-1"
                              value={renaming.title}
                              onChange={(e) => setRenaming({ id: m.id, title: e.target.value })}
                              onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setRenaming(null))}
                              aria-label="Script title"
                            />
                            <button className="ui-btn !h-7 !bg-[var(--accent)] !text-white" type="submit">
                              Save
                            </button>
                          </form>
                        ) : (
                          <button className="ui-menu-item" onClick={() => setRenaming({ id: m.id, title: m.title === 'Untitled' ? '' : m.title })}>
                            <span className="flex items-center gap-2">
                              <Pencil size={13} /> Rename
                            </span>
                          </button>
                        )}
                        <button
                          className="ui-menu-item"
                          onClick={() => {
                            if (m.id !== script.id) {
                              const s = loadScript(m.id)
                              if (s) switchScript(s)
                            }
                            setSettingsFor(null)
                            setModal('title')
                            close()
                          }}
                        >
                          <span className="flex items-center gap-2">
                            <FileText size={13} /> Edit cover page…
                          </span>
                        </button>
                        <button
                          className="ui-menu-item"
                          onClick={() => {
                            const s = m.id === script.id ? { ...scriptRef.current, content: editor?.getJSON() ?? scriptRef.current.content } : loadScript(m.id)
                            if (!s) return
                            const copy = normalizeScript({ ...s, id: newId(), drive: undefined, updatedAt: Date.now() })
                            copy.titlePage = { ...copy.titlePage, title: `${s.titlePage.title || 'Untitled'} (copy)` }
                            setSettingsFor(null)
                            switchScript(copy)
                            close()
                            showToast('Duplicated')
                          }}
                        >
                          <span className="flex items-center gap-2">
                            <Copy size={13} /> Duplicate
                          </span>
                        </button>
                      </div>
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
                    <Upload size={14} /> Import .fdx or .fountain…
                  </span>
                </button>
                {window.self === window.top && (
                  <>
                    <div className="my-1 h-px bg-[var(--border)]" />
                    <a className="ui-menu-item" href={FREE_MODE ? '/login' : '/logout'}>
                      <span className="flex items-center gap-2">
                        <LogOut size={14} /> {FREE_MODE ? 'Sign in' : ME ? `Sign out (${ME.name})` : 'Sign out'}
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
                {elementLabel}
                <ChevronDown size={14} className="text-[var(--muted)]" />
              </span>
            )}
          >
            {(close) => (
              <>
                {ELEMENT_ORDER.map((t, i) => (
                  <button
                    key={t}
                    className={`ui-menu-item ${t === element && !dualHere ? 'selected' : ''}`}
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
                ))}
                <button
                  className={`ui-menu-item ${dualHere ? 'selected' : ''}`}
                  title={dualHere ? 'Turn back into two speeches, one after the other' : 'Two characters speaking at the same time, side by side'}
                  onClick={() => {
                    if (editor) {
                      editor.commands.focus()
                      toggleDualDialogue(editor)
                    }
                    close()
                  }}
                >
                  {DUAL_LABEL}
                  <span className="kbd">
                    {MOD}+{DUAL_SHORTCUT}
                  </span>
                </button>
              </>
            )}
          </Popover>

          <div className="flex-1" />

          <div className="mr-2 flex rounded-lg bg-[var(--hover)] p-0.5" role="tablist" aria-label="View">
            {(['script', 'split', 'board'] as const).map((v) => (
              <button
                key={v}
                className={`rounded-md px-2.5 py-1 text-[12.5px] font-medium whitespace-nowrap ${prefs.view === v ? 'bg-[var(--panel)] shadow-sm' : 'text-[var(--muted)] hover:text-[var(--text)]'}`}
                onClick={() => setPrefs({ ...prefs, view: v, ...(v === 'split' ? { leftOpen: false, rightOpen: false } : v === 'script' ? { leftOpen: true, rightOpen: true } : {}) })}
              >
                {v === 'script' ? 'Script' : v === 'split' ? 'Split' : 'Beat Board'}
              </button>
            ))}
          </div>

          <Popover
            align="right"
            className="w-64"
            title="Tools"
            trigger={() => (
              <span className="ui-btn">
                <Wrench size={15} /> Tools
              </span>
            )}
          >
            {(close) => {
              const item = (icon: React.ReactNode, label: string, onClick: () => void, hint?: string) => (
                <button
                  className="ui-menu-item"
                  onClick={() => {
                    onClick()
                    close()
                  }}
                >
                  <span className="flex items-center gap-2">
                    {icon} {label}
                  </span>
                  {hint && <span className="kbd">{hint}</span>}
                </button>
              )
              return (
                <div>
                  {item(<Search size={14} />, 'Find and replace…', () => openFind(true), isMac ? '⌘⇧H' : 'Ctrl+H')}
                  {item(<SpellCheck size={14} />, 'Spelling and grammar…', openSpelling, 'F7')}
                  {item(<FileText size={14} />, 'Edit cover page…', () => setModal('title'))}
                  {item(<History size={14} />, 'Drafts & snapshots…', () => setModal('drafts'))}
                  {item(<BarChart3 size={14} />, 'Script insights…', () => setModal('insights'))}
                  {item(<ClipboardList size={14} />, 'Scene breakdown…', () => setModal('breakdown'))}
                  {item(<Mic size={14} />, 'Table read', () => setTableRead(true))}
                  {!FREE_MODE && item(<CloudUpload size={14} />, 'Back up to Google Drive…', () => setModal('drive'), script.drive?.lastBackup ? 'saved' : undefined)}
                  <div className="my-1 h-px bg-[var(--border)]" />
                  {item(<MessageSquareText size={14} />, showResolved ? 'Hide resolved comments' : 'Show resolved comments', () => setShowResolved((v) => !v), String(threads.filter((t) => t.resolved).length))}
                  {item(<ClipboardList size={14} />, hideTags ? 'Show breakdown tags' : 'Hide breakdown tags', () => setHideTags((v) => !v))}
                  {window.self === window.top && (
                    <>
                      <div className="my-1 h-px bg-[var(--border)]" />
                      {IS_ADMIN && (
                        <a className="ui-menu-item" href="/admin">
                          <span className="flex items-center gap-2">
                            <Users size={14} /> Manage accounts
                          </span>
                        </a>
                      )}
                      {!FREE_MODE && ME && (
                        <a className="ui-menu-item" href="/account">
                          <span className="flex items-center gap-2">
                            <UserCog size={14} /> Account settings
                          </span>
                        </a>
                      )}
                      <a className="ui-menu-item" href="/home">
                        <span className="flex items-center gap-2">
                          <Home size={14} /> Home page
                        </span>
                      </a>
                      <a className="ui-menu-item" href={FREE_MODE ? '/login' : '/logout'}>
                        <span className="flex items-center gap-2">
                          {FREE_MODE ? <LogIn size={14} /> : <LogOut size={14} />} {FREE_MODE ? 'Sign in' : ME ? `Sign out (${ME.name})` : 'Sign out'}
                        </span>
                      </a>
                    </>
                  )}
                </div>
              )
            }}
          </Popover>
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
          <CloudButton scriptId={script.id} onChange={refreshScriptList} />
          <button className="ui-btn ml-1 !bg-[var(--accent)] !text-white" onClick={() => setModal('export')}>
            <Download size={15} /> Export
          </button>
          <button className={`ui-icon-btn ml-1 ${prefs.rightOpen ? 'active' : ''}`} title="Cast, Stash & Notes" onClick={() => setPrefs({ ...prefs, rightOpen: !prefs.rightOpen })}>
            <PanelRight size={17} />
          </button>
        </header>
      )}

      {FREE_MODE && !focusMode && <FreeBanner scriptId={script.id} updatedAt={script.updatedAt} onDownload={() => setModal('export')} />}

      <div className="relative flex min-h-0 flex-1">
        {showLeft && (
          <aside className={`sidebar-left ${prefs.view === 'split' ? 'sidebar-overlay' : ''} w-64 flex-none border-r border-[var(--border)] bg-[var(--panel-2)]`}>
            <SceneNavigator
              scenes={scenes}
              currentScene={currentScene}
              sceneNumbers={script.settings.sceneNumbers}
              onToggleNumbers={(v) => updateSettings({ sceneNumbers: v })}
              boldHeadings={!!script.settings.boldSceneHeadings}
              onToggleBold={(v) => updateSettings({ boldSceneHeadings: v })}
              onJump={(i) => scrollToBlock(scenes[i].index)}
              onMove={moveScene}
              onStash={stashScene}
              locations={locationList}
              onJumpLocation={(i) => scrollToBlock(i)}
              onRenameLocation={renameLoc}
              tab={navTab}
              onTab={setNavTab}
              markers={{
                bookmarks,
                editing: editingMarker,
                onEditing: (id) => {
                  setEditingMarker(id)
                  if (!id) editor?.commands.focus()
                },
                onJump: (id) => editor && goToBookmark(editor, id),
                onRename: (id, name) => editor && renameMarker(editor, id, name),
                onRemove: (id) => editor && removeMarker(editor, id),
                onCopyLink: copyMarkerLink,
                onMarkLeftOff: markLeftOff,
                onAddMarker: () => addMarkerAt(),
              }}
            />
          </aside>
        )}

        {!focusMode && prefs.view !== 'script' && (
          <section className={`min-w-0 border-r border-[var(--border)] bg-[var(--app)] ${prefs.view === 'board' ? 'flex-1' : 'w-[42%] flex-none'}`}>
            <BeatBoard
              board={board}
              scenes={boardScenes}
              compact={prefs.view === 'split'}
              onChange={changeBoard}
              onCreateFromScenes={createCardsFromScenes}
              onJumpToScene={jumpToSceneId}
            />
          </section>
        )}

        <main ref={scrollRef} className={`thin-scroll relative min-w-0 flex-1 overflow-auto ${!focusMode && prefs.view === 'board' ? 'hidden' : ''}`}>
          {spellOpen && editor && (
            <div className="sticky top-3 z-40 flex h-0 justify-end px-3">
              <SpellCheckPanel key={script.id} editor={editor} cast={cast.map((c) => c.name)} onIgnore={ignoreIssue} onClose={() => setSpellOpen(false)} onToast={showToast} />
            </div>
          )}
          {find && editor && !spellOpen && (
            <div className="sticky top-3 z-40 flex h-0 justify-end px-3">
              <FindReplace
                key={script.id}
                editor={editor}
                replaceMode={find.replace}
                focusKey={find.key}
                names={cast.map((c) => c.name)}
                onClose={() => setFind(null)}
                onToast={showToast}
              />
            </div>
          )}
          <div className={`flex gap-4 px-6 py-10 ${hideTags ? 'hide-tags' : ''}`} style={{ justifyContent: 'safe center' }}>
            <div className={`paper ${script.settings.boldSceneHeadings ? 'bold-scenes' : ''}`} ref={paperRef} style={zoom === 1 ? undefined : { zoom }} onMouseDown={(e) => {
              // Clicking the page margin focuses the editor.
              if (e.target === e.currentTarget) {
                e.preventDefault()
                editor?.commands.focus()
              }
            }}>
              {!focusMode && (
                <button type="button" className="cover-link" onMouseDown={(e) => e.stopPropagation()} onClick={() => setModal('title')} title="Design the cover page: title, author, contact, formatting and pictures">
                  <FileText size={12} /> Edit cover page
                </button>
              )}
              <EditorContent editor={editor} />
            </div>
            {!focusMode && threads.some((t) => showResolved || !t.resolved) && (
              <CommentsMargin
                threads={threads}
                activeId={activeComment}
                showResolved={showResolved}
                paperRef={paperRef}
                tick={tick}
                onActivate={activateComment}
                onChange={(t) => updateScript({ comments: t })}
                onDelete={deleteThread}
              />
            )}
          </div>
          {editor && <FloatingToolbar editor={editor} onStash={stashSelection} onComment={addComment} />}
          {editor && <SuggestionMenu editor={editor} />}
          {editor && (
            <EditorContextMenu
              editor={editor}
              sceneNumbers={script.settings.sceneNumbers}
              voices={script.voices ?? {}}
              onToggleSceneNumbers={(v) => updateSettings({ sceneNumbers: v })}
              onComment={addComment}
              onAddBeat={addBeat}
              onToast={showToast}
              onIgnore={ignoreIssue}
              onAddMarker={addMarkerAt}
            />
          )}
        </main>

        {showRight && (
          <aside className={`sidebar-right ${prefs.view === 'split' ? 'sidebar-overlay' : ''} flex w-80 flex-none flex-col border-l border-[var(--border)] bg-[var(--panel-2)]`}>
            <div className="flex flex-none gap-1 px-3 pt-3 pb-2">
              {(['cast', 'stash', 'notes', 'thesaurus'] as const).map((t) => (
                <button
                  key={t}
                  className={`ui-btn !h-7 flex-1 justify-center !px-1 !text-[12.5px] ${prefs.rightTab === t ? 'active' : 'text-[var(--muted)]'}`}
                  onClick={() => setPrefs({ ...prefs, rightTab: t })}
                >
                  {t === 'cast' ? 'Cast' : t === 'stash' ? `Stash${stash.length ? ` ${stash.length}` : ''}` : t === 'notes' ? 'Notes' : 'Thesaurus'}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1">
              {prefs.rightTab === 'cast' && (
                <CastPanel
                  cast={cast}
                  colors={script.cast}
                  settings={script.settings}
                  sort={script.castSort ?? 'auto'}
                  order={script.castOrder ?? []}
                  groups={script.castGroups ?? []}
                  onColor={setCastColor}
                  onColors={setCastColors}
                  onGroups={(castGroups) => updateScript({ castGroups })}
                  onRename={renameCast}
                  onSettings={updateSettings}
                  onOrder={(castSort, castOrder) => updateScript(castOrder ? { castSort, castOrder } : { castSort })}
                  onJump={(name) => {
                    const c = cast.find((x) => x.name === name)
                    if (c) scrollToBlock(c.firstBlock)
                  }}
                />
              )}
              {prefs.rightTab === 'stash' && <StashPanel items={stash} onChange={(items) => updateScript({ stash: items })} onInsert={(id) => restoreStash(id)} />}
              {prefs.rightTab === 'notes' && (
                <NotesPanel
                  notes={script.notes as StoryNotes}
                  characters={cast.map((c) => c.name)}
                  locations={locations}
                  onChange={(notes) => updateScript({ notes })}
                />
              )}
              {prefs.rightTab === 'thesaurus' && <ThesaurusPanel key={script.id} editor={editor} />}
            </div>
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
        {leftOffMark && (
          <button className="flex items-center gap-1 hover:text-[var(--text)]" title="Jump to where you left off" onClick={() => editor && goToBookmark(editor, LEFT_OFF_ID)}>
            <Bookmark size={12} /> Left off
          </button>
        )}
        <button
          className="flex items-center gap-1 hover:text-[var(--text)]"
          title="Back to the top of the script"
          onClick={() => scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
        >
          <ArrowUp size={12} /> Top
        </button>
        <span className="flex-1" />
        <span>{elementLabel}</span>
        <ZoomControl zoom={prefs.zoom} effective={zoom} onChange={setZoom} />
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
        accept=".fountain,.spmd,.txt,.fdx,text/plain"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) onImport(f)
          e.target.value = ''
        }}
      />

      {modal === 'title' && <CoverDesigner script={script} onSave={(cover, titlePage) => updateScript({ cover, titlePage })} onClose={() => setModal(null)} />}
      {modal === 'export' && <ExportModal settings={script.settings} onSettings={updateSettings} onPdf={onPdf} onFountain={onFountain} onFdx={onFdx} onClose={() => setModal(null)} />}
      {modal === 'help' && <HelpModal onClose={() => setModal(null)} />}
      {modal === 'drafts' && (
        <DraftsModal scriptId={script.id} pages={pageCount} getContent={getContent} onRestoreLine={restoreLine} onRestoreDraft={restoreDraft} onClose={() => setModal(null)} />
      )}
      {modal === 'insights' && pagination && (
        <InsightsModal
          blocks={blocks}
          pagination={pagination}
          castColors={script.cast}
          onJumpToBlock={(i) => {
            setModal(null)
            scrollToBlock(i)
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'breakdown' && editor && (
        <BreakdownModal
          scenes={buildBreakdown(editor.state.doc)}
          onJumpToBlock={(i) => {
            setModal(null)
            scrollToBlock(i)
          }}
          onDownload={() => download(`${safeName(script.titlePage.title)}_breakdown.csv`, new Blob([breakdownCsv(buildBreakdown(editor.state.doc))], { type: 'text/csv' }))}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'home' && (
        <ScriptsHome
          currentId={script.id}
          getCurrent={() => ({ ...scriptRef.current, content: editor?.getJSON() ?? scriptRef.current.content })}
          onOpen={(s) => {
            if (s.id !== script.id) switchScript(s)
            setModal(null)
          }}
          onNew={() => {
            switchScript(createScript('blank'))
            setModal(null)
          }}
          onImport={() => {
            setModal(null)
            fileInput.current?.click()
          }}
          onDeleted={(id) => {
            setTick((t) => t + 1)
            if (id === script.id) {
              // Deleted the open script: open the next one, or a blank page if none are left.
              const next = listScripts()[0]
              switchScript((next && loadScript(next.id)) || createScript('blank'))
            }
          }}
          download={download}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'drive' && <DriveModal lastBackup={script.drive?.lastBackup} onBackup={backupToDrive} onRestore={restoreFromDrive} onClose={() => setModal(null)} />}
      {tableRead && editor && (
        <TableRead
          editor={editor}
          blocks={blocks}
          positions={positions}
          startBlock={cursorBlock}
          cast={cast.map((c) => c.name)}
          saved={script.voices ?? {}}
          onSaveVoices={(voices) => updateScript({ voices })}
          onClose={() => setTableRead(false)}
        />
      )}

      {toast && (
        <div className="fixed bottom-12 left-1/2 z-[200] -translate-x-1/2 rounded-lg bg-[#1d1f23] px-4 py-2.5 text-[13px] text-white shadow-xl">{toast}</div>
      )}
    </div>
  )
}

/** Reminder bar for the free version: work lives only in this browser. */
function FreeBanner({ scriptId, updatedAt, onDownload }: { scriptId: string; updatedAt: number; onDownload: () => void }) {
  const last = lastExported(scriptId)
  const stale = updatedAt > last + 1000
  return (
    <div className={`flex flex-none flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-1.5 text-[12.5px] ${stale ? 'border-[#f0c36d] bg-[#fff6dd] text-[#6b4e00]' : 'border-[var(--border)] bg-[var(--panel-2)] text-[var(--muted)]'}`}>
      <span>
        <b>Free version.</b> Your script is saved only in this browser. Download a copy before you leave or clear your browsing data.
      </span>
      <span className="opacity-80">{last ? (stale ? `Changed since your last download (${new Date(last).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })})` : 'Downloaded and up to date') : 'Not downloaded yet'}</span>
      <span className="flex-1" />
      <button className="ui-btn !h-7 !bg-[var(--accent)] !text-white" onClick={onDownload}>
        Download my script
      </button>
      <a className="ui-btn !h-7" href="/login">
        Sign in
      </a>
    </div>
  )
}

/** Rename notes titled with the old name (any case), so a character's or location's note follows them. */
function renameNoteTitles(notes: StoryNotes | undefined, tab: 'characters' | 'locations', oldName: string, newName: string): StoryNotes | undefined {
  const list = notes?.[tab]
  if (!notes || !list?.some((n) => n.title.trim().toUpperCase() === oldName)) return notes
  const next = newName.trim().replace(/\s+/g, ' ').toUpperCase()
  return { ...notes, [tab]: list.map((n) => (n.title.trim().toUpperCase() === oldName ? { ...n, title: n.title === n.title.toUpperCase() ? next : newName.trim() } : n)) }
}
