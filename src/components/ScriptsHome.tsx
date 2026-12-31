import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, Cloud, CloudOff, Copy, Download, FileText, HardDrive, Plus, RefreshCw, Trash2, Upload, X } from 'lucide-react'
import { CLOUD_ENABLED, flush, getCloudStatus, onCloudStatus, type CloudStatus } from '../lib/cloud'
import { buildScriptFile, buildZip, defaultExportOptions, jsonToBlocks, type DocumentFormat, type ScriptFormat } from '../lib/exportFiles'
import { blockText, paginate } from '../lib/layout'
import { pdfErrorMessage } from '../lib/pdfLoader'
import { FREE_MODE, cloudQueue, deleteScript, duplicateOf, lastExported, listScripts, loadScript, markExported, saveOtherScript, setArchived } from '../lib/storage'
import type { Script } from '../lib/types'
import { countWords, documentText } from '../lib/document'
import { safeName } from '../lib/download'
import { DocumentExport } from './DocumentExport'
import { KindIcon } from './FilesMenu'
import { Modal, Toggle } from './Popover'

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
}

function details(s: Script): Row {
  if (s.kind === 'document')
    return {
      kind: 'document',
      id: s.id,
      title: s.titlePage.title || 'Untitled',
      author: s.titlePage.author,
      pages: s.pages ?? 1,
      scenes: 0,
      words: countWords(documentText(s.content)),
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      archivedAt: s.archivedAt,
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

/** What the file list needs from the editor that shows it. */
export interface FilesProps {
  currentId: string
  /** The open script with its latest, possibly unsaved, typing. */
  getCurrent: () => Script
  onOpen: (s: Script) => void
  onNew: (kind: 'script' | 'document') => void
  onImport: () => void
  onDeleted: (id: string) => void
  /** Archive (a time) or restore (undefined) the open file. The editor holds its latest copy, so it does the saving. */
  onArchiveCurrent: (archivedAt: number | undefined) => void
  download: (name: string, blob: Blob) => Promise<void> | void
}

/**
 * The files homepage: every script and document this person has, with its length and when it was last
 * changed, plus export, archive and delete, one at a time or for several selected files. Scripts live in this browser; for signed-in people they are
 * also saved to the site (and scripts saved from other computers are pulled in when the app opens),
 * so this list covers both. "embedded" drops the header, for the Account window (AccountModal.tsx).
 */
export function ScriptsHome({
  currentId,
  getCurrent,
  onOpen,
  onNew,
  onImport,
  onDeleted,
  onArchiveCurrent,
  download,
  onClose,
  embedded = false,
}: FilesProps & { onClose: () => void; embedded?: boolean }) {
  const [tick, setTick] = useState(0)
  const [cloud, setCloud] = useState<CloudStatus>(getCloudStatus)
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'updatedAt', desc: true })
  const [query, setQuery] = useState('')
  const [show, setShow] = useState<'all' | 'script' | 'document'>('all')
  const [exporting, setExporting] = useState<Script | null>(null)
  const [exportingMany, setExportingMany] = useState<Script[] | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<Row[] | null>(null)
  const [archiveView, setArchiveView] = useState(false)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  /** Last row ticked, so shift-click can tick everything between. */
  const anchor = useRef<string | null>(null)
  const [notice, setNotice] = useState<{ text: string; undo?: () => void } | null>(null)

  useEffect(() => onCloudStatus(setCloud), [])

  const load = (id: string) => (id === currentId ? getCurrent() : loadScript(id))

  const rows = useMemo(() => {
    void tick // re-read after an export or delete, and after each cloud sync
    const out: Row[] = []
    for (const m of listScripts()) {
      const s = load(m.id)
      if (s) out.push(details(s))
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, currentId, cloud.lastSync])

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = rows.filter((r) => !!r.archivedAt === archiveView && (show === 'all' || (r.kind ?? 'script') === show) && (!q || `${r.title} ${r.author}`.toLowerCase().includes(q)))
    const dir = sort.desc ? -1 : 1
    return [...list].sort((a, b) => {
      if (sort.key === 'title') return dir * a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
      return dir * (a[sort.key] - b[sort.key])
    })
  }, [rows, query, sort, show, archiveView])

  const archivedCount = rows.filter((r) => r.archivedAt).length
  // Only files you can see are acted on: ones hidden by the search or a filter don't count.
  const picked = shown.filter((r) => selected.has(r.id))
  const allPicked = picked.length > 0 && picked.length === shown.length
  const clearSelection = () => {
    setSelected(new Set())
    anchor.current = null
  }

  const modalOpen = !!(exporting || exportingMany || confirmDelete)
  const hasPicked = picked.length > 0
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || modalOpen) return
      if (hasPicked) setSelected(new Set())
      else onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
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

  const storageFull = "This browser's storage is full, so not every file could be changed. Delete a file you no longer need, then try again."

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
        saveOtherScript(duplicateOf(s))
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
    ids.forEach(deleteScript)
    setConfirmDelete(null)
    clearSelection()
    setNotice(null)
    setTick((n) => n + 1)
    // Once is enough: this opens another file if the open one was among them.
    onDeleted(ids.includes(currentId) ? currentId : ids[0])
    if (CLOUD_ENABLED) void flush()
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

  const actions = (
    <>
      <button className="ui-btn" onClick={onImport}>
        <Upload size={14} /> Import
      </button>
      <button className="ui-btn border border-[var(--border)]" onClick={() => onNew('document')}>
        <Plus size={14} /> New document
      </button>
      <button className="ui-btn !bg-[var(--accent)] !text-white" onClick={() => onNew('script')}>
        <Plus size={14} /> New script
      </button>
    </>
  )

  return (
    <div
      className={`flex flex-col bg-[var(--app)] text-[var(--text)] ${embedded ? 'h-full' : 'fixed inset-0 z-[90]'}`}
      {...(!embedded && { role: 'dialog', 'aria-label': 'Your scripts and documents' })}
    >
      {!embedded && (
        <header className="flex h-12 flex-none items-center gap-2 border-b border-[var(--border)] bg-[var(--panel)] px-3">
          <FileText size={16} className="text-[var(--muted)]" />
          <h1 className="text-[15px] font-semibold">Your scripts and documents</h1>
          <span className="text-[12px] text-[var(--muted)]">{rows.length - archivedCount}</span>
          <div className="flex-1" />
          {actions}
          <button className="ui-icon-btn" title="Back to writing (Esc)" aria-label="Close" onClick={onClose}>
            <X size={17} />
          </button>
        </header>
      )}

      <div className="thin-scroll @container flex-1 overflow-auto p-4 sm:p-6">
        <div className="mx-auto max-w-5xl">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <input className="ui-input !w-64" placeholder="Search by title or author" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search files" />
            <div className="flex rounded-lg bg-[var(--hover)] p-0.5" role="group" aria-label="Show">
              {(['all', 'script', 'document'] as const).map((k) => (
                <button key={k} aria-pressed={show === k} className={`rounded-md px-2.5 py-1 text-[12px] font-medium ${show === k ? 'bg-[var(--panel)] shadow-sm' : 'text-[var(--muted)]'}`} onClick={() => setShow(k)}>
                  {k === 'all' ? 'All' : k === 'script' ? 'Scripts' : 'Documents'}
                </button>
              ))}
            </div>
            <button
              aria-pressed={archiveView}
              title={archiveView ? 'Back to your files' : 'Files you have put away'}
              className={`ui-btn border border-[var(--border)] ${archiveView ? '!bg-[var(--accent-soft)] !text-[var(--accent)]' : ''}`}
              onClick={() => {
                setArchiveView((v) => !v)
                clearSelection()
                setNotice(null)
              }}
            >
              <Archive size={14} /> Archived {archivedCount > 0 && <span className="tabular-nums opacity-70">{archivedCount}</span>}
            </button>
            {embedded && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
          </div>

          {/* One fixed-height line, so ticking a file doesn't move the list. */}
          <div className="sticky -top-4 z-10 mb-2 flex min-h-10 flex-wrap items-center gap-1.5 bg-[var(--app)] py-1 text-[12px] sm:-top-6">
            {picked.length ? (
              <div className="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label="Selected files">
                <span className="mr-1 text-[13px] font-semibold" aria-live="polite">
                  {picked.length} selected
                </span>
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
            ) : notice ? (
              <span role="status" className="flex items-center gap-2 text-[13px]">
                {notice.text}
                {notice.undo && (
                  <button className="font-semibold text-[var(--accent)] hover:underline" onClick={notice.undo}>
                    Undo
                  </button>
                )}
              </span>
            ) : (
              <span className="text-[var(--muted)]">
                {archiveView
                  ? `Archived files are kept in full and stay out of your main list.${CLOUD_ENABLED ? ' They still count toward your cloud storage.' : ''}`
                  : CLOUD_ENABLED
                    ? 'Your files are saved in this browser and to the site, so they follow you to other computers.'
                    : FREE_MODE
                      ? 'Free version: files are kept in this browser only. Export copies to keep them safe.'
                      : 'Files are saved in this browser.'}
              </span>
            )}
          </div>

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
                  <th className="w-32 px-3 py-2 @min-[600px]:w-44" />
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const st = saved(r)
                  const open = r.id === currentId
                  const canDelete = !(open && FREE_MODE)
                  return (
                    <tr key={r.id} className={`border-b border-[var(--border)] last:border-0 hover:bg-[var(--hover)] ${selected.has(r.id) ? 'bg-[var(--accent-soft)]' : open ? 'bg-[var(--panel-2)]' : ''}`}>
                      <td className="py-2.5 pl-3">
                        <input
                          type="checkbox"
                          className="block h-4 w-4 cursor-pointer accent-[var(--accent)]"
                          aria-label={`Select ${r.title}`}
                          checked={selected.has(r.id)}
                          onChange={(e) => pick(r.id, !!(e.nativeEvent as MouseEvent).shiftKey)}
                        />
                      </td>
                      <td className="max-w-0 px-3 py-2.5">
                        <button
                          className="flex w-full items-center gap-2 text-left font-medium hover:text-[var(--accent)]"
                          title={`Open ${r.title}`}
                          onClick={() => {
                            const s = load(r.id)
                            if (s) onOpen(s)
                          }}
                        >
                          <KindIcon kind={r.kind} className="text-[var(--muted)]" />
                          <span className="truncate">{r.title}</span>
                          {open && <span className="flex-none rounded bg-[var(--accent-soft)] px-1.5 py-px text-[10.5px] font-semibold text-[var(--accent)]">Open</span>}
                        </button>
                        <span className="block truncate pl-[22px] text-[11.5px] text-[var(--muted)]">
                          {[r.kind === 'document' ? 'Document' : 'Script', r.author && `by ${r.author}`, `${r.words.toLocaleString()} words`, r.archivedAt ? `archived ${new Date(r.archivedAt).toLocaleDateString()}` : `created ${new Date(r.createdAt).toLocaleDateString()}`].filter(Boolean).join(' · ')}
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
                      {query.trim() || show !== 'all' ? 'Nothing matches your search.' : archiveView ? 'Nothing archived. Use Archive on a file to put it away without deleting it.' : archivedCount ? 'All your files are archived.' : 'No files yet.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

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
                These files will be deleted{CLOUD_ENABLED ? ' from this browser and from your cloud saves on every computer.' : ' from this browser.'}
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
              <strong>{confirmDelete[0].title}</strong> ({confirmDelete[0].pages} {confirmDelete[0].pages === 1 ? 'page' : 'pages'}, last changed {when(confirmDelete[0].updatedAt)}) will be deleted
              {CLOUD_ENABLED ? ' from this browser and from your cloud saves on every computer.' : ' from this browser.'}
            </p>
          )}
          {FREE_MODE && picked.length > 1 && picked.some((r) => r.id === currentId) && !confirmDelete.some((r) => r.id === currentId) && (
            <p className="mt-2 text-[12.5px]">The file you have open is kept. Open another file first to delete it.</p>
          )}
          <p className="mt-2 text-[12.5px] text-[var(--muted)]">
            This can't be undone. {archiveView ? 'Export a copy first' : 'Archive instead'} if you might want {confirmDelete.length > 1 ? 'them' : 'it'} later.
          </p>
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
    </div>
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
