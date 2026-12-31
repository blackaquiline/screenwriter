import { Pin } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Script } from '../lib/types'
import { KindIcon } from './FilesMenu'
import { PageThumbnail } from './PageThumbnail'

/** The tag on a marked file in the file list. Outlined, so it doesn't read as the "Last viewed" tag. */
export const workingTag = (
  <span className="inline-flex flex-none items-center gap-1 rounded-full border border-[var(--accent)] bg-[var(--panel)] px-2 py-px text-[10.5px] leading-[1.4] font-semibold text-[var(--accent)]">
    <Pin size={11} /> Working on
  </span>
)

export interface WorkingFile {
  id: string
  kind?: 'document'
  title: string
  author: string
  pages: number
  updatedAt: number
}

/** A file on Home's "Currently working on" list: a picture of its title or first page, and its details. */
export function WorkingCard({
  file,
  place,
  changed,
  load,
  onOpen,
  menu,
  grip,
}: {
  file: WorkingFile
  /** The project (or folder that stands on its own) the file is in. */
  place?: { kind: 'project' | 'folder'; path: string; onOpen: () => void }
  changed: string
  load: (id: string) => Script | null
  onOpen: () => void
  menu: ReactNode
  grip?: ReactNode
}) {
  const authors = file.author.split('\n').map((a) => a.trim()).filter(Boolean).join(', ')
  const row = (label: string, value: ReactNode) =>
    value ? (
      <>
        <dt className="text-[var(--muted)]">{label}</dt>
        <dd className="min-w-0 break-words">{value}</dd>
      </>
    ) : null
  return (
    <article aria-label={file.title} className="relative flex items-start gap-4 rounded-xl border border-[var(--border)] bg-[var(--panel)] p-4 hover:border-[var(--accent)]">
      <button className="flex-none" title={`Open ${file.title}`} aria-label={`Open ${file.title}`} onClick={onOpen}>
        <PageThumbnail id={file.id} version={file.updatedAt} load={load} />
      </button>
      <div className="min-w-0 flex-1">
        <button className="mr-14 line-clamp-3 max-w-[calc(100%-3.5rem)] text-left text-[17px] leading-snug font-bold break-words hover:text-[var(--accent)]" title={`Open ${file.title}`} onClick={onOpen}>
          {file.title}
        </button>
        <dl className="mt-2.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[12.5px] leading-snug">
          {row(/,|&|\band\b/i.test(authors) ? 'Authors' : 'Author', authors)}
          {row('Pages', file.pages > 0 && file.pages.toLocaleString())}
          {row(
            'Type',
            <span className="inline-flex items-center gap-1.5 align-top">
              <KindIcon kind={file.kind} className="text-[var(--muted)]" /> {file.kind === 'document' ? 'Document' : 'Screenplay'}
            </span>,
          )}
          {place &&
            row(
              place.kind === 'project' ? 'Project' : 'Folder',
              <button className="max-w-full text-left break-words text-[var(--accent)] hover:underline" onClick={place.onOpen}>
                {place.path}
              </button>,
            )}
          {row('Changed', changed)}
        </dl>
      </div>
      <div className="absolute top-2.5 right-2.5 flex items-center">
        {grip}
        {menu}
      </div>
    </article>
  )
}
