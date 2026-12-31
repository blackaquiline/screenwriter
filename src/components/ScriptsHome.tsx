import { useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Cloud, CloudOff, Download, FileText, HardDrive, Plus, RefreshCw, Trash2, Upload, X } from 'lucide-react'
import { CLOUD_ENABLED, flush, getCloudStatus, onCloudStatus, type CloudStatus } from '../lib/cloud'
import { applyCastColors, stripColors } from '../lib/docModel'
import { exportFdx } from '../lib/fdx'
import { exportFountain } from '../lib/fountain'
import { blockText, paginate } from '../lib/layout'
import { loadPdf, pdfErrorMessage } from '../lib/pdfLoader'
import { coverFor } from '../lib/cover'
import { FREE_MODE, cloudQueue, deleteScript, lastExported, listScripts, loadScript, markExported } from '../lib/storage'
import type { Block, ElementType, Run, Script } from '../lib/types'
import { countWords, documentText } from '../lib/document'
import { safeName } from '../lib/download'
import { DocumentExport } from './DocumentExport'
import { KindIcon } from './FilesMenu'
import { Modal, Toggle } from './Popover'

type JNode = { type?: string; text?: string; attrs?: Record<string, unknown>; marks?: { type: string; attrs?: Record<string, unknown> }[]; content?: JNode[] }

/** Read a stored TipTap document into blocks without mounting an editor. */
function jsonToBlocks(doc: unknown): Block[] {
  return (((doc as JNode)?.content ?? []) as JNode[]).map((node) => {
    const runs: Run[] = []
    for (const c of node.content ?? []) {
      if (c.type === 'hardBreak') runs.push({ text: '\n' })
      else if (c.type === 'text') {
        const r: Run = { text: c.text ?? '' }
        for (const m of c.marks ?? []) {
          if (m.type === 'bold') r.b = true
          else if (m.type === 'italic') r.i = true
          else if (m.type === 'underline') r.u = true
          else if (m.type === 'textStyle') {
            if (m.attrs?.color) r.color = m.attrs.color as string
            if (m.attrs?.backgroundColor) r.bg = m.attrs.backgroundColor as string
          }
        }
        runs.push(r)
      }
    }
    return { type: ((node.attrs?.type as ElementType) ?? 'action') as ElementType, runs }
  })
}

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

/**
 * The files homepage: every script and document this person has, with its length and when it was last
 * changed, plus export and delete. Scripts live in this browser; for signed-in people they are
 * also saved to the site (and scripts saved from other computers are pulled in when the app opens),
 * so this list covers both.
 */
