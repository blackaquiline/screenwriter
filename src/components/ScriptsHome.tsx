import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Archive, ArchiveRestore, ArrowDown, ArrowLeft, ArrowUp, ChevronDown, ChevronRight, Clapperboard, Cloud, CloudOff, Copy, Download, FileText, Folder, FolderInput, FolderKanban, HardDrive, History, LayoutGrid, List, PenLine, Pencil, Pin, PinOff, Plus, RefreshCw, Trash2, Upload } from 'lucide-react'
import { binFiles, deleteForGood, listBin, restoreFiles } from '../lib/bin'
import { binChanged, CLOUD_ENABLED, flush, getCloudStatus, onCloudStatus, type CloudStatus } from '../lib/cloud'
import { buildScriptFile, buildZip, defaultExportOptions, jsonToBlocks, type DocumentFormat, type ScriptFormat } from '../lib/exportFiles'
import { blockText, paginate } from '../lib/layout'
import { createContainer, moveFolder, moveInOrder, placeCopy, placeFiles, readLibrary, renameContainer, setContainerDeleted, setOrder, setProjectLook, setWorkingOn, useLibrary } from '../lib/library'
import { BIN_DAYS, BIN_MAX, childrenOf, getContainer, hasOrder, isWorkingOn, pathOf, placeOf, TOP, WORKING, workingIds, type Container, type ContainerRow } from '../lib/libraryModel'
import { pdfErrorMessage } from '../lib/pdfLoader'
import { FREE_MODE, NS, cloudQueue, currentFile, duplicateOf, lastExported, listFiles, loadScript, markExported, saveOtherScript, setArchived } from '../lib/storage'
import type { Script } from '../lib/types'
import { countWords, documentText } from '../lib/document'
import { safeName } from '../lib/download'
import { DocumentExport } from './DocumentExport'
import { CardMenu, ContainerCard, ContainerMenu, MenuItem, MoveModal, NameModal, NewContainerCard, PagePreview, startFileDrag, useFileDrop, type PreviewLine } from './FileCards'
import { ContainerIcon, ContainerTile, ProjectLookModal } from './ProjectIcon'
import { KindIcon } from './FilesMenu'
import { Modal, Popover, Toggle } from './Popover'
import { RecycleBin, type BinRow } from './RecycleBin'
import { ResetOrder, useReorder } from './Reorder'
import { WorkingCard, workingTag } from './WorkingOn'

interface Row {
  kind?: 'document'
  id: string
  title: string
  author: string
  pages: number
  scenes: number
  words: number
  createdAt: number
  updatedAt: number
  archivedAt?: number
  preview: PreviewLine[]
}

const PREVIEW_LINES = 14
const previewOf = (lines: PreviewLine[]) =>
  lines
    .filter((l) => l.text.trim())
    .slice(0, PREVIEW_LINES)
    .map((l) => ({ ...l, text: l.text.slice(0, 300) }))

function details(s: Script): Row {
  if (s.kind === 'document') {
    const text = documentText(s.content)
    return {
      kind: 'document',
      id: s.id,
      title: s.titlePage.title || 'Untitled',
      author: s.titlePage.author,
      pages: s.pages ?? 1,
      scenes: 0,
      words: countWords(text),
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      archivedAt: s.archivedAt,
      preview: previewOf(text.split('\n').map((t) => ({ type: 'text', text: t }))),
    }
  }
  const blocks = jsonToBlocks(s.content)
  const text = blocks.map(blockText).join(' ')
  return {
    id: s.id,
    title: s.titlePage.title || 'Untitled',
    author: s.titlePage.author,
    pages: blocks.some((b) => blockText(b).trim()) ? paginate(blocks).pages.length : 0,
    scenes: blocks.filter((b) => b.type === 'scene' && blockText(b).trim()).length,
    words: text.split(/\s+/).filter(Boolean).length,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    archivedAt: s.archivedAt,
    preview: previewOf(blocks.map((b) => ({ type: b.type, text: blockText(b) }))),
  }
}

const when = (t: number) => {
  if (!t) return ''
  const d = new Date(t)
  const sameDay = d.toDateString() === new Date().toDateString()
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return sameDay ? `Today, ${time}` : `${d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}, ${time}`
}

type SortKey = 'title' | 'pages' | 'updatedAt'
type Layout = 'grid' | 'list'
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** What the file list needs from the editor that shows it. */
export interface FilesProps {
  currentId: string
  /** The open script with its latest, possibly unsaved, typing. */
  getCurrent: () => Script
  onOpen: (s: Script) => void
  /** "into" is the project or folder being looked at, where the new file belongs. */
  onNew: (kind: 'script' | 'document', into?: string) => void
  onImport: (into?: string) => void
  onRename: (id: string, title: string) => void
  onDeleted: (id: string) => void
  /** Archive (a time) or restore (undefined) the open file. The editor holds its latest copy, so it does the saving. */
  onArchiveCurrent: (archivedAt: number | undefined) => void
  download: (name: string, blob: Blob) => Promise<void> | void
}

/**
 * The file list: every script and document this person has, with its length and when it was last
 * changed, plus export, archive, delete and the recycle bin, one at a time or for several selected files. Scripts live in this browser; for signed-in people they are
 * also saved to the site (and scripts saved from other computers are pulled in when the app opens),
 * so this list covers both. Files can be grouped in projects and folders (lib/library.ts).
 * Shown on the Home page (HomePage.tsx) and on the Files tab of the Account window (AccountModal.tsx).
 */
