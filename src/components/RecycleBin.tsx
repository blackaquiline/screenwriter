import { RotateCcw, Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { BIN_DAYS, BIN_MAX, daysLeft } from '../lib/libraryModel'
import { KindIcon } from './FilesMenu'

export interface BinRow {
  id: string
  kind?: 'document'
  title: string
  pages: number
  archivedAt?: number
  deletedAt: number
  /** The project or folder it goes back to. */
  place: string
}

const timeLeft = (deletedAt: number) => {
  const days = daysLeft(deletedAt)
  return days === 0 ? 'Goes today' : days === 1 ? '1 day left' : `${days} days left`
}

/** Deleted files in the file list (ScriptsHome.tsx), last deleted first, with how long each one has left. */
export function RecycleBin({
  files,
  selected,
  onSelect,
  onRestore,
  onDelete,
  notice,
}: {
  files: BinRow[]
  selected: ReadonlySet<string>
  onSelect: (ids: Set<string>) => void
  onRestore: (files: BinRow[]) => void
  onDelete: (files: BinRow[]) => void
  /** What just happened, shown while nothing is ticked. */
  notice: ReactNode
}) {
  const picked = files.filter((f) => selected.has(f.id))
  const allPicked = picked.length > 0 && picked.length === files.length
  const toggle = (id: string) => {
    const next = new Set(selected)
    if (!next.delete(id)) next.add(id)
    onSelect(next)
  }
  const danger = 'ui-btn border border-[var(--border)] !bg-[var(--panel)] hover:!text-[#e5484d]'

  return (
    <>
      <div className="mb-2 flex min-h-10 flex-wrap items-center gap-1.5 text-[13px]">
        {picked.length ? (
          <div className="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label="Selected files">
            <span className="mr-1 font-semibold" aria-live="polite">
              {picked.length} selected
            </span>
            <button className="ui-btn border border-[var(--border)] !bg-[var(--panel)]" onClick={() => onRestore(picked)}>
              <RotateCcw size={14} /> Restore
            </button>
            <button className={danger} onClick={() => onDelete(picked)}>
              <Trash2 size={14} /> Delete for good
            </button>
            <button className="ui-btn" onClick={() => onSelect(new Set())}>
              Clear
            </button>
          </div>
        ) : (
          (notice ?? <span className="text-[12px] text-[var(--muted)]">{files.length === 1 ? '1 deleted file' : `${files.length} deleted files`}</span>)
        )}
        {files.length > 0 && (
          <button className={`${danger} ml-auto`} onClick={() => onDelete(files)}>
            <Trash2 size={14} /> Empty bin
          </button>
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
                  aria-label="Select all deleted files"
                  checked={allPicked}
                  disabled={!files.length}
                  ref={(el) => {
                    if (el) el.indeterminate = picked.length > 0 && !allPicked
                  }}
                  onChange={() => onSelect(new Set(allPicked ? [] : files.map((f) => f.id)))}
                />
              </th>
              <th className="px-3 py-2 font-medium">Title</th>
              <th className="hidden w-40 px-3 py-2 font-medium @min-[600px]:table-cell">Deleted</th>
              <th className="hidden w-32 px-3 py-2 font-medium @min-[600px]:table-cell">Time left</th>
              <th className="w-24 px-3 py-2 @min-[600px]:w-36" />
            </tr>
          </thead>
          <tbody>
            {files.map((f) => {
              const left = timeLeft(f.deletedAt)
              const soon = daysLeft(f.deletedAt) <= 2 ? 'font-semibold text-[var(--bin)]' : ''
              return (
                <tr key={f.id} className={`border-b border-[var(--border)] last:border-0 ${selected.has(f.id) ? 'bg-[var(--accent-soft)]' : ''}`}>
                  <td className="py-2.5 pl-3">
                    <input type="checkbox" className="block h-4 w-4 cursor-pointer accent-[var(--accent)]" aria-label={`Select ${f.title}`} checked={selected.has(f.id)} onChange={() => toggle(f.id)} />
                  </td>
                  <td className="max-w-0 px-3 py-2.5">
                    <span className="flex items-center gap-2 font-medium" title={f.title}>
                      <KindIcon kind={f.kind} className="text-[var(--muted)]" />
                      <span className="truncate">{f.title}</span>
                    </span>
                    <span className="block truncate pl-[22px] text-[11.5px] text-[var(--muted)]">
                      <span className={`@min-[600px]:hidden ${soon}`}>{left} · </span>
                      {[f.archivedAt && 'Archived', f.place, `${f.pages} ${f.pages === 1 ? 'page' : 'pages'}`].filter(Boolean).join(' · ')}
                    </span>
                  </td>
                  <td className="hidden px-3 py-2.5 whitespace-nowrap @min-[600px]:table-cell" title={new Date(f.deletedAt).toLocaleString()}>
                    {new Date(f.deletedAt).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}
                  </td>
                  <td className={`hidden px-3 py-2.5 whitespace-nowrap @min-[600px]:table-cell ${soon}`}>{left}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex justify-end gap-1">
                      <button className="ui-btn !h-7" title="Restore to your files" aria-label={`Restore ${f.title}`} onClick={() => onRestore([f])}>
                        <RotateCcw size={14} /> <span className="hidden @min-[600px]:inline">Restore</span>
                      </button>
                      <button className="ui-icon-btn !h-7 !w-7 hover:!text-[#e5484d]" title="Delete for good" aria-label={`Delete ${f.title} for good`} onClick={() => onDelete([f])}>
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}
            {!files.length && (
              <tr>
                <td colSpan={5} className="px-3 py-10 text-center text-[var(--muted)]">
                  The recycle bin is empty. Files you delete stay here for {BIN_DAYS} days, up to {BIN_MAX} files.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  )
}