export function ScriptsHome({
  currentId,
  getCurrent,
  onOpen,
  onNew,
  onImport,
  onDeleted,
  download,
  onClose,
}: {
  currentId: string
  /** The open script with its latest, possibly unsaved, typing. */
  getCurrent: () => Script
  onOpen: (s: Script) => void
  onNew: (kind: 'script' | 'document') => void
  onImport: () => void
  onDeleted: (id: string) => void
  download: (name: string, blob: Blob) => Promise<void> | void
  onClose: () => void
}) {
  const [tick, setTick] = useState(0)
  const [cloud, setCloud] = useState<CloudStatus>(getCloudStatus)
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'updatedAt', desc: true })
  const [query, setQuery] = useState('')
  const [show, setShow] = useState<'all' | 'script' | 'document'>('all')
  const [exporting, setExporting] = useState<Script | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<Row | null>(null)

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
    const list = rows.filter((r) => (show === 'all' || (r.kind ?? 'script') === show) && (!q || `${r.title} ${r.author}`.toLowerCase().includes(q)))
    const dir = sort.desc ? -1 : 1
    return [...list].sort((a, b) => {
      if (sort.key === 'title') return dir * a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
      return dir * (a[sort.key] - b[sort.key])
    })
  }, [rows, query, sort, show])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !exporting && !confirmDelete) onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose, exporting, confirmDelete])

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

  return (
    <div className="fixed inset-0 z-[90] flex flex-col bg-[var(--app)] text-[var(--text)]" role="dialog" aria-label="Your scripts and documents">
      <header className="flex h-12 flex-none items-center gap-2 border-b border-[var(--border)] bg-[var(--panel)] px-3">
        <FileText size={16} className="text-[var(--muted)]" />
        <h1 className="text-[15px] font-semibold">Your scripts and documents</h1>
        <span className="text-[12px] text-[var(--muted)]">{rows.length}</span>
        <div className="flex-1" />
        <button className="ui-btn" onClick={onImport}>
          <Upload size={14} /> Import
        </button>
        <button className="ui-btn border border-[var(--border)]" onClick={() => onNew('document')}>
          <Plus size={14} /> New document
        </button>
        <button className="ui-btn !bg-[var(--accent)] !text-white" onClick={() => onNew('script')}>
          <Plus size={14} /> New script
        </button>
        <button className="ui-icon-btn" title="Back to writing (Esc)" aria-label="Close" onClick={onClose}>
          <X size={17} />
        </button>
      </header>

      <div className="thin-scroll flex-1 overflow-auto p-4 sm:p-6">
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
            <span className="text-[12px] text-[var(--muted)]">
              {CLOUD_ENABLED
                ? 'Your files are saved in this browser and to the site, so they follow you to other computers.'
                : FREE_MODE
                  ? 'Free version: files are kept in this browser only. Export copies to keep them safe.'
                  : 'Files are saved in this browser.'}
            </span>
          </div>

          <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--panel)]">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-[var(--border)] bg-[var(--panel-2)] text-[12px] text-[var(--muted)]">
                <tr>
                  {header('title', 'Title')}
                  {header('pages', 'Pages', 'w-20')}
                  <th className="hidden w-20 px-3 py-2 font-medium md:table-cell">Scenes</th>
                  {header('updatedAt', 'Modified', 'w-48')}
                  <th className="hidden w-40 px-3 py-2 font-medium sm:table-cell">Saved</th>
                  <th className="w-44 px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const st = saved(r)
                  const open = r.id === currentId
                  const canDelete = !(open && FREE_MODE)
                  return (
                    <tr key={r.id} className={`border-b border-[var(--border)] last:border-0 hover:bg-[var(--hover)] ${open ? 'bg-[var(--panel-2)]' : ''}`}>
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
                          {[r.kind === 'document' ? 'Document' : 'Script', r.author && `by ${r.author}`, `${r.words.toLocaleString()} words`, `created ${new Date(r.createdAt).toLocaleDateString()}`].filter(Boolean).join(' · ')}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 tabular-nums">{r.pages}</td>
                      <td className="hidden px-3 py-2.5 tabular-nums md:table-cell">{r.kind === 'document' ? '' : r.scenes}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap" title={new Date(r.updatedAt).toLocaleString()}>
                        {when(r.updatedAt)}
                      </td>
                      <td className="hidden px-3 py-2.5 sm:table-cell" title={st.hint}>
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
                            <Download size={13} /> Export
                          </button>
                          <button
                            className="ui-icon-btn !h-7 !w-7 hover:!text-[#e5484d]"
                            title={canDelete ? `Delete ${r.kind ?? 'script'}` : 'Open another file before deleting this one'}
                            aria-label={`Delete ${r.title}`}
                            disabled={!canDelete}
                            style={canDelete ? undefined : { opacity: 0.35, cursor: 'not-allowed' }}
                            onClick={() => setConfirmDelete(r)}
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
                    <td colSpan={6} className="px-3 py-10 text-center text-[var(--muted)]">
                      {rows.length ? 'Nothing matches your search.' : 'No files yet.'}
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

      {confirmDelete && (
        <Modal title={confirmDelete.kind === 'document' ? 'Delete document?' : 'Delete script?'} onClose={() => setConfirmDelete(null)} width={420}>
          <p className="text-[13.5px] leading-relaxed">
            <strong>{confirmDelete.title}</strong> ({confirmDelete.pages} {confirmDelete.pages === 1 ? 'page' : 'pages'}, last changed {when(confirmDelete.updatedAt)}) will be deleted
            {CLOUD_ENABLED ? ' from this browser and from your cloud saves on every computer.' : ' from this browser.'}
          </p>
          <p className="mt-2 text-[12.5px] text-[var(--muted)]">This can't be undone. Export a copy first if you might want it later.</p>
          <div className="mt-5 flex justify-end gap-2">
            <button className="ui-btn" onClick={() => setConfirmDelete(null)} autoFocus>
              Cancel
            </button>
            <button
              className="ui-btn !bg-[#e5484d] !text-white"
              onClick={() => {
                const id = confirmDelete.id
                deleteScript(id)
                setConfirmDelete(null)
                onDeleted(id)
                setTick((n) => n + 1)
                if (CLOUD_ENABLED) void flush()
              }}
            >
              <Trash2 size={13} /> Delete
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}

function ExportScriptModal({ script, download, onClose }: { script: Script; download: (name: string, blob: Blob) => Promise<void>; onClose: () => void }) {
  const [includeTitle, setIncludeTitle] = useState(true)
  const [sceneNumbers, setSceneNumbers] = useState(script.settings.sceneNumbers)
  const [clean, setClean] = useState(script.settings.exportClean)
  const [boldScenes, setBoldScenes] = useState(!!script.settings.boldSceneHeadings)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const blocks = useMemo(() => jsonToBlocks(script.content), [script])
  const name = safeName(script.titlePage.title)

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      onClose()
    } catch (e) {
      console.error('Export failed', e)
      setError(pdfErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const pdf = () =>
    run(async () => {
      const { buildPdf } = await loadPdf()
      const colored = applyCastColors(blocks, { cast: script.cast, autoColor: script.settings.autoColor, autoColorInText: script.settings.autoColorInText })
      const blob = await buildPdf(clean ? stripColors(colored) : colored, { titlePage: script.titlePage, cover: script.cover ? coverFor(script) : undefined, includeTitlePage: includeTitle, sceneNumbers, clean, boldSceneHeadings: boldScenes })
      await download(`${name}.pdf`, blob)
    })
  const fdx = () => run(() => download(`${name}.fdx`, new Blob([exportFdx(blocks, script.titlePage, sceneNumbers)], { type: 'application/xml' })))
  const fountain = () =>
    run(() => download(`${name}.fountain`, new Blob([exportFountain(blocks, script.titlePage, sceneNumbers)], { type: 'text/plain;charset=utf-8' })))

  return (
    <Modal title={`Export "${script.titlePage.title || 'Untitled'}"`} onClose={onClose} width={420}>
      <div className="space-y-1">
        <Toggle on={includeTitle} onChange={setIncludeTitle} label="Include title page" hint="PDF only" />
        <Toggle on={sceneNumbers} onChange={setSceneNumbers} label="Scene numbers" />
        <Toggle on={boldScenes} onChange={setBoldScenes} label="Bold scene headings" hint="PDF only" />
        <Toggle on={clean} onChange={setClean} label="Print/Export Clean" hint="On: plain black text. Off: keep your text colors, highlights and character colors." />
      </div>
      <div className="mt-5 grid grid-cols-3 gap-2">
        <button disabled={busy} className="ui-btn justify-center !bg-[var(--accent)] !text-white" onClick={pdf}>
          PDF
        </button>
        <button disabled={busy} className="ui-btn justify-center border border-[var(--border)]" onClick={fdx}>
          Final Draft
        </button>
        <button disabled={busy} className="ui-btn justify-center border border-[var(--border)]" onClick={fountain}>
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
