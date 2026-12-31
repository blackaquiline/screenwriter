import { Placeholder, UndoRedo } from '@tiptap/extensions'
import { EditorContent, useEditor } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import { ArrowUp, Bookmark, CloudUpload, Download, ExternalLink, Focus, HelpCircle, History, MessageSquareText, PanelLeft, PanelRight, Pencil, Search, Settings2, SpellCheck, Unlink, Wrench } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { HomeButton, ThemeMenu, WelcomeLink } from './components/AppMenus'
import { CloudButton } from './components/CloudButton'
import { CommentsMargin } from './components/CommentsMargin'
import { DocumentExport } from './components/DocumentExport'
import { DocumentHelp, PageSetupModal } from './components/DocumentModals'
import { DocumentOutline, type OutlineItem, type OutlineTab } from './components/DocumentOutline'
import { DocumentToolbar } from './components/DocumentToolbar'
import { DraftsModal } from './components/DraftsModal'
import { DriveModal } from './components/DriveModal'
import { EditorContextMenu } from './components/EditorContextMenu'
import { FilesMenu } from './components/FilesMenu'
import { FindReplace } from './components/FindReplace'
import { FreeBanner } from './components/FreeBanner'
import { isMac, MOD } from './components/Modals'
import { NotesPanel } from './components/NotesPanel'
import { Modal, Popover } from './components/Popover'
import { DailyGoal, SprintTimer } from './components/Productivity'
import type { FilesProps } from './components/ScriptsHome'
import { AccountButton, AccountModal, accountReopening } from './components/AccountModal'
import { SpellCheckPanel } from './components/SpellCheckPanel'
import { ThesaurusPanel } from './components/ThesaurusPanel'
import { stepZoom, ZoomControl, ZOOM_MAX, ZOOM_MIN } from './components/ZoomControl'
import { addMarker, Bookmarks, goToBookmark, LEFT_OFF_ID, listBookmarks, markerLink, parseMarkerHash, removeMarker, renameMarker, setLeftOff, suggestMarkerName } from './editor/bookmarks'
import { bridge } from './editor/bridge'
import { cleanPastedHtml, documentEditing, documentSchema } from './editor/document/extensions'
import { DocumentPages, pageAt, pagesKey, repaginate } from './editor/document/pages'
import { insertBlocks } from './editor/sceneOps'
import { gotoMatch, ScreenplaySearch } from './editor/search'
import { setOpenScript } from './lib/cloud'
import { IMPORT_ACCEPT, importFile } from './lib/importFile'
import { placeNewFile, placeOfFile } from './lib/library'
import { setLeaveGuard, showFileInUrl } from './lib/route'
import { compressImage, formatBytes } from './lib/cover'
import { loadDocFontFaces } from './lib/docFonts'
import { autoTitled, countWords, geometryOf, headerFooter, hfInset, normalizeDocSettings, paperVars, withTitle, type DocNode, type Zones } from './lib/document'
import { download } from './lib/download'
import * as gdrive from './lib/gdrive'
import { listSnapshots, saveSnapshot } from './lib/snapshots'
import { createDocument, createScript, dailyBaseline, FREE_MODE, isDeletedFile, lastExported, loadPrefs, loadScript, markExported, newId, nextFile, normalizeScript, saveOtherScript, savePrefs, saveScript, type Prefs } from './lib/storage'
import { PAGE, uid, type CommentThread, type DocSettings, type Script, type StoryNotes } from './lib/types'
import { spell } from './spell/engine'
import { SpellCheck as SpellCheckExtension } from './spell/plugin'

/** Pictures in one document may take up this much, so saving to the browser and the cloud keeps working. */
const PICTURE_BUDGET = 2_500_000

const pictureBytes = (n: DocNode): number => (n.type === 'image' ? String(n.attrs?.src ?? '').length : (n.content ?? []).reduce((sum, c) => sum + pictureBytes(c), 0))