export function ScriptsHome({
  currentId,
  getCurrent,
  onOpen,
  onNew,
  onImport,
  onDeleted,
  onArchiveCurrent,
  onRename,
  download,
  onClose,
  name = 'files',
  defaultLayout = 'list',
  inside,
  onGo,
}: FilesProps & {
  onClose: () => void
  /** Each place that shows this list remembers its own layout. */
  name?: string
  defaultLayout?: Layout
  /** The open project or folder, where the page showing this keeps track of it. */
  inside?: string
  onGo?: (id: string | undefined) => void
}) {
  const library = useLibrary()
  const [ownInside, setOwnInside] = useState<string>()
  const wanted = onGo ? inside : ownInside
  const here = getContainer(library, wanted)
  const at = here ? wanted : undefined
  /** A project or folder, or the project around it. */
  const outerOf = (id: string | undefined): ContainerRow | null => {
    const outer = getContainer(library, id)?.parent ?? id
    const c = getContainer(library, outer)
    return outer && c ? { ...c, id: outer } : null
  }
  /** What the page is titled after: the open project, also from a folder inside it, or a folder that stands on its own. */
  const titled = outerOf(at)
  const [view, setView] = useState<'all' | 'projects' | 'files'>('all')
  const layoutKey = `${NS}:layout:${name}`
  const [layout, setLayoutState] = useState<Layout>(() => (localStorage.getItem(layoutKey) as Layout | null) ?? defaultLayout)
  const setLayout = (l: Layout) => {
    setLayoutState(l)
    try {
      localStorage.setItem(layoutKey, l)
    } catch {
      /* only a preference */
    }
  }
  const [naming, setNaming] = useState<{ title: string; initial?: string; action: string; save: (name: string) => void } | null>(null)
  const [styling, setStyling] = useState<ContainerRow | null>(null)
  const [moving, setMoving] = useState<{ files: Row[] } | { folder: ContainerRow } | null>(null)
  const [deletingContainer, setDeletingContainer] = useState<ContainerRow | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const [tick, setTick] = useState(0)
  const [cloud, setCloud] = useState<CloudStatus>(getCloudStatus)
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'updatedAt', desc: true })
  const [query, setQuery] = useState('')
  const [show, setShow] = useState<'all' | 'script' | 'document'>('all')
  const [exporting, setExporting] = useState<Script | null>(null)
  const [exportingMany, setExportingMany] = useState<Script[] | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<Row[] | null>(null)
  const [archiveView, setArchiveView] = useState(false)
  const [binView, setBinView] = useState(false)
  /** Files about to be deleted without a way back. "full" when they couldn't go to the recycle bin. */
  const [confirmGone, setConfirmGone] = useState<{ files: { id: string; title: string }[]; full?: boolean } | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  /** Last row ticked, so shift-click can tick everything between. */
  const anchor = useRef<string | null>(null)
  const sending = useRef<number | undefined>(undefined)
  const [notice, setNotice] = useState<{ text: string; undo?: () => void } | null>(null)

  useEffect(() => onCloudStatus(setCloud), [])
  // Going to a project or folder, also with Back, leaves the recycle bin.
  const [binAt, setBinAt] = useState(wanted)
  if (binAt !== wanted) {
    setBinAt(wanted)
    setBinView(false)
  }

  const load = (id: string) => (id === currentId ? getCurrent() : loadScript(id))

  const rows = useMemo(() => {
    void tick // re-read after an export, delete or restore, and after each cloud sync
    const out: Row[] = []
    for (const m of listFiles()) {
      const s = load(m.id)
      if (s) out.push(details(s))
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, currentId, cloud.lastSync, library.bin])

  const bin = useMemo(() => {
    void tick
    return listBin()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, cloud.lastSync, library.bin])
  const binRows = useMemo(
    () =>
      (binView ? bin : []).flatMap((m): BinRow[] => {
        const s = loadScript(m.id)
        return s ? [{ ...details(s), deletedAt: m.deletedAt, place: pathOf(library, placeOf(library, m.id)) }] : []
      }),
    [bin, binView, library],
  )

  const places = useMemo(() => new Map(rows.map((r) => [r.id, placeOf(library, r.id)])), [rows, library])
  const q = query.trim().toLowerCase()
  const atTop = !at && !q
  /** Files from different places in one list, so each says where it is. */
  const mixed = !!q || atTop

  const shown = useMemo(() => {
    const within = (place: string | undefined) => !at || place === at || getContainer(library, place)?.parent === at
    const visible = (r: Row) => {
      const place = places.get(r.id)
      if (q) return within(place)
      return !at || place === at
    }
    const list = rows.filter((r) => !!r.archivedAt === archiveView && visible(r) && (show === 'all' || (r.kind ?? 'script') === show) && (!q || `${r.title} ${r.author}`.toLowerCase().includes(q)))
    const dir = sort.desc ? -1 : 1
    return [...list].sort((a, b) => {
      if (sort.key === 'title') return dir * a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
      return dir * (a[sort.key] - b[sort.key])
    })
  }, [rows, places, library, at, q, sort, show, archiveView])

  const isIn = (r: Row, c: ContainerRow) => places.get(r.id) === c.id || getContainer(library, places.get(r.id))?.parent === c.id
  /** What a project or folder holds, counting only archived files in the Archive and only the others outside it. */
  const contents = (c: ContainerRow) => {
    const inIt = rows.filter((r) => !!r.archivedAt === archiveView && isIn(r, c))
    return { files: inIt.length, folders: childrenOf(library, c.id).length, changed: Math.max(0, ...inIt.map((r) => r.updatedAt)) }
  }
  const describe = (c: ContainerRow) => {
    const { files, folders, changed } = contents(c)
    if (archiveView) return [q && c.parent && pathOf(library, c.parent), plural(files, 'archived file')].filter(Boolean).join(' · ')
    return [q && c.parent && pathOf(library, c.parent), folders > 0 && plural(folders, 'folder'), files ? plural(files, 'file') : !folders && 'Empty', changed > 0 && when(changed)].filter(Boolean).join(' · ')
  }

  const containers = (() => {
    let list = at || q || view !== 'files' ? childrenOf(library, at) : []
    if (q) list = [...list, ...list.flatMap((c) => childrenOf(library, c.id))].filter((c) => c.name.toLowerCase().includes(q))
    // The Archive leaves out projects and folders with nothing archived in them.
    return archiveView ? list.filter((c) => contents(c).files > 0) : list
  })()

  const archivedCount = rows.filter((r) => r.archivedAt).length
  // Only files you can see are acted on: ones hidden by the search or a filter don't count.
  const picked = shown.filter((r) => selected.has(r.id))
  const allPicked = picked.length > 0 && picked.length === shown.length
  const pickedWorking = picked.every((r) => isWorkingOn(library, r.id))
  const clearSelection = () => {
    setSelected(new Set())
    anchor.current = null
  }

  const goTo = (id: string | undefined) => {
    clearSelection()
    setQuery('')
    setNotice(null)
    if (onGo) onGo(id)
    else setOwnInside(id)
  }

  const modalOpen = !!(exporting || exportingMany || confirmDelete || confirmGone || naming || styling || moving || deletingContainer)
  const hasPicked = binView ? binRows.some((r) => selected.has(r.id)) : picked.length > 0
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // An open menu closes itself first.
      if (e.key !== 'Escape' || modalOpen || root.current?.querySelector('.ui-menu')) return
      if (hasPicked) setSelected(new Set())
      else onClose()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [onClose, modalOpen, hasPicked])

  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), 10_000)
    return () => clearTimeout(t)
  }, [notice])

  const pick = (id: string, range: boolean) => {
    const next = new Set(selected)
    const on = !next.has(id)
    const from = range ? shown.findIndex((r) => r.id === anchor.current) : -1
    const to = shown.findIndex((r) => r.id === id)
    const ids = from < 0 ? [id] : shown.slice(Math.min(from, to), Math.max(from, to) + 1).map((r) => r.id)
    for (const x of ids) {
      if (on) next.add(x)
      else next.delete(x)
    }
    anchor.current = id
    setSelected(next)
  }

  const storageFull = "This browser's storage is full, so not every file could be changed. Delete a file you no longer need and empty the recycle bin, then try again."

  /** Changes to projects and folders: say what happened, offer to undo it, and send it to the site. */
  const organize = (change: () => void, text?: string, undo?: () => void, sendSoon = false) => {
    try {
      change()
      if (text) setNotice({ text, undo: undo && (() => organize(undo, 'Undone')) })
    } catch (e) {
      console.error('Organizing failed', e)
      setNotice({ text: storageFull })
    }
    if (!CLOUD_ENABLED) return
    clearTimeout(sending.current)
    if (sendSoon) sending.current = window.setTimeout(() => void flush(), 1500)
    else void flush()
  }

  /** Several moves in a row are sent to the site together. Leaving the page sends them too (lib/cloud.ts). */
  const rearrange = (group: string, shownIds: string[], nameOf: (id: string) => string) => (id: string, to: number) => {
    const before = readLibrary().orders[group]?.ids ?? []
    organize(
      () => moveInOrder(group, shownIds, id, to),
      `Moved "${nameOf(id)}" to place ${to + 1} of ${shownIds.length}`,
      () => setOrder(group, before),
      true,
    )
  }
  const resetOrder = (group: string, text: string) => {
    const before = readLibrary().orders[group]?.ids ?? []
    organize(
      () => setOrder(group, []),
      text,
      () => setOrder(group, before),
    )
  }

  const moveFiles = (ids: string[], to: string | undefined) => {
    const lib = readLibrary() // the folder may have been made a moment ago
    const before = ids.map((id) => ({ id, in: placeOf(lib, id) })).filter((m) => m.in !== to)
    clearSelection()
    if (!before.length) return
    const what = before.length === 1 ? `"${rows.find((r) => r.id === before[0].id)?.title ?? 'File'}"` : `${before.length} files`
    const from = before.every((m) => m.in === before[0].in) ? pathOf(lib, before[0].in) : 'projects and folders'
    organize(
      () => placeFiles(ids.map((id) => ({ id, in: to }))),
      to ? `Moved ${what} to ${pathOf(lib, to)}` : `Moved ${what} out of ${from}`,
      () => placeFiles(before),
    )
  }

  const newContainer = (kind: Container['kind']) => {
    const parent = kind === 'folder' && here?.kind === 'project' ? at : undefined
    setNaming({
      title: `New ${kind}${parent ? ` in ${here?.name}` : ''}`,
      action: 'Create',
      save: (n) =>
        organize(() => {
          createContainer(kind, n, parent)
          // Show it, wherever this was started from.
          setView((v) => (v === 'files' ? 'all' : v))
          setQuery('')
          setArchiveView(false)
          setBinView(false)
          if (at && !parent) goTo(undefined)
        }),
    })
  }

  const deleteContainer = (c: ContainerRow) => {
    setDeletingContainer(null)
    if (at && (at === c.id || here?.parent === c.id)) goTo(c.parent)
    organize(
      () => setContainerDeleted(c.id, true),
      `Deleted the ${c.kind} "${c.name}"`,
      () => setContainerDeleted(c.id, false),
    )
  }

  /** The free version has no Home page to show marked files on. */
  const canMark = !FREE_MODE && !archiveView
  const markWorking = (list: Row[], on: boolean) => {
    const ids = list.filter((r) => isWorkingOn(library, r.id) !== on).map((r) => r.id)
    clearSelection()
    if (!ids.length) return
    const what = ids.length === 1 ? `"${list.find((r) => r.id === ids[0])?.title}"` : `${ids.length} files`
    organize(
      () => setWorkingOn(ids, on),
      on ? `Added ${what} to Currently working on${name === 'home' ? '' : ' on the Home page'}` : `Removed ${what} from Currently working on`,
      () => setWorkingOn(ids, !on),
    )
  }

  const containerActions = {
    onRename: (c: ContainerRow) => setNaming({ title: `Rename ${c.kind}`, initial: c.name, action: 'Rename', save: (n) => organize(() => renameContainer(c.id, n)) }),
    onLook: setStyling,
    onMove: (c: ContainerRow) => setMoving({ folder: c }),
    onDelete: (c: ContainerRow) => {
      if (rows.some((r) => isIn(r, c)) || childrenOf(library, c.id).length) setDeletingContainer(c)
      else deleteContainer(c)
    },
  }

  const renameFile = (r: Row) =>
    setNaming({
      title: `Rename ${r.kind ?? 'script'}`,
      initial: r.title,
      action: 'Rename',
      save: (n) => {
        organize(() => onRename(r.id, n))
        setTick((t) => t + 1)
      },
    })

  const archive = (list: Row[], on: boolean, undoable = true) => {
    const done: Row[] = []
    let failed = false
    for (const r of list) {
      try {
        if (r.id === currentId) onArchiveCurrent(on ? Date.now() : undefined)
        else setArchived(r.id, on)
        done.push(r)
      } catch (e) {
        console.error('Archiving failed', e)
        failed = true
      }
    }
    clearSelection()
    setTick((n) => n + 1)
    const what = done.length === 1 ? `"${done[0].title}"` : `${done.length} files`
    setNotice(
      failed
        ? { text: storageFull }
        : { text: on ? `Archived ${what}` : `Moved ${what} back to your files`, undo: undoable ? () => archive(done, !on, false) : undefined },
    )
    if (CLOUD_ENABLED) void flush()
  }

  const duplicate = (list: Row[]) => {
    let n = 0
    let failed = false
    for (const r of list) {
      const s = load(r.id)
      if (!s) continue
      try {
        const copy = duplicateOf(s)
        saveOtherScript(copy)
        placeCopy(s.id, copy.id)
        n++
      } catch (e) {
        console.error('Duplicating failed', e)
        failed = true
        break
      }
    }
    clearSelection()
    setTick((t) => t + 1)
    setNotice({ text: failed ? storageFull : `Duplicated ${n} ${n === 1 ? 'file' : 'files'}${archiveView ? '. The copies are in your files, not the archive.' : ''}` })
    if (CLOUD_ENABLED) void flush()
  }

  const exportRows = (list: Row[]) => {
    const files = list.map((r) => load(r.id)).filter((s): s is Script => !!s)
    if (files.length === 1) setExporting(files[0])
    else if (files.length) setExportingMany(files)
  }

  const remove = (list: Row[]) => {
    const ids = list.map((r) => r.id)
    setConfirmDelete(null)
    try {
      binFiles(ids, ids.includes(currentId) ? getCurrent() : undefined)
    } catch (e) {
      console.error('Moving to the recycle bin failed', e)
      setConfirmGone({ files: list, full: true })
      return
    }
    setNotice({ text: `Moved ${nameList(list)} to the recycle bin`, undo: () => restore(list) })
    afterDelete(ids)
  }
  const nameList = (list: { title: string }[]) => (list.length === 1 ? `"${list[0].title}"` : `${list.length} files`)
  const afterDelete = (ids: string[]) => {
    clearSelection()
    setTick((n) => n + 1)
    // Once is enough: this opens another file if the open one was among them.
    onDeleted(ids.includes(currentId) ? currentId : ids[0])
    binChanged()
  }

  const restore = (list: { id: string; title: string; archivedAt?: number }[]) => {
    clearSelection()
    // Some may be gone by now, such as the oldest ones when the bin was over its limit.
    const inBinNow = new Set(listBin().map((m) => m.id))
    const back = list.filter((r) => inBinNow.has(r.id))
    try {
      restoreFiles(back.map((r) => r.id))
    } catch (e) {
      console.error('Restoring failed', e)
      setNotice({ text: storageFull })
      return
    }
    const lib = readLibrary()
    const place = back.length === 1 ? pathOf(lib, placeOf(lib, back[0].id)) : ''
    const where = back.length && back.every((r) => r.archivedAt) ? 'the Archive' : place || 'your files'
    setNotice({ text: back.length ? `Restored ${nameList(back)} to ${where}` : 'Nothing to restore: already restored or deleted for good.' })
    setTick((n) => n + 1)
    onDeleted('') // the page around this list has one more file now
    binChanged()
  }

  const removeForGood = (list: { id: string; title: string }[]) => {
    const ids = list.map((r) => r.id)
    setConfirmGone(null)
    try {
      deleteForGood(ids)
    } catch (e) {
      // The files are gone and the site will hear of it, but the mark for other computers didn't fit.
      console.error('Marking deleted files failed', e)
    }
    setNotice({ text: `Deleted ${nameList(list)} for good` })
    afterDelete(ids)
  }
  /** The free version keeps the open file, so nobody deletes work that exists nowhere else by accident. */
  const deletable = (list: Row[]) => list.filter((r) => !(FREE_MODE && r.id === currentId))

  const dirty = CLOUD_ENABLED ? cloudQueue.dirty() : new Set<string>()
  const inCloud = new Set(cloud.cloudIds ?? [])

  const saved = (r: Row) => {
    if (CLOUD_ENABLED) {
      if (dirty.has(r.id) || !inCloud.has(r.id))
        return { icon: <RefreshCw size={13} />, label: inCloud.has(r.id) ? 'Saving soon' : 'Not in cloud yet', hint: 'Changes are sent to the site about once a minute.' }
      return { icon: <Cloud size={13} />, label: 'Saved to cloud', hint: 'Available on any computer you sign in on.' }
    }
    if (FREE_MODE) {
      const t = lastExported(r.id)
      return t >= r.updatedAt - 1000
        ? { icon: <HardDrive size={13} />, label: 'This browser', hint: `Downloaded ${when(t)}` }
        : { icon: <CloudOff size={13} />, label: 'This browser only', hint: t ? `Changed since your last download (${when(t)})` : 'Never downloaded. Export a copy to keep it safe.' }
    }
    return { icon: <HardDrive size={13} />, label: 'This browser', hint: 'Saved in this browser.' }
  }

  const header = (key: SortKey, label: string, cls = '') => (
    <th className={`px-3 py-2 font-medium ${cls}`}>
      <button
        className="inline-flex items-center gap-1 hover:text-[var(--text)]"
        onClick={() => setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: key !== 'title' }))}
      >
        {label}
        {sort.key === key && (sort.desc ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
      </button>
    </th>
  )

  const openRow = (r: Row) => {
    const s = load(r.id)
    if (s) onOpen(s)
  }
  const fileMenu = (r: Row, order?: (close: () => void) => ReactNode) => {
    const deletableNow = deletable([r]).length > 0
    const working = isWorkingOn(library, r.id)
    return (
      <CardMenu label={`Options for ${r.title}`}>
        {(close) => {
          const run = (fn: () => void) => () => {
            close()
            fn()
          }
          return (
            <>
              {order?.(close)}
              {canMark && (
                <MenuItem icon={working ? <PinOff size={14} /> : <Pin size={14} />} title={working ? undefined : 'Show it under Currently working on, on the Home page'} onClick={run(() => markWorking([r], !working))}>
                  {working ? 'Stop working on' : 'Mark as working on'}
                </MenuItem>
              )}
              <MenuItem icon={<Pencil size={14} />} onClick={run(() => renameFile(r))}>
                Rename
              </MenuItem>
              <MenuItem icon={<FolderInput size={14} />} onClick={run(() => setMoving({ files: [r] }))}>
                Move to…
              </MenuItem>
              <MenuItem icon={<Copy size={14} />} onClick={run(() => duplicate([r]))}>
                Duplicate
              </MenuItem>
              <MenuItem icon={<Download size={14} />} onClick={run(() => exportRows([r]))}>
                Export
              </MenuItem>
              <MenuItem icon={archiveView ? <ArchiveRestore size={14} /> : <Archive size={14} />} onClick={run(() => archive([r], !archiveView))}>
                {archiveView ? 'Restore' : 'Archive'}
              </MenuItem>
              <MenuItem danger icon={<Trash2 size={14} />} disabled={!deletableNow} title={deletableNow ? undefined : 'Open another file before deleting this one'} onClick={run(() => setConfirmDelete([r]))}>
                Delete
              </MenuItem>
            </>
          )
        }}
      </CardMenu>
    )
  }
  const dragIds = (r: Row) => (selected.has(r.id) ? picked.map((x) => x.id) : [r.id])
  const checkbox = (r: Row) => (
    <input
      type="checkbox"
      className="block h-4 w-4 cursor-pointer accent-[var(--accent)]"
      aria-label={`Select ${r.title}`}
      checked={selected.has(r.id)}
      onChange={(e) => pick(r.id, !!(e.nativeEvent as MouseEvent).shiftKey)}
    />
  )
  /** The file Home's Continue button reopens. With a file open in the editor, that is the last viewed one. */
  const lastViewed = currentId || currentFile()?.id
  const viewedTag = (
    <span className="inline-flex flex-none items-center gap-1 rounded-full bg-[var(--accent)] px-2 py-0.5 text-[10.5px] leading-[1.4] font-semibold text-[var(--panel)]">
      {currentId ? <PenLine size={11} /> : <History size={11} />} {currentId ? 'Open now' : 'Last viewed'}
    </span>
  )
  const emptyText = () => {
    if (q || show !== 'all') return archiveView ? 'Nothing in the Archive matches your search.' : 'Nothing matches your search.'
    if (archiveView) {
      if (here) return `Nothing archived here in this ${here.kind}.`
      return 'The Archive is empty. Use Archive on a file to put it away without deleting it.'
    }
    if (here) return `No files in this ${here.kind} yet. Make one with New, or move files here.`
    return archivedCount ? 'All your files are archived.' : 'No files yet. Make one with New.'
  }
  const showFiles = !(atTop && view === 'projects')
  const showContainers = containers.length > 0 || (!archiveView && !q && (at ? here?.kind === 'project' : view !== 'files'))
  /** Files the writer marked, in their own order or newest mark first. An archived file keeps its mark, and is back here when it is restored. */
  const workingOn = workingIds(library).flatMap((id) => rows.find((r) => r.id === id && !r.archivedAt) ?? [])
  const workingOrder = useReorder(
    workingOn.map((r) => r.id),
    true,
    rearrange(WORKING, workingOn.map((r) => r.id), (id) => workingOn.find((r) => r.id === id)?.title ?? 'File'),
  )
  const containerGroup = at ?? TOP
  // A search or the Archive shows only some of them, so there they can't be rearranged.
  const containerOrder = useReorder(
    containers.map((c) => c.id),
    !q && !archiveView,
    rearrange(containerGroup, containers.map((c) => c.id), (id) => containers.find((c) => c.id === id)?.name ?? 'Folder'),
  )
  const showWorking = name === 'home' && atTop && !archiveView && showFiles && rows.some((r) => !r.archivedAt)
  /** Offered while nothing is marked. */
  const suggestion = rows.find((r) => r.id === lastViewed && !r.archivedAt)
  const workingPlace = (r: Row) => {
    const id = places.get(r.id)
    const c = getContainer(library, id)
    return c ? { kind: c.parent ? ('project' as const) : c.kind, path: pathOf(library, id), onOpen: () => goTo(id) } : undefined
  }
  const setArchive = (on: boolean) => {
    setArchiveView(on)
    setBinView(false)
    clearSelection()
    setNotice(null)
  }
  const setBin = (on: boolean) => {
    setBinView(on)
    setArchiveView(false)
    clearSelection()
    setNotice(null)
  }
  const noticeLine = notice && (
    <span role="status" className="flex items-center gap-2 text-[13px]">
      {notice.text}
      {notice.undo && (
        <button className="font-semibold text-[var(--accent)] hover:underline" onClick={notice.undo}>
          Undo
        </button>
      )}
    </span>
  )
  const heading = (text: string, reset?: ReactNode) => (
    <div className="mb-2 flex items-center gap-3">
      <h2 className="text-[12px] font-semibold text-[var(--muted)]">{text}</h2>
      {reset}
    </div>
  )

  return (
    <div ref={root} className={`flex h-full flex-col text-[var(--text)] ${binView ? 'bin-view' : archiveView ? 'archive-view' : ''} bg-[var(--app)]`}>
      {archiveView && (
        // Outside the scrolling part, so it stays in sight.
        <div className="flex flex-none flex-wrap items-center gap-x-3 gap-y-1.5 bg-[var(--archive)] px-4 py-2.5 text-[var(--archive-text)] sm:px-6">
          <Archive size={20} className="flex-none" />
          <div className="min-w-0 flex-1">
            <h1 className="text-[15px] leading-tight font-bold">You're in the Archive</h1>
            <p className="hidden text-[12px] opacity-85 sm:block">Files you put away. They are kept in full{CLOUD_ENABLED ? ', and still count toward your cloud storage' : ''}. Use Restore to bring one back.</p>
          </div>
          <button className="ui-btn flex-none border border-current/40 !text-inherit hover:!bg-black/10" onClick={() => setArchive(false)}>
            <ArrowLeft size={14} /> Back to your files
          </button>
        </div>
      )}
      {binView && (
        <div className="flex flex-none flex-wrap items-center gap-x-3 gap-y-1.5 bg-[var(--bin)] px-4 py-2.5 text-[var(--bin-text)] sm:px-6">
          <Trash2 size={20} className="flex-none" />
          <div className="min-w-0 flex-1">
            <h1 className="text-[15px] leading-tight font-bold">Recycle bin</h1>
            <p className="hidden text-[12px] opacity-85 sm:block">
              Deleted files stay here for {BIN_DAYS} days, then they are deleted for good{CLOUD_ENABLED ? ' on all your computers' : ''}. The bin holds up to {BIN_MAX} files.
            </p>
          </div>
          <button className="ui-btn flex-none border border-current/40 !text-inherit hover:!bg-black/10" onClick={() => setBin(false)}>
            <ArrowLeft size={14} /> Back to your files
          </button>
        </div>
      )}
      <div className="thin-scroll @container flex-1 overflow-auto p-4 sm:p-6">
        <div className="mx-auto max-w-6xl">
          {binView ? (
            <RecycleBin files={binRows} selected={selected} onSelect={setSelected} onRestore={restore} onDelete={(files) => setConfirmGone({ files })} notice={noticeLine} />
          ) : (
          <>
          {here && titled && (
            <header className="mb-5">
              <nav className="flex min-w-0 flex-wrap items-center gap-1 text-[13px]" aria-label="Breadcrumbs">
                <Crumb onClick={() => goTo(undefined)} onDropFiles={(ids) => moveFiles(ids, undefined)}>
                  {archiveView ? 'All archived files' : 'All files'}
                </Crumb>
                {here.parent && (
                  <>
                    <ChevronRight size={14} className="flex-none text-[var(--faint)]" />
                    <Crumb onClick={() => goTo(titled.id)} onDropFiles={(ids) => moveFiles(ids, titled.id)}>
                      {titled.name}
                    </Crumb>
                  </>
                )}
                <ChevronRight size={14} className="flex-none text-[var(--faint)]" />
                <span aria-current="page" className="min-w-0 break-words">
                  {here.name}
                </span>
              </nav>
              <div className="mt-1.5 flex items-center gap-3">
                {titled.kind === 'project' ? (
                  <button className="flex-none rounded-lg hover:ring-2 hover:ring-[var(--accent)]" title="Change icon and color" aria-label={`Change icon and color of ${titled.name}`} onClick={() => setStyling(titled)}>
                    <ContainerTile c={titled} large />
                  </button>
                ) : (
                  <ContainerTile c={titled} large />
                )}
                <h1 className={`min-w-0 leading-tight font-bold break-words ${name === 'home' ? 'text-[26px] sm:text-[34px]' : 'text-[22px] sm:text-[26px]'}`}>
                  {here.parent ? (
                    <Crumb title onClick={() => goTo(titled.id)} onDropFiles={(ids) => moveFiles(ids, titled.id)}>
                      {titled.name}
                    </Crumb>
                  ) : (
                    titled.name
                  )}
                </h1>
                {!here.parent && <ContainerMenu c={titled} align="left" {...containerActions} />}
              </div>
              {here.parent && (
                <h2 className="mt-2 flex min-w-0 items-center gap-2 pl-14 text-[17px] font-semibold">
                  <ContainerIcon c={{ ...here, id: at! }} size={18} /> <span className="min-w-0 break-words">{here.name}</span>
                  <ContainerMenu c={{ ...here, id: at! }} align="left" {...containerActions} />
                </h2>
              )}
            </header>
          )}

          <div className="mb-3 flex flex-wrap items-center gap-3">
            <input className="ui-input !w-64" placeholder="Search by title or author" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search files" />
            {atTop && (
              <div className="flex rounded-lg bg-[var(--hover)] p-0.5" role="group" aria-label="Show">
                {(['all', 'projects', 'files'] as const).map((k) => (
                  <button
                    key={k}
                    aria-pressed={view === k}
                    className={`rounded-md px-2.5 py-1 text-[12px] font-medium ${view === k ? 'bg-[var(--panel)] shadow-sm' : 'text-[var(--muted)]'}`}
                    title={k === 'all' ? 'Projects, folders and every file' : k === 'projects' ? 'Projects and folders only' : 'Files only'}
                    onClick={() => {
                      setView(k)
                      clearSelection()
                    }}
                  >
                    {k === 'all' ? 'All' : k === 'projects' ? 'Projects' : 'Files'}
                  </button>
                ))}
              </div>
            )}
            {showFiles && (
              <select className="ui-input !w-auto" aria-label="Kind of file" value={show} onChange={(e) => setShow(e.target.value as typeof show)}>
                <option value="all">All types</option>
                <option value="script">Scripts</option>
                <option value="document">Documents</option>
              </select>
            )}
            <button
              aria-pressed={archiveView}
              title={archiveView ? 'Back to your files' : 'Files you have put away'}
              className={`ui-btn border border-[var(--border)] ${archiveView ? '!bg-[var(--archive)] !text-[var(--archive-text)]' : ''}`}
              onClick={() => setArchive(!archiveView)}
            >
              <Archive size={14} /> Archived {archivedCount > 0 && <span className="tabular-nums opacity-70">{archivedCount}</span>}
            </button>
            <button title="Files you deleted in the last two weeks" className="ui-btn border border-[var(--border)]" onClick={() => setBin(true)}>
              <Trash2 size={14} /> Recycle bin {bin.length > 0 && <span className="tabular-nums opacity-70">{bin.length}</span>}
            </button>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {showFiles && layout === 'grid' && (
                <select
                  className="ui-input !w-auto"
                  aria-label="Sort files by"
                  value={sort.key}
                  onChange={(e) => setSort({ key: e.target.value as SortKey, desc: e.target.value !== 'title' })}
                >
                  <option value="updatedAt">Last changed</option>
                  <option value="title">Title</option>
                  <option value="pages">Longest</option>
                </select>
              )}
              <div className="flex rounded-lg bg-[var(--hover)] p-0.5" role="group" aria-label="Layout">
                {(['grid', 'list'] as const).map((l) => (
                  <button key={l} aria-pressed={layout === l} aria-label={l === 'grid' ? 'Grid' : 'List'} title={l === 'grid' ? 'Grid' : 'List'} className={`rounded-md px-2 py-1 ${layout === l ? 'bg-[var(--panel)] shadow-sm' : 'text-[var(--muted)]'}`} onClick={() => setLayout(l)}>
                    {l === 'grid' ? <LayoutGrid size={15} /> : <List size={15} />}
                  </button>
                ))}
              </div>
              <Popover
                align="right"
                className="w-52"
                title="New file, project or folder"
                trigger={() => (
                  <span className="ui-btn !bg-[var(--accent)] !text-white">
                    <Plus size={14} /> New <ChevronDown size={14} />
                  </span>
                )}
              >
                {(close) => {
                  const run = (fn: () => void) => () => {
                    close()
                    fn()
                  }
                  return (
                    <>
                      <MenuItem icon={<Clapperboard size={14} />} onClick={run(() => onNew('script', at))}>
                        Script
                      </MenuItem>
                      <MenuItem icon={<FileText size={14} />} onClick={run(() => onNew('document', at))}>
                        Document
                      </MenuItem>
                      <div className="my-1 h-px bg-[var(--border)]" />
                      <MenuItem icon={<FolderKanban size={14} />} onClick={run(() => newContainer('project'))}>
                        Project
                      </MenuItem>
                      <MenuItem icon={<Folder size={14} />} onClick={run(() => newContainer('folder'))}>
                        Folder
                      </MenuItem>
                      <div className="my-1 h-px bg-[var(--border)]" />
                      <MenuItem icon={<Upload size={14} />} title="Word, HTML, Final Draft or Fountain" onClick={run(() => onImport(at))}>
                        Import a file…
                      </MenuItem>
                    </>
                  )
                }}
              </Popover>
            </div>
          </div>

          {/* One fixed-height line, so ticking a file doesn't move the list. */}
          <div className="sticky -top-4 z-10 mb-2 flex min-h-10 flex-wrap items-center gap-1.5 bg-[var(--app)] py-1 text-[12px] sm:-top-6">
            {picked.length ? (
              <div className="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label="Selected files">
                <span className="mr-1 text-[13px] font-semibold" aria-live="polite">
                  {picked.length} selected
                </span>
                {canMark && (
                  <BulkButton onClick={() => markWorking(picked, !pickedWorking)}>
                    {pickedWorking ? <PinOff size={14} /> : <Pin size={14} />} {pickedWorking ? 'Stop working on' : 'Working on'}
                  </BulkButton>
                )}
                <BulkButton onClick={() => setMoving({ files: picked })}>
                  <FolderInput size={14} /> Move
                </BulkButton>
                <BulkButton onClick={() => archive(picked, !archiveView)}>
                  {archiveView ? <ArchiveRestore size={14} /> : <Archive size={14} />} {archiveView ? 'Restore' : 'Archive'}
                </BulkButton>
                <BulkButton onClick={() => exportRows(picked)}>
                  <Download size={14} /> Export
                </BulkButton>
                <BulkButton onClick={() => duplicate(picked)}>
                  <Copy size={14} /> Duplicate
                </BulkButton>
                <BulkButton
                  danger
                  disabled={!deletable(picked).length}
                  title={deletable(picked).length ? undefined : 'Open another file before deleting this one'}
                  onClick={() => setConfirmDelete(deletable(picked))}
                >
                  <Trash2 size={14} /> Delete
                </BulkButton>
                <button className="ui-btn" onClick={clearSelection}>
                  Clear
                </button>
              </div>
            ) : noticeLine ? (
              noticeLine
            ) : (
              <span className="text-[var(--muted)]">
                {archiveView
                  ? `${plural(archivedCount, 'archived file')} in all`
                  : CLOUD_ENABLED
                    ? 'Your files are saved in this browser and to the site, so they follow you to other computers.'
                    : FREE_MODE
                      ? 'Free version: files are kept in this browser only. Export copies to keep them safe.'
                      : 'Files are saved in this browser.'}
              </span>
            )}
          </div>

          {showWorking && (
            <section className="mb-5" aria-label="Currently working on">
              {heading(
                'Currently working on',
                workingOn.length > 1 && hasOrder(library, WORKING) && <ResetOrder label="Newest first" onClick={() => resetOrder(WORKING, 'Sorted by newest first')} />,
              )}
              {workingOn.length ? (
                <div {...workingOrder.gridProps} className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,380px),1fr))] gap-4">
                  {workingOn.map((r) =>
                    workingOrder.wrap(
                      r.id,
                      <WorkingCard
                        file={r}
                        place={workingPlace(r)}
                        changed={when(r.updatedAt)}
                        load={load}
                        onOpen={() => openRow(r)}
                        menu={fileMenu(r, (close) => workingOrder.menu(r.id, close))}
                        grip={workingOrder.grip(r.id, r.title)}
                      />,
                    ),
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-dashed border-[var(--faint)] px-4 py-3 text-[13px] text-[var(--muted)]">
                  <span className="min-w-0 flex-1 basis-64">Nothing marked yet. In any file's menu, choose "Mark as working on" to keep it here with a preview of its title or first page.</span>
                  {suggestion && (
                    <button className="ui-btn max-w-full border border-[var(--border)] !bg-[var(--panel)]" onClick={() => markWorking([suggestion], true)}>
                      <Pin size={14} className="flex-none" /> <span className="truncate">Mark "{suggestion.title}"</span>
                    </button>
                  )}
                </div>
              )}
            </section>
          )}

          {showContainers && (
            <section className="mb-5">
              {showFiles &&
                heading(
                  here ? 'Folders' : 'Projects and folders',
                  !q && !archiveView && containers.length > 1 && hasOrder(library, containerGroup) && (
                    <ResetOrder label="Sort by name" onClick={() => resetOrder(containerGroup, 'Sorted by name')} />
                  ),
                )}
              <div {...containerOrder.gridProps} className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-3">
                {containers.map((c) =>
                  containerOrder.wrap(
                    c.id,
                    <ContainerCard
                      c={c}
                      detail={describe(c)}
                      onOpen={() => goTo(c.id)}
                      onDropFiles={(ids) => moveFiles(ids, c.id)}
                      grip={containerOrder.grip(c.id, c.name)}
                      order={(close) => containerOrder.menu(c.id, close)}
                      {...containerActions}
                    />,
                  ),
                )}
                {!q && !archiveView && <NewContainerCard kind={here ? 'folder' : 'project'} onClick={() => newContainer(here ? 'folder' : 'project')} />}
              </div>
            </section>
          )}

          {showFiles && (showContainers || showWorking) && heading(atTop ? (archiveView ? 'All archived files' : 'All files') : archiveView ? 'Archived files' : 'Files')}
          {showFiles && layout === 'grid' && !shown.length && <p className="rounded-xl border border-dashed border-[var(--border)] px-3 py-10 text-center text-[13px] text-[var(--muted)]">{emptyText()}</p>}
          {showFiles && layout === 'grid' && (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-4 pb-32">
              {shown.map((r) => {
                const st = saved(r)
                const where = mixed && pathOf(library, places.get(r.id))
                const whereIcon = where && outerOf(places.get(r.id))
                return (
                  <article
                    key={r.id}
                    draggable
                    onDragStart={(e) => startFileDrag(e, dragIds(r))}
                    className={`group relative rounded-xl border bg-[var(--panel)] hover:border-[var(--accent)] ${selected.has(r.id) ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]' : 'border-[var(--border)]'}`}
                  >
                    <button className="block w-full text-left" title={`Open ${r.title}`} onClick={() => openRow(r)}>
                      <span className="relative block h-36 overflow-hidden rounded-t-xl bg-[var(--hover)] pt-4">
                        <span className="absolute bottom-2 left-2 z-[1] flex flex-col items-start gap-1">
                          {canMark && isWorkingOn(library, r.id) && workingTag}
                          {r.id === lastViewed && viewedTag}
                        </span>
                        <PagePreview lines={r.preview} document={r.kind === 'document'} />
                      </span>
                      <span className="block border-t border-[var(--border)] p-3">
                        <span className="flex items-center gap-1.5 text-[13px] font-semibold">
                          <KindIcon kind={r.kind} className="text-[var(--muted)]" />
                          <span className="truncate">{r.title}</span>
                        </span>
                        <span className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-[var(--muted)]">
                          <span className="truncate">
                            {plural(r.pages, 'page')} · {when(r.updatedAt)}
                          </span>
                          <span className="ml-auto flex-none" title={`${st.label}. ${st.hint}`}>
                            {st.icon}
                          </span>
                        </span>
                        {where && (
                          <span className="mt-0.5 flex items-center gap-1 text-[11.5px] text-[var(--muted)]">
                            {whereIcon && <ContainerIcon c={whereIcon} size={12} />} <span className="truncate">{where}</span>
                          </span>
                        )}
                      </span>
                    </button>
                    <div className={`absolute top-2 left-2 rounded bg-[var(--panel)] p-1 shadow-sm focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100 ${hasPicked ? '' : 'opacity-0'}`}>{checkbox(r)}</div>
                    <div className="absolute top-1.5 right-1.5 rounded-md bg-[var(--panel)] shadow-sm">
                      {fileMenu(r)}
                    </div>
                  </article>
                )
              })}
            </div>
          )}

          {showFiles && layout === 'list' && (
          <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--panel)]">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-[var(--border)] bg-[var(--panel-2)] text-[12px] text-[var(--muted)]">
                <tr>
                  <th className="w-10 py-2 pl-3">
                    <input
                      type="checkbox"
                      className="block h-4 w-4 cursor-pointer accent-[var(--accent)]"
                      aria-label="Select all files shown"
                      checked={allPicked}
                      disabled={!shown.length}
                      ref={(el) => {
                        if (el) el.indeterminate = hasPicked && !allPicked
                      }}
                      onChange={() => (allPicked ? clearSelection() : setSelected(new Set(shown.map((r) => r.id))))}
                    />
                  </th>
                  {header('title', 'Title')}
                  {header('pages', 'Pages', 'hidden w-20 @min-[600px]:table-cell')}
                  <th className="hidden w-20 px-3 py-2 font-medium @min-[720px]:table-cell">Scenes</th>
                  {header('updatedAt', 'Modified', 'hidden w-48 @min-[600px]:table-cell')}
                  <th className="hidden w-40 px-3 py-2 font-medium @min-[600px]:table-cell">Saved</th>
                  <th className="w-40 px-3 py-2 @min-[600px]:w-60" />
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const st = saved(r)
                  const open = r.id === currentId
                  const canDelete = !(open && FREE_MODE)
                  return (
                    <tr key={r.id} draggable onDragStart={(e) => startFileDrag(e, dragIds(r))} className={`border-b border-[var(--border)] last:border-0 hover:bg-[var(--hover)] ${selected.has(r.id) ? 'bg-[var(--accent-soft)]' : open ? 'bg-[var(--panel-2)]' : ''}`}>
                      <td className="py-2.5 pl-3">
                        {checkbox(r)}
                      </td>
                      <td className="max-w-0 px-3 py-2.5">
                        <button
                          className="flex w-full items-center gap-2 text-left font-medium hover:text-[var(--accent)]"
                          title={`Open ${r.title}`}
                          onClick={() => openRow(r)}
                        >
                          <KindIcon kind={r.kind} className="text-[var(--muted)]" />
                          <span className="truncate">{r.title}</span>
                          {canMark && isWorkingOn(library, r.id) && workingTag}
                          {r.id === lastViewed && viewedTag}
                        </button>
                        <span className="block truncate pl-[22px] text-[11.5px] text-[var(--muted)]">
                          {[mixed && pathOf(library, places.get(r.id)), r.kind === 'document' ? 'Document' : 'Script', r.author && `by ${r.author}`, `${r.words.toLocaleString()} words`, r.archivedAt ? `archived ${new Date(r.archivedAt).toLocaleDateString()}` : `created ${new Date(r.createdAt).toLocaleDateString()}`].filter(Boolean).join(' · ')}
                        </span>
                      </td>
                      <td className="hidden px-3 py-2.5 tabular-nums @min-[600px]:table-cell">{r.pages}</td>
                      <td className="hidden px-3 py-2.5 tabular-nums @min-[720px]:table-cell">{r.kind === 'document' ? '' : r.scenes}</td>
                      <td className="hidden px-3 py-2.5 whitespace-nowrap @min-[600px]:table-cell" title={new Date(r.updatedAt).toLocaleString()}>
                        {when(r.updatedAt)}
                      </td>
                      <td className="hidden px-3 py-2.5 @min-[600px]:table-cell" title={st.hint}>
                        <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--muted)]">
                          {st.icon} {st.label}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex justify-end gap-1">
                          <button
                            className="ui-btn !h-7"
                            title={r.kind === 'document' ? 'Export as PDF, Word or plain text' : 'Export as PDF, Final Draft or Fountain'}
                            onClick={() => {
                              const s = load(r.id)
                              if (s) setExporting(s)
                            }}
                          >
                            <Download size={13} /> <span className="sr-only @min-[600px]:not-sr-only">Export</span>
                          </button>
                          {canMark && (
                            // Left out on phones, where ticking the file offers the same.
                            <button
                              className={`ui-icon-btn !hidden !h-7 !w-7 @min-[600px]:!inline-flex ${isWorkingOn(library, r.id) ? 'active' : ''}`}
                              title={isWorkingOn(library, r.id) ? 'Stop working on' : 'Mark as working on'}
                              aria-label={`Mark ${r.title} as working on`}
                              aria-pressed={isWorkingOn(library, r.id)}
                              onClick={() => markWorking([r], !isWorkingOn(library, r.id))}
                            >
                              <Pin size={14} />
                            </button>
                          )}
                          <button className="ui-icon-btn !h-7 !w-7" title="Move to a project or folder" aria-label={`Move ${r.title}`} onClick={() => setMoving({ files: [r] })}>
                            <FolderInput size={14} />
                          </button>
                          <button
                            className="ui-icon-btn !h-7 !w-7"
                            title={archiveView ? 'Restore to your files' : `Archive ${r.kind ?? 'script'}`}
                            aria-label={`${archiveView ? 'Restore' : 'Archive'} ${r.title}`}
                            onClick={() => archive([r], !archiveView)}
                          >
                            {archiveView ? <ArchiveRestore size={14} /> : <Archive size={14} />}
                          </button>
                          <button
                            className="ui-icon-btn !h-7 !w-7 hover:!text-[#e5484d]"
                            title={canDelete ? `Delete ${r.kind ?? 'script'}` : 'Open another file before deleting this one'}
                            aria-label={`Delete ${r.title}`}
                            disabled={!canDelete}
                            style={canDelete ? undefined : { opacity: 0.35, cursor: 'not-allowed' }}
                            onClick={() => setConfirmDelete([r])}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
                {!shown.length && (
                  <tr>
                    <td colSpan={7} className="px-3 py-10 text-center text-[var(--muted)]">
                      {emptyText()}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          )}
          </>
          )}
        </div>
      </div>

      {naming && (
        <NameModal
          title={naming.title}
          initial={naming.initial}
          action={naming.action}
          onSave={(n) => {
            setNaming(null)
            naming.save(n)
          }}
          onClose={() => setNaming(null)}
        />
      )}
      {styling && (
        <ProjectLookModal
          c={styling}
          onSave={(look) => {
            setStyling(null)
            if (look.icon === styling.icon && look.color === styling.color) return
            organize(
              () => setProjectLook(styling.id, look),
              `Changed the icon and color of "${styling.name}"`,
              () => setProjectLook(styling.id, styling),
            )
          }}
          onClose={() => setStyling(null)}
        />
      )}
      {moving && (
        <MoveModal
          title={'folder' in moving ? `Move the folder "${moving.folder.name}"` : moving.files.length === 1 ? `Move "${moving.files[0].title}"` : `Move ${moving.files.length} files`}
          folder={'folder' in moving}
          current={'folder' in moving ? moving.folder.parent : moving.files.every((r) => places.get(r.id) === places.get(moving.files[0].id)) ? places.get(moving.files[0].id) : ''}
          onMove={(to) => {
            setMoving(null)
            if ('files' in moving) return moveFiles(moving.files.map((r) => r.id), to)
            const { id, name: folder, parent } = moving.folder
            organize(
              () => moveFolder(id, to),
              `Moved the folder "${folder}"`,
              () => moveFolder(id, parent),
            )
          }}
          onError={() => {
            setMoving(null)
            setNotice({ text: storageFull })
          }}
          onClose={() => setMoving(null)}
        />
      )}
      {deletingContainer && (
        <Modal title={`Delete the ${deletingContainer.kind} "${deletingContainer.name}"?`} onClose={() => setDeletingContainer(null)} width={420}>
          <p className="text-[13.5px] leading-relaxed">
            <strong>Your files are kept.</strong>{' '}
            {deletingContainer.parent
              ? `Files in this folder move to the project "${getContainer(library, deletingContainer.parent)?.name}".`
              : deletingContainer.kind === 'project'
                ? 'The project and its folders go away, and the files in them go back to All files.'
                : 'Files in this folder go back to All files.'}
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <button className="ui-btn" onClick={() => setDeletingContainer(null)} autoFocus>
              Cancel
            </button>
            <button className="ui-btn !bg-[#e5484d] !text-white" onClick={() => deleteContainer(deletingContainer)}>
              <Trash2 size={13} /> Delete {deletingContainer.kind}
            </button>
          </div>
        </Modal>
      )}

      {exporting?.kind === 'document' && (
        <DocumentExport
          getScript={() => exporting}
          onDone={() => {
            markExported(exporting.id)
            setTick((n) => n + 1)
          }}
          download={download}
          onClose={() => setExporting(null)}
        />
      )}
      {exporting && exporting.kind !== 'document' && (
        <ExportScriptModal
          script={exporting}
          onClose={() => setExporting(null)}
          download={async (name, blob) => {
            await download(name, blob)
            markExported(exporting.id)
            setTick((n) => n + 1)
          }}
        />
      )}

      {exportingMany && (
        <ExportManyModal
          files={exportingMany}
          download={download}
          onDone={() => {
            exportingMany.forEach((s) => markExported(s.id))
            setTick((n) => n + 1)
          }}
          onClose={() => setExportingMany(null)}
        />
      )}

      {confirmDelete && (
        <Modal title={confirmDelete.length > 1 ? `Delete ${confirmDelete.length} files?` : confirmDelete[0].kind === 'document' ? 'Delete document?' : 'Delete script?'} onClose={() => setConfirmDelete(null)} width={420}>
          {confirmDelete.length > 1 ? (
            <>
              <p className="text-[13.5px] leading-relaxed">
                These files will move to the recycle bin{CLOUD_ENABLED ? ' on all your computers' : ''}.
              </p>
              <ul className="thin-scroll mt-2 max-h-48 list-disc overflow-y-auto pl-5 text-[13px] leading-relaxed">
                {confirmDelete.map((r) => (
                  <li key={r.id}>
                    <strong>{r.title}</strong> <span className="text-[var(--muted)]">({r.pages} {r.pages === 1 ? 'page' : 'pages'})</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-[13.5px] leading-relaxed">
              <strong>{confirmDelete[0].title}</strong> ({confirmDelete[0].pages} {confirmDelete[0].pages === 1 ? 'page' : 'pages'}, last changed {when(confirmDelete[0].updatedAt)}) will move to the recycle bin{CLOUD_ENABLED ? ' on all your computers' : ''}.
            </p>
          )}
          {FREE_MODE && picked.length > 1 && picked.some((r) => r.id === currentId) && !confirmDelete.some((r) => r.id === currentId) && (
            <p className="mt-2 text-[12.5px]">The file you have open is kept. Open another file first to delete it.</p>
          )}
          <p className="mt-2 text-[12.5px] text-[var(--muted)]">
            You can restore {confirmDelete.length > 1 ? 'them' : 'it'} for {BIN_DAYS} days. After that, {confirmDelete.length > 1 ? "they're" : "it's"} deleted for good.
            {!archiveView && ` To keep ${confirmDelete.length > 1 ? 'them' : 'it'} longer, use Archive instead.`}
          </p>
          {bin.length + confirmDelete.length > BIN_MAX && (
            <p className="mt-2 text-[12.5px]">
              The bin holds up to {BIN_MAX} files, so {bin.length + confirmDelete.length - BIN_MAX === 1 ? 'the oldest one' : `the ${bin.length + confirmDelete.length - BIN_MAX} oldest ones`} will be deleted for good now to make room.
            </p>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <button className="ui-btn" onClick={() => setConfirmDelete(null)} autoFocus>
              Cancel
            </button>
            <button className="ui-btn !bg-[#e5484d] !text-white" onClick={() => remove(confirmDelete)}>
              <Trash2 size={13} /> Delete{confirmDelete.length > 1 ? ` ${confirmDelete.length} files` : ''}
            </button>
          </div>
        </Modal>
      )}

      {confirmGone && (
        <Modal title={confirmGone.files.length > 1 ? `Delete ${confirmGone.files.length} files for good?` : `Delete "${confirmGone.files[0].title}" for good?`} onClose={() => setConfirmGone(null)} width={420}>
          {confirmGone.full && <p className="mb-2 text-[13.5px] leading-relaxed">This browser's storage is full, so there is no room to use the recycle bin.</p>}
          <p className="text-[13.5px] leading-relaxed">
            This removes {confirmGone.files.length > 1 ? 'them' : 'it'} and any draft snapshots from this browser{CLOUD_ENABLED ? ', and from the site and your other computers' : ''}. <strong>This can't be undone.</strong>
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <button className="ui-btn" onClick={() => setConfirmGone(null)} autoFocus>
              Cancel
            </button>
            <button className="ui-btn !bg-[#e5484d] !text-white" onClick={() => removeForGood(confirmGone.files)}>
              <Trash2 size={13} /> Delete for good
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}

function Crumb({ title = false, onClick, onDropFiles, children }: { title?: boolean; onClick: () => void; onDropFiles: (ids: string[]) => void; children: ReactNode }) {
  const { over, handlers } = useFileDrop(onDropFiles)
  return (
    <button {...handlers} className={`rounded text-left hover:text-[var(--accent)] ${title ? 'max-w-full break-words' : 'text-[var(--muted)]'} ${over ? 'ring-2 ring-[var(--accent)]' : ''}`} onClick={onClick}>
      {children}
    </button>
  )
}

function BulkButton({ danger, children, ...rest }: { danger?: boolean; disabled?: boolean; title?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button {...rest} className={`ui-btn border border-[var(--border)] !bg-[var(--panel)] disabled:cursor-not-allowed disabled:opacity-40 ${danger ? 'hover:!text-[#e5484d]' : ''}`}>
      {children}
    </button>
  )
}

const SCRIPT_FORMATS: [ScriptFormat, string][] = [
  ['pdf', 'PDF'],
  ['fdx', 'Final Draft'],
  ['fountain', 'Fountain'],
]
const DOCUMENT_FORMATS: [DocumentFormat, string][] = [
  ['pdf', 'PDF'],
  ['docx', 'Word'],
  ['txt', 'Plain text'],
]

/** Export several files as one .zip. Each script uses its own saved export settings. */
function ExportManyModal({ files, download, onDone, onClose }: { files: Script[]; download: (name: string, blob: Blob) => Promise<void> | void; onDone: () => void; onClose: () => void }) {
  const [scriptFormat, setScriptFormat] = useState<ScriptFormat>('pdf')
  const [docFormat, setDocFormat] = useState<DocumentFormat>('pdf')
  const [progress, setProgress] = useState<number | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const docs = files.filter((f) => f.kind === 'document').length
  const scripts = files.length - docs
  const busy = progress !== null

  const run = async () => {
    setProgress(0)
    setMessage(null)
    try {
      const { blob, missing } = await buildZip(files, { script: scriptFormat, document: docFormat }, setProgress)
      const d = new Date()
      const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      await download(`Screenwriter_${day}.zip`, blob)
      onDone()
      if (missing) setMessage(`Downloaded, but ${missing === 1 ? 'one picture' : `${missing} pictures`} couldn't be included because the site hosting ${missing === 1 ? 'it' : 'them'} doesn't allow it.`)
      else onClose()
    } catch (e) {
      console.error('Export failed', e)
      setMessage(pdfErrorMessage(e))
    } finally {
      setProgress(null)
    }
  }

  const choices = <T extends string>(label: string, options: [T, string][], value: T, set: (v: T) => void) => (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <span className="text-[13px]">{label}</span>
      <div className="flex rounded-lg bg-[var(--hover)] p-0.5" role="group" aria-label={`Format for ${label}`}>
        {options.map(([k, name]) => (
          <button key={k} disabled={busy} aria-pressed={value === k} className={`rounded-md px-2.5 py-1 text-[12px] font-medium ${value === k ? 'bg-[var(--panel)] shadow-sm' : 'text-[var(--muted)]'}`} onClick={() => set(k)}>
            {name}
          </button>
        ))}
      </div>
    </div>
  )

  return (
    <Modal title={`Export ${files.length} files`} onClose={onClose} width={440}>
      {scripts > 0 && choices(scripts === 1 ? '1 script' : `${scripts} scripts`, SCRIPT_FORMATS, scriptFormat, setScriptFormat)}
      {docs > 0 && choices(docs === 1 ? '1 document' : `${docs} documents`, DOCUMENT_FORMATS, docFormat, setDocFormat)}
      <p className="mt-2 text-[11.5px] leading-relaxed text-[var(--muted)]">They download together in one .zip file.{scripts > 0 && ' Each script uses its own scene number, bold heading and clean print settings.'}</p>
      <button disabled={busy} className="ui-btn mt-4 !h-10 w-full justify-center !bg-[var(--accent)] !text-white disabled:opacity-60" onClick={run}>
        {busy ? `Preparing ${Math.min((progress ?? 0) + 1, files.length)} of ${files.length}…` : 'Download .zip'}
      </button>
      {message && (
        <p role="alert" className="mt-3 text-[12px] leading-relaxed text-[var(--accent)]">
          {message}
        </p>
      )}
    </Modal>
  )
}

function ExportScriptModal({ script, download, onClose }: { script: Script; download: (name: string, blob: Blob) => Promise<void>; onClose: () => void }) {
  const [opts, setOpts] = useState(() => defaultExportOptions(script))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const name = safeName(script.titlePage.title)

  const run = async (format: ScriptFormat) => {
    setBusy(true)
    setError(null)
    try {
      await download(`${name}.${format}`, await buildScriptFile(script, format, opts))
      onClose()
    } catch (e) {
      console.error('Export failed', e)
      setError(pdfErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={`Export "${script.titlePage.title || 'Untitled'}"`} onClose={onClose} width={420}>
      <div className="space-y-1">
        <Toggle on={opts.includeTitle} onChange={(includeTitle) => setOpts({ ...opts, includeTitle })} label="Include title page" hint="PDF only" />
        <Toggle on={opts.sceneNumbers} onChange={(sceneNumbers) => setOpts({ ...opts, sceneNumbers })} label="Scene numbers" />
        <Toggle on={opts.boldScenes} onChange={(boldScenes) => setOpts({ ...opts, boldScenes })} label="Bold scene headings" hint="PDF only" />
        <Toggle on={opts.clean} onChange={(clean) => setOpts({ ...opts, clean })} label="Print/Export Clean" hint="On: plain black text. Off: keep your text colors, highlights and character colors." />
      </div>
      <div className="mt-5 grid grid-cols-3 gap-2">
        <button disabled={busy} className="ui-btn justify-center !bg-[var(--accent)] !text-white" onClick={() => run('pdf')}>
          PDF
        </button>
        <button disabled={busy} className="ui-btn justify-center border border-[var(--border)]" onClick={() => run('fdx')}>
          Final Draft
        </button>
        <button disabled={busy} className="ui-btn justify-center border border-[var(--border)]" onClick={() => run('fountain')}>
          Fountain
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-[12px] leading-relaxed text-[var(--accent)]">
          {error}
        </p>
      )}
    </Modal>
  )
}