/** The editor for general documents: pages, headings, lists, tables and pictures, with the app's writing tools. */
export default function DocumentApp({ initial, onOpenFile }: { initial: Script; onOpenFile: (s: Script, modal?: 'title') => void }) {
  const [script, setScript] = useState<Script>(initial)
  const [prefs, setPrefs] = useState<Prefs>(() => {
    const p = loadPrefs()
    // Small screens start with the sidebars tucked away.
    return window.innerWidth < 1100 ? { ...p, leftOpen: false, rightOpen: false } : p
  })
  const [focusMode, setFocusMode] = useState(false)
  const [modal, setModal] = useState<'setup' | 'export' | 'help' | 'drafts' | 'drive' | 'account' | null>(accountReopening() ? 'account' : null)
  const [find, setFind] = useState<{ replace: boolean; key: number } | null>(null)
  const [spellOpen, setSpellOpen] = useState(false)
  const [link, setLink] = useState<{ href: string; text: string; needsText: boolean } | null>(null)
  const [activeComment, setActiveComment] = useState<string | null>(null)
  const [showResolved, setShowResolved] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'failed'>('saved')
  const [tick, setTick] = useState(0)
  const [tab, setTab] = useState<OutlineTab>('outline')
  const [editingMarker, setEditingMarker] = useState<string | null>(null)

  const paperRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  /** The project or folder an imported file goes in. */
  const importInto = useRef<string | undefined>(undefined)
  const pictureInput = useRef<HTMLInputElement>(null)
  const commentClickRef = useRef<((id: string | null) => void) | null>(null)
  const picturesRef = useRef<((files: File[], pos?: number) => void) | null>(null)
  const scriptRef = useRef(script)
  scriptRef.current = script
  /** True while there is typing that the autosave hasn't written yet. */
  const unsavedRef = useRef(false)

  const settings = useMemo(() => normalizeDocSettings(script.doc), [script.doc])
  const settingsRef = useRef(settings)
  settingsRef.current = settings

  useEffect(() => {
    setOpenScript(script.id)
    if (!parseMarkerHash(location.hash)) showFileInUrl(script.id) // a marker link is followed first
  }, [script.id])
  useEffect(() => loadDocFontFaces(), [])
  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme
    savePrefs(prefs)
  }, [prefs])
  /** Kept the same between renders: CloudButton runs it whenever it changes. */
  const rerender = useCallback(() => setTick((t) => t + 1), [])
  const showToast = useCallback((msg: string) => {
    setToast(msg)
    setTimeout(() => setToast((t) => (t === msg ? null : t)), 4500)
  }, [])

  // Documents have no cast: nothing to color or to leave out of the spelling check.
  bridge.cast = {}
  spell.setIgnored(script.spellIgnore ?? [])

  const editor = useEditor({
    extensions: [
      ...documentSchema(),
      ...documentEditing(),
      UndoRedo,
      Placeholder.configure({ placeholder: 'Start writing', showOnlyWhenEditable: true }),
      ScreenplaySearch,
      SpellCheckExtension,
      Bookmarks,
      DocumentPages.configure({ settings: () => settingsRef.current }),
    ],
    content: initial.content as object,
    autofocus: 'start',
    editorProps: {
      attributes: { 'aria-label': 'Document editor' },
      transformPastedHTML: cleanPastedHtml,
      handlePaste: (_view, event) => {
        const data = event.clipboardData
        const files = [...(data?.files ?? [])].filter((f) => f.type.startsWith('image/'))
        // Word and Excel also put a picture of the text on the clipboard: use the text.
        if (!files.length || data?.getData('text/html').replace(/<meta[^>]*>|<img[^>]*>|<[^>]+>|\s/g, '')) return false
        picturesRef.current?.(files)
        return true
      },
      handleDrop: (view, event) => {
        const files = [...(event.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/'))
        if (!files.length) return false
        event.preventDefault()
        picturesRef.current?.(files, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos)
        return true
      },
      handleClick: (view, pos, event) => {
        const $pos = view.state.doc.resolve(pos)
        const marks = [...$pos.marks(), ...($pos.nodeAfter?.marks ?? [])]
        const comment = marks.find((m) => m.type.name === 'commentAnchor')
        commentClickRef.current?.(comment ? (comment.attrs.id as string) : null)
        const href = marks.find((m) => m.type.name === 'link')?.attrs.href as string | undefined
        if (href && (event.metaKey || event.ctrlKey)) window.open(href, '_blank', 'noopener')
        return false
      },
    },
  })

  /* ---------- Zoom (only the page scales) ---------- */
  const [areaWidth, setAreaWidth] = useState(0)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const measure = () => el.clientWidth && setAreaWidth(el.clientWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const threads: CommentThread[] = script.comments ?? []
  const commentsShown = !focusMode && threads.some((t) => showResolved || !t.resolved)
  const geo = geometryOf(settings)
  const fitZoom = areaWidth ? Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, (areaWidth - 48 - (commentsShown ? 280 : 0)) / geo.pageW)) * 100) / 100 : 1
  const zoom = prefs.zoom === 'fit' ? fitZoom : Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number(prefs.zoom) || 1))
  const setZoom = useCallback((z: number | 'fit') => setPrefs((p) => ({ ...p, zoom: z })), [])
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
  useEffect(() => {
    if (editor && !editor.isDestroyed) repaginate(editor.view)
  }, [editor, settings, zoom])

  /* ---------- Saving ---------- */
  const current = useCallback((): Script => {
    const live = editor && !editor.isDestroyed
    return autoTitled({ ...scriptRef.current, content: live ? editor.getJSON() : scriptRef.current.content, pages: (live && pagesKey.getState(editor.state)?.pages) || scriptRef.current.pages })
  }, [editor])

  const store = useCallback(
    (next: Script) => {
      scriptRef.current = next
      try {
        saveScript(next)
        unsavedRef.current = false
        setSaveState('saved')
      } catch (e) {
        // Browsers give each site a few megabytes. Never let that lose the open document silently.
        console.error('Saving failed', e)
        unsavedRef.current = true
        setSaveState('failed')
        showToast("This browser's storage is full, so the latest changes aren't saved. Export a copy now, then delete a picture or empty the recycle bin.")
      }
      setScript(next)
    },
    [showToast],
  )

  useEffect(() => {
    if (!editor) return
    let raf = 0
    let timer: ReturnType<typeof setTimeout>
    const onTransaction = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => setTick((t) => t + 1))
    }
    const onUpdate = () => {
      unsavedRef.current = true
      setSaveState('saving')
      clearTimeout(timer)
      timer = setTimeout(() => store({ ...current(), updatedAt: Date.now() }), 1500)
    }
    const flush = () => {
      if (unsavedRef.current && !editor.isDestroyed) saveScript({ ...current(), updatedAt: Date.now() })
    }
    const warn = (e: BeforeUnloadEvent) => {
      try {
        flush()
      } catch {
        e.preventDefault() // couldn't be saved: ask before leaving
      }
      // Free version: also ask if the latest changes were never downloaded.
      if (FREE_MODE && scriptRef.current.updatedAt > lastExported(scriptRef.current.id) + 1000) e.preventDefault()
    }
    editor.on('transaction', onTransaction)
    editor.on('update', onUpdate)
    window.addEventListener('beforeunload', warn)
    return () => {
      editor.off('transaction', onTransaction)
      editor.off('update', onUpdate)
      window.removeEventListener('beforeunload', warn)
      cancelAnimationFrame(raf)
      clearTimeout(timer)
    }
  }, [editor, current, store])

  const update = useCallback((patch: Partial<Script>) => store({ ...current(), ...patch, updatedAt: Date.now() }), [current, store])

  /** Save any typing the autosave hasn't written yet, then "next". Returns false, and says so, if that fails. */
  const finish = useCallback(
    (next?: Script) => {
      try {
        // (unless it was just deleted)
        if (unsavedRef.current && loadScript(scriptRef.current.id)) saveScript({ ...current(), updatedAt: Date.now() })
        unsavedRef.current = false
        if (next) saveScript(next)
        return true
      } catch (e) {
        console.error('Saving failed', e)
        showToast("This browser's storage is full, so this document can't be closed safely. Export a copy, or delete a picture or empty the recycle bin first.")
        return false
      }
    },
    [current, showToast],
  )
  /** Leave this document for another file. */
  const openFile = useCallback((s: Script, modal?: 'title') => void (finish(s) && onOpenFile(s, modal)), [finish, onOpenFile])
  // Going to the Home page closes the editor too.
  useEffect(() => setLeaveGuard(finish), [finish])

  /* ---------- Left-off mark, markers and links to them ---------- */
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const linked = parseMarkerHash(location.hash)?.markerId
    // Wait for the page breaks to be in place before scrolling.
    const t = setTimeout(() => {
      if (editor.isDestroyed) return
      if (linked && goToBookmark(editor, linked, 'auto')) showFileInUrl(scriptRef.current.id)
      else goToBookmark(editor, LEFT_OFF_ID, 'auto')
    }, 120)
    return () => clearTimeout(t)
  }, [editor])
  useEffect(() => {
    const onHash = () => {
      const h = parseMarkerHash(location.hash)
      if (!h) return
      if (h.scriptId === scriptRef.current.id) {
        if (editor && goToBookmark(editor, h.markerId)) showFileInUrl(scriptRef.current.id)
        else showToast('That marker is no longer in this document')
        return
      }
      const s = isDeletedFile(h.scriptId) ? null : loadScript(h.scriptId)
      if (s) openFile(s)
      else showToast("That marker's file isn't on this device")
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [editor, openFile, showToast])

  const markLeftOff = () => {
    if (editor && setLeftOff(editor)) showToast('Marked where you left off. The document opens here next time.')
  }
  const addMarkerAt = (blockPos?: number) => {
    if (!editor) return
    const at = blockPos === undefined ? undefined : blockPos + 1
    const id = addMarker(editor, suggestMarkerName(editor, at), at)
    if (!id) return showToast("Markers can't go inside a table. Put one on the text above it.")
    setPrefs((p) => ({ ...p, leftOpen: true }))
    setTab('markers')
    setEditingMarker(id)
  }
  const copyMarkerLink = (id: string) => {
    const url = markerLink(script.id, id)
    navigator.clipboard?.writeText(url).then(
      () => showToast('Link copied. Opening it in this browser jumps to the marker.'),
      () => showToast(url),
    )
  }

  /* ---------- What's in the document ---------- */
  const doc = editor && !editor.isDestroyed ? editor.state.doc : null
  /** What the file menu shows: a new document's name follows the first line as it is typed. */
  const shown = useMemo(() => (doc && script.autoTitle ? autoTitled({ ...script, content: doc.toJSON() }) : script), [doc, script])
  const layout = editor && !editor.isDestroyed ? pagesKey.getState(editor.state) : undefined
  const pages = layout?.pages ?? 1
  const words = useMemo(() => (doc ? countWords(doc.textBetween(0, doc.content.size, '\n', ' ')) : 0), [doc])
  const bookmarks = useMemo(() => (doc ? listBookmarks(doc) : []), [doc])
  const outline = useMemo(() => {
    const items: OutlineItem[] = []
    if (!doc || !editor) return items
    doc.descendants((node, pos) => {
      if (!node.isTextblock) return
      const level = node.type.name === 'heading' ? (node.attrs.level as number) : node.attrs.variant === 'title' ? 0 : -1
      const text = node.textContent.trim()
      if (level >= 0 && text) items.push({ pos, text, level, page: pageAt(editor.state, pos) })
      return false
    })
    return items
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, layout, editor])
  const cursor = editor && !editor.isDestroyed ? editor.state.selection : null
  const currentPage = editor && cursor ? Math.min(pages, pageAt(editor.state, cursor.head)) : 1
  let heading = -1
  outline.forEach((o, i) => cursor && o.pos <= cursor.from && (heading = i))
  const selectedWords = doc && cursor && !cursor.empty ? countWords(doc.textBetween(cursor.from, cursor.to, '\n', ' ')) : 0

  // Length in script lines (54 to a page), the unit the sprint timer and daily goal count in.
  const length = (pages - (layout?.lastFill ?? 0) / geo.contentH) * PAGE.linesPerPage
  const [baseline, setBaseline] = useState<number | null>(null)
  const measured = !!layout?.signature
  useEffect(() => {
    if (measured && baseline === null) setBaseline(dailyBaseline(scriptRef.current.id, length))
  }, [measured, baseline, length])
  const writtenToday = baseline === null ? 0 : Math.max(0, (length - baseline) / PAGE.linesPerPage)

  const jumpTo = (pos: number) => {
    if (!editor) return
    editor.chain().focus(null, { scrollIntoView: false }).setTextSelection(pos + 1).run()
    ;(editor.view.nodeDOM(pos) as HTMLElement | null)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }

  /* ---------- Comments ---------- */
  const deleteThread = useCallback(
    (id: string) => {
      editor?.commands.removeCommentAnchor(id)
      update({ comments: (scriptRef.current.comments ?? []).filter((t) => t.id !== id) })
      setActiveComment((a) => (a === id ? null : a))
    },
    [editor, update],
  )
  const activateComment = useCallback(
    (id: string | null) =>
      setActiveComment((prev) => {
        // A thread that never got a message is dropped when you move away from it.
        if (prev && prev !== id && (scriptRef.current.comments ?? []).find((x) => x.id === prev)?.messages.length === 0) setTimeout(() => deleteThread(prev), 0)
        return id
      }),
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
    update({ comments: [...(scriptRef.current.comments ?? []), { id, quote, createdAt: Date.now(), resolved: false, messages: [] }] })
    activateComment(id)
  }, [editor, update, activateComment])

  /* ---------- Links and pictures ---------- */
  const openLink = useCallback(() => {
    if (!editor) return
    // On a link, the whole link is edited.
    if (editor.isActive('link')) editor.chain().focus().extendMarkRange('link').run()
    const { from, to, empty } = editor.state.selection
    setLink({ href: (editor.getAttributes('link').href as string) ?? '', text: editor.state.doc.textBetween(from, to, ' '), needsText: empty })
  }, [editor])
  const applyLink = (href: string, text: string) => {
    setLink(null)
    if (!editor || !href.trim()) return
    let url = href.trim()
    if (/^[^\s@/:]+@[^\s@/]+\.[^\s@/]+$/.test(url)) url = `mailto:${url}`
    else if (!/^([a-z][a-z0-9+.-]*:|[/#])/i.test(url)) url = `https://${url}`
    if (!/^(https?|mailto|tel):|^[/#]/i.test(url)) return showToast('Links can be web addresses, email addresses or phone numbers.')
    const chain = editor.chain().focus()
    if (editor.state.selection.empty) chain.insertContent({ type: 'text', text: text.trim() || href.trim(), marks: [{ type: 'link', attrs: { href: url } }] }).run()
    else chain.setLink({ href: url }).run()
  }

  picturesRef.current = async (files, pos) => {
    if (!editor) return
    for (const f of files) {
      try {
        const { src, width, height } = await compressImage(f)
        if (pictureBytes(editor.getJSON() as DocNode) + src.length > PICTURE_BUDGET) {
          showToast(`Pictures in one document can take up ${formatBytes(PICTURE_BUDGET)}. Remove one to add another.`)
          return
        }
        const k = Math.min(1, geo.contentW / width, geo.contentH / height)
        if (pos !== undefined) editor.commands.setTextSelection(Math.min(pos, editor.state.doc.content.size))
        editor.chain().focus().insertPicture({ src, width: Math.round(width * k), height: Math.round(height * k), alt: f.name.replace(/\.[^.]+$/, '') }).run()
        pos = undefined
      } catch (e) {
        showToast(e instanceof Error ? e.message : "That picture couldn't be added.")
      }
    }
  }

  /* ---------- Spelling, find ---------- */
  const ignoreIssue = useCallback(
    (key: string) => {
      const list = scriptRef.current.spellIgnore ?? []
      if (!list.includes(key)) {
        spell.setIgnored([...list, key])
        update({ spellIgnore: [...list, key] })
      }
    },
    [update],
  )
  const openSpelling = useCallback(() => {
    setFind(null)
    setSpellOpen(true)
  }, [])
  const openFind = useCallback((replace: boolean) => {
    setSpellOpen(false)
    setFind((f) => ({ replace: replace || !!f?.replace, key: (f?.key ?? 0) + 1 }))
  }, [])

  /* ---------- Snapshots, backup, import ---------- */
  const restoreDraft = async (content: unknown) => {
    if (!editor) return
    await saveSnapshot({ id: uid(), scriptId: script.id, name: 'Before restoring a draft', createdAt: Date.now(), content: editor.getJSON(), pages, auto: true })
    editor.commands.setContent(content as object)
    showToast('Draft restored. Your previous version was saved as a snapshot.')
  }
  const restoreLine = (node: unknown, after: number) => {
    if (!editor) return
    let pos = 0
    for (let k = 0; k <= Math.min(after, editor.state.doc.childCount - 1); k++) pos += editor.state.doc.child(k).nodeSize
    insertBlocks(editor, [node], pos)
    showToast('Restored')
  }
  // One automatic snapshot per document per day, the first time it is opened.
  useEffect(() => {
    if (!measured || !editor || editor.isDestroyed) return
    const id = scriptRef.current.id
    const today = new Date().toDateString()
    listSnapshots(id)
      .then((all) => {
        if (all.some((x) => x.auto && new Date(x.createdAt).toDateString() === today) || editor.isDestroyed) return
        return saveSnapshot({ id: uid(), scriptId: id, name: `Start of ${new Date().toLocaleDateString()}`, createdAt: Date.now(), content: editor.getJSON(), pages: pagesKey.getState(editor.state)?.pages ?? 1, auto: true })
      })
      .catch(() => {})
  }, [editor, measured])

  const backupToDrive = async () => {
    const { buildDocx } = await import('./lib/docWord')
    const s = current()
    const { blob } = await buildDocx(s)
    update({ drive: await gdrive.backup(s.titlePage.title, JSON.stringify({ app: 'screenwriter', version: 1, script: s, place: placeOfFile(s.id) }), blob, s.drive ?? {}) })
    showToast('Backed up to Google Drive')
  }
  const restoreFromDrive = (raw: string) => {
    const data = JSON.parse(raw) as { script?: Script; place?: string }
    if (!data.script) throw new Error('That file is not a WP Screenwriter backup.')
    const s = withTitle(normalizeScript({ ...data.script, id: newId(), drive: undefined, archivedAt: undefined, updatedAt: Date.now() }), `${data.script.titlePage.title || 'Untitled'} (from Drive)`)
    placeNewFile(s.id, data.place)
    openFile(s)
  }
  const onImport = async (file: File) => {
    try {
      const s = await importFile(file)
      placeNewFile(s.id, importInto.current)
      openFile(s)
    } catch (e) {
      console.error('Import failed', e)
      showToast(`Could not read ${file.name}`)
    }
  }
  const rename = (id: string, title: string) => {
    const t = title.trim()
    if (id === script.id) update({ titlePage: { ...script.titlePage, title: t }, autoTitle: undefined })
    else {
      const s = loadScript(id)
      if (s) saveOtherScript({ ...withTitle(s, t), updatedAt: Date.now() })
      setTick((n) => n + 1)
    }
  }

  /* ---------- Keyboard ---------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      const k = e.key.toLowerCase()
      if (e.key === 'Escape' && !modal && !link) {
        if (find) {
          setFind(null)
          editor?.view.focus()
        } else if (focusMode) setFocusMode(false)
        return
      }
      if (modal || link) return
      const hit = (fn: () => void) => {
        e.preventDefault()
        fn()
      }
      if (mod && e.shiftKey && k === 'f') hit(() => setFocusMode((f) => !f))
      else if (mod && !e.altKey && ['Equal', 'NumpadAdd', 'Minus', 'NumpadSubtract', 'Digit0', 'Numpad0'].includes(e.code))
        hit(() => setZoom(e.code.endsWith('0') ? 1 : stepZoom(zoomRef.current, e.code === 'Minus' || e.code === 'NumpadSubtract' ? -1 : 1)))
      else if (mod && !e.shiftKey && !e.altKey && k === 'f') hit(() => openFind(false))
      else if ((mod && e.shiftKey && k === 'h') || (e.ctrlKey && !e.metaKey && !e.shiftKey && k === 'h' && !isMac)) hit(() => openFind(true))
      else if (mod && !e.shiftKey && !e.altKey && k === 'k') hit(openLink)
      else if (e.key === 'F7') hit(openSpelling)
      else if (find && editor && ((mod && k === 'g') || e.key === 'F3')) hit(() => gotoMatch(editor.view, e.shiftKey ? -1 : 1))
      else if (mod && e.altKey && !e.shiftKey && e.code === 'KeyM' && editor?.isFocused) hit(addComment)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [modal, link, find, focusMode, editor, openFind, openSpelling, openLink, addComment, setZoom])

  if (!editor) return null
  /** For the file list in the Account window. */
  const files: FilesProps = {
    currentId: script.id,
    getCurrent: current,
    onOpen: (s) => {
      setModal(null)
      if (s.id !== script.id) openFile(s)
    },
    onNew: (kind, into) => {
      const s = kind === 'document' ? createDocument() : createScript('blank')
      placeNewFile(s.id, into)
      openFile(s)
    },
    onRename: rename,
    onImport: (into) => {
      setModal(null)
      importInto.current = into
      fileInput.current?.click()
    },
    onDeleted: (id) => {
      if (id !== script.id) return
      // Deleted the open document: open the next file, or a blank script if none are left.
      openFile(nextFile())
    },
    onArchiveCurrent: (archivedAt) => update({ archivedAt }),
    download,
  }

  const first = headerFooter(settings, 1, pages).header
  const last = headerFooter(settings, pages, pages).footer
  const leftOff = bookmarks.find((b) => b.kind === 'leftOff')

  const tool = (close: () => void, icon: React.ReactNode, label: string, onClick: () => void, hint?: string) => (
    <button
      className="ui-menu-item"
      onClick={() => {
        close()
        onClick()
      }}
    >
      <span className="flex items-center gap-2">
        {icon} {label}
      </span>
      {hint && <span className="kbd">{hint}</span>}
    </button>
  )

  return (
    <div className={`flex h-full flex-col ${focusMode ? 'focus-mode' : ''}`}>
      {!focusMode && (
        <>
          <header className="flex h-12 flex-none items-center gap-1 border-b border-[var(--border)] bg-[var(--panel)] px-2">
            <button className={`ui-icon-btn ${prefs.leftOpen ? 'active' : ''}`} title="Outline and markers" onClick={() => setPrefs({ ...prefs, leftOpen: !prefs.leftOpen })}>
              <PanelLeft size={17} />
            </button>
            <HomeButton />
            <FilesMenu
              current={shown}
              getCurrent={current}
              onOpen={openFile}
              onHome={() => setModal('account')}
              onRename={rename}
              onEditCover={(id) => {
                const s = loadScript(id)
                if (s) openFile(s, 'title')
              }}
              onImport={() => {
                importInto.current = undefined
                fileInput.current?.click()
              }}
              onToast={showToast}
            />
            <AccountButton onClick={() => setModal('account')} />
            <div className="flex-1" />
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
              {(close) => (
                <div>
                  {tool(close, <Search size={14} />, 'Find and replace…', () => openFind(true), isMac ? '⌘⇧H' : 'Ctrl+H')}
                  {tool(close, <SpellCheck size={14} />, 'Spelling and grammar…', openSpelling, 'F7')}
                  {tool(close, <Settings2 size={14} />, 'Page setup…', () => setModal('setup'))}
                  {tool(close, <History size={14} />, 'Drafts & snapshots…', () => setModal('drafts'))}
                  {!FREE_MODE && tool(close, <CloudUpload size={14} />, 'Back up to Google Drive…', () => setModal('drive'), script.drive?.lastBackup ? 'saved' : undefined)}
                  <div className="my-1 h-px bg-[var(--border)]" />
                  {tool(close, <MessageSquareText size={14} />, showResolved ? 'Hide resolved comments' : 'Show resolved comments', () => setShowResolved((v) => !v), String(threads.filter((t) => t.resolved).length))}
                  <WelcomeLink />
                </div>
              )}
            </Popover>
            <SprintTimer words={words} lines={length} onDone={showToast} />
            <DailyGoal written={writtenToday} goal={prefs.dailyGoal} onGoal={(g) => setPrefs({ ...prefs, dailyGoal: g })} />
            <ThemeMenu theme={prefs.theme} onChange={(theme) => setPrefs({ ...prefs, theme })} />
            <button className="ui-icon-btn" title={`Focus mode (${MOD}+Shift+F)`} onClick={() => setFocusMode(true)}>
              <Focus size={16} />
            </button>
            <button className="ui-icon-btn" title="Keyboard shortcuts" onClick={() => setModal('help')}>
              <HelpCircle size={16} />
            </button>
            <CloudButton scriptId={script.id} onChange={rerender} />
            <button className="ui-btn ml-1 !bg-[var(--accent)] !text-white" onClick={() => setModal('export')}>
              <Download size={15} /> Export
            </button>
            <button className={`ui-icon-btn ml-1 ${prefs.rightOpen ? 'active' : ''}`} title="Thesaurus and notes" onClick={() => setPrefs({ ...prefs, rightOpen: !prefs.rightOpen })}>
              <PanelRight size={17} />
            </button>
          </header>
          <DocumentToolbar editor={editor} settings={settings} onLink={openLink} onComment={addComment} onPicture={() => pictureInput.current?.click()} onPageSetup={() => setModal('setup')} />
        </>
      )}
      {FREE_MODE && !focusMode && <FreeBanner scriptId={script.id} updatedAt={script.updatedAt} noun="document" onDownload={() => setModal('export')} />}

      <div className="relative flex min-h-0 flex-1">
        {prefs.leftOpen && !focusMode && (
          <aside className="sidebar-left w-64 flex-none border-r border-[var(--border)] bg-[var(--panel-2)]">
            <DocumentOutline
              items={outline}
              current={heading}
              tab={tab}
              onTab={setTab}
              onJump={jumpTo}
              markers={{
                bookmarks,
                editing: editingMarker,
                onEditing: (id) => {
                  setEditingMarker(id)
                  if (!id) editor.commands.focus()
                },
                onJump: (id) => goToBookmark(editor, id),
                onRename: (id, name) => renameMarker(editor, id, name),
                onRemove: (id) => removeMarker(editor, id),
                onCopyLink: copyMarkerLink,
                onMarkLeftOff: markLeftOff,
                onAddMarker: () => addMarkerAt(),
              }}
            />
          </aside>
        )}

        <main ref={scrollRef} className="thin-scroll relative min-w-0 flex-1 overflow-auto">
          {spellOpen && (
            <div className="sticky top-3 z-40 flex h-0 justify-end px-3">
              <SpellCheckPanel editor={editor} cast={[]} noun="document" onIgnore={ignoreIssue} onClose={() => setSpellOpen(false)} onToast={showToast} />
            </div>
          )}
          {find && !spellOpen && (
            <div className="sticky top-3 z-40 flex h-0 justify-end px-3">
              <FindReplace editor={editor} replaceMode={find.replace} focusKey={find.key} names={[]} document onClose={() => setFind(null)} onToast={showToast} />
            </div>
          )}
          <div className="flex gap-4 px-6 py-8" style={{ justifyContent: 'safe center' }}>
            <div
              className="doc-paper"
              ref={paperRef}
              style={{ ...paperVars(settings, layout?.lastFill), ...(zoom !== 1 && { zoom }) } as CSSProperties}
              onMouseDown={(e) => {
                // Clicking the page's margin or empty end puts the cursor in the text.
                if (e.target !== e.currentTarget) return
                e.preventDefault()
                editor.commands.focus(e.clientY > editor.view.dom.getBoundingClientRect().bottom ? 'end' : undefined)
              }}
            >
              <HeaderFooterLine zones={first} style={{ top: hfInset(geo.top) - 8 }} />
              <EditorContent editor={editor} />
              <HeaderFooterLine zones={last} style={{ bottom: hfInset(geo.bottom) - 8 }} />
            </div>
            {commentsShown && (
              <CommentsMargin
                threads={threads}
                activeId={activeComment}
                showResolved={showResolved}
                paperRef={paperRef}
                tick={tick}
                onActivate={activateComment}
                onChange={(comments) => update({ comments })}
                onDelete={deleteThread}
              />
            )}
          </div>
          <BubbleMenu editor={editor} options={{ placement: 'bottom-start', offset: 6 }} shouldShow={({ editor: ed, state }) => state.selection.empty && ed.isActive('link')}>
            <div className="ui-menu flex items-center gap-1 !p-1 text-[12.5px]" onMouseDown={(e) => e.preventDefault()}>
              <a className="flex max-w-[260px] items-center gap-1.5 truncate px-2 text-[var(--accent)]" href={editor.getAttributes('link').href} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={13} className="flex-none" />
                <span className="truncate">{editor.getAttributes('link').href}</span>
              </a>
              <button className="ui-icon-btn !h-7 !w-7" title="Edit link" onClick={openLink}>
                <Pencil size={13} />
              </button>
              <button className="ui-icon-btn !h-7 !w-7" title="Remove link" onClick={() => editor.chain().focus().extendMarkRange('link').unsetLink().run()}>
                <Unlink size={13} />
              </button>
            </div>
          </BubbleMenu>
          <EditorContextMenu editor={editor} document onComment={addComment} onLink={openLink} onToast={showToast} onIgnore={ignoreIssue} onAddMarker={addMarkerAt} />
        </main>

        {prefs.rightOpen && !focusMode && (
          <aside className="sidebar-right flex w-80 flex-none flex-col border-l border-[var(--border)] bg-[var(--panel-2)]">
            <div className="flex flex-none gap-1 px-3 pt-3 pb-2">
              {(['thesaurus', 'notes'] as const).map((t) => (
                <button key={t} className={`ui-btn !h-7 flex-1 justify-center !text-[12.5px] ${prefs.docTab === t ? 'active' : 'text-[var(--muted)]'}`} onClick={() => setPrefs({ ...prefs, docTab: t })}>
                  {t === 'thesaurus' ? 'Thesaurus' : 'Notes'}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1">
              {prefs.docTab === 'notes' ? <NotesPanel generalOnly notes={script.notes as StoryNotes} characters={[]} locations={[]} onChange={(notes) => update({ notes })} /> : <ThesaurusPanel editor={editor} noun="document" />}
            </div>
          </aside>
        )}
      </div>

      <footer
        className={`flex h-8 flex-none items-center gap-4 border-t border-[var(--border)] px-4 text-[12px] text-[var(--muted)] tabular-nums ${focusMode ? 'border-transparent bg-transparent opacity-0 transition-opacity hover:opacity-100' : 'bg-[var(--panel)]'}`}
      >
        <span>
          Page {currentPage} of {pages}
        </span>
        <span>{selectedWords ? `${selectedWords.toLocaleString()} of ${words.toLocaleString()} words` : `${words.toLocaleString()} ${words === 1 ? 'word' : 'words'}`}</span>
        {leftOff && (
          <button className="flex items-center gap-1 hover:text-[var(--text)]" title="Jump to where you left off" onClick={() => goToBookmark(editor, LEFT_OFF_ID)}>
            <Bookmark size={12} /> Left off
          </button>
        )}
        <button className="flex items-center gap-1 hover:text-[var(--text)]" title="Back to the top of the document" onClick={() => scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}>
          <ArrowUp size={12} /> Top
        </button>
        <span className="flex-1" />
        <ZoomControl zoom={prefs.zoom} effective={zoom} onChange={setZoom} />
        <span className={saveState === 'failed' ? 'font-semibold text-[#e5484d]' : ''}>{saveState === 'saved' ? 'Saved on this device' : saveState === 'saving' ? 'Saving…' : 'Not saved'}</span>
        {focusMode && (
          <button className="ui-btn !h-6" onClick={() => setFocusMode(false)}>
            Exit focus (Esc)
          </button>
        )}
      </footer>

      <input
        ref={fileInput}
        type="file"
        accept={IMPORT_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) void onImport(f)
          e.target.value = ''
        }}
      />
      <input
        ref={pictureInput}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          picturesRef.current?.([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />

      {link && <LinkModal {...link} onSave={applyLink} onClose={() => setLink(null)} />}
      {modal === 'setup' && <PageSetupModal settings={settings} onSave={(d: DocSettings) => update({ doc: d })} onClose={() => setModal(null)} />}
      {modal === 'help' && <DocumentHelp onClose={() => setModal(null)} />}
      {modal === 'export' && (
        <DocumentExport
          getScript={current}
          download={download}
          onDone={() => {
            markExported(script.id)
            setTick((t) => t + 1)
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'drafts' && <DraftsModal scriptId={script.id} pages={pages} noun="document" getContent={() => editor.getJSON() as { content?: unknown[] }} onRestoreLine={restoreLine} onRestoreDraft={restoreDraft} onClose={() => setModal(null)} />}
      {modal === 'drive' && <DriveModal document lastBackup={script.drive?.lastBackup} onBackup={backupToDrive} onRestore={restoreFromDrive} onClose={() => setModal(null)} />}
      {modal === 'account' && <AccountModal files={files} onClose={() => setModal(null)} />}

      {toast && <div className="fixed bottom-12 left-1/2 z-[200] max-w-[90vw] -translate-x-1/2 rounded-lg bg-[#1d1f23] px-4 py-2.5 text-[13px] text-white shadow-xl">{toast}</div>}
    </div>
  )
}

function HeaderFooterLine({ zones, style }: { zones: Zones; style: CSSProperties }) {
  return (
    <div className="doc-hf" style={style} aria-hidden="true">
      <span>{zones.left}</span>
      <span>{zones.center}</span>
      <span>{zones.right}</span>
    </div>
  )
}

function LinkModal({ href, text, needsText, onSave, onClose }: { href: string; text: string; needsText: boolean; onSave: (href: string, text: string) => void; onClose: () => void }) {
  const [url, setUrl] = useState(href)
  const [label, setLabel] = useState(text)
  return (
    <Modal title={href ? 'Edit link' : 'Add link'} onClose={onClose} width={420}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          onSave(url, label)
        }}
      >
        {needsText && <input className="ui-input" placeholder="Text to show" aria-label="Text to show" value={label} onChange={(e) => setLabel(e.target.value)} />}
        <input autoFocus className="ui-input" placeholder="Web or email address" aria-label="Link address" value={url} onChange={(e) => setUrl(e.target.value)} />
        <div className="flex justify-end gap-2">
          <button type="button" className="ui-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="ui-btn !bg-[var(--accent)] !text-white disabled:opacity-50" disabled={!url.trim()}>
            Apply
          </button>
        </div>
      </form>
    </Modal>
  )
}
