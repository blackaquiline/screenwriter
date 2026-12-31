import { Folder, FolderInput, FolderKanban, FolderPlus, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import { useState, type DragEvent, type ReactNode } from 'react'
import { MAX_NAME, createContainer, useLibrary } from '../lib/library'
import { childrenOf, type Container, type ContainerRow } from '../lib/libraryModel'
import { TEXT_COLORS } from '../lib/types'
import { Modal, Popover } from './Popover'

/** The pieces of the file list that deal with projects, folders and the grid (ScriptsHome.tsx). */

type Kind = Container['kind']

export function ContainerIcon({ kind, size = 14, className = '' }: { kind: Kind; size?: number; className?: string }) {
  const Icon = kind === 'project' ? FolderKanban : Folder
  return <Icon size={size} className={`flex-none ${className}`} aria-label={kind === 'project' ? 'Project' : 'Folder'} />
}

/* ---------- Dragging files onto projects and folders ---------- */

const DRAG_TYPE = 'application/x-screenwriter-files'

export const startFileDrag = (e: DragEvent, ids: string[]) => {
  e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(ids))
  e.dataTransfer.effectAllowed = 'move'
}

export function useFileDrop(onDrop: (ids: string[]) => void) {
  const [over, setOver] = useState(false)
  const ours = (e: DragEvent) => e.dataTransfer.types.includes(DRAG_TYPE)
  return {
    over,
    handlers: {
      onDragOver: (e: DragEvent) => {
        if (!ours(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        setOver(true)
      },
      onDragLeave: (e: DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false),
      onDrop: (e: DragEvent) => {
        setOver(false)
        if (!ours(e)) return
        e.preventDefault()
        onDrop(JSON.parse(e.dataTransfer.getData(DRAG_TYPE)) as string[])
      },
    },
  }
}

/* ---------- Cards ---------- */

export function MenuItem({ icon, danger, disabled, title, onClick, children }: { icon: ReactNode; danger?: boolean; disabled?: boolean; title?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button className={`ui-menu-item disabled:cursor-not-allowed disabled:opacity-40 ${danger ? '!text-[#e5484d]' : ''}`} disabled={disabled} title={title} onClick={onClick}>
      <span className="flex items-center gap-2">
        {icon} {children}
      </span>
    </button>
  )
}

/** The "..." button on a card. */
export function CardMenu({ label, align = 'right', children }: { label: string; align?: 'left' | 'right'; children: (close: () => void) => ReactNode }) {
  return (
    <Popover
      align={align}
      className="w-48"
      title={label}
      trigger={(open) => (
        <span className={`ui-icon-btn !h-7 !w-7 ${open ? 'active' : ''}`}>
          <MoreHorizontal size={16} aria-label={label} />
        </span>
      )}
    >
      {children}
    </Popover>
  )
}

export interface ContainerActions {
  onRename: (c: ContainerRow) => void
  onMove: (c: ContainerRow) => void
  onDelete: (c: ContainerRow) => void
}

export function ContainerMenu({ c, align, order, onRename, onMove, onDelete }: { c: ContainerRow; align?: 'left' | 'right'; order?: (close: () => void) => ReactNode } & ContainerActions) {
  const run = (close: () => void, fn: (c: ContainerRow) => void) => () => {
    close()
    fn(c)
  }
  return (
    <CardMenu label={`Options for ${c.name}`} align={align}>
      {(close) => (
        <>
          {order?.(close)}
          <MenuItem icon={<Pencil size={14} />} onClick={run(close, onRename)}>
            Rename
          </MenuItem>
          {c.kind === 'folder' && (
            <MenuItem icon={<FolderInput size={14} />} onClick={run(close, onMove)}>
              Move to…
            </MenuItem>
          )}
          <MenuItem danger icon={<Trash2 size={14} />} onClick={run(close, onDelete)}>
            Delete {c.kind}
          </MenuItem>
        </>
      )}
    </CardMenu>
  )
}

/** Each project keeps the same color everywhere without anyone having to pick one. */
const colorOf = (id: string) => TEXT_COLORS[[...id].reduce((n, ch) => n + ch.charCodeAt(0), 0) % TEXT_COLORS.length].value

export function ContainerTile({ id, kind, large = false }: { id: string; kind: Kind; large?: boolean }) {
  const color = kind === 'project' ? colorOf(id) : 'var(--muted)'
  return (
    <span className={`flex flex-none items-center justify-center rounded-lg ${large ? 'h-11 w-11' : 'h-9 w-9'}`} style={{ color, background: `color-mix(in srgb, ${color} 15%, transparent)` }}>
      <ContainerIcon kind={kind} size={large ? 24 : 18} />
    </span>
  )
}

export function ContainerCard({
  c,
  detail,
  onOpen,
  onDropFiles,
  grip,
  order,
  ...actions
}: { c: ContainerRow; detail: string; onOpen: () => void; onDropFiles: (ids: string[]) => void; grip?: ReactNode; order?: (close: () => void) => ReactNode } & ContainerActions) {
  const { over, handlers } = useFileDrop(onDropFiles)
  return (
    <div
      {...handlers}
      className={`relative flex items-center gap-1 rounded-xl border bg-[var(--panel)] pr-1.5 hover:bg-[var(--hover)] ${over ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]' : 'border-[var(--border)]'}`}
    >
      {grip && <span className="-mr-3 pl-1">{grip}</span>}
      <button className="flex min-w-0 flex-1 items-center gap-3 p-3 text-left" title={`Open ${c.name}`} onClick={onOpen}>
        <ContainerTile id={c.id} kind={c.kind} />
        <span className="min-w-0">
          <span className="block truncate text-[13.5px] font-semibold">{c.name}</span>
          <span className="block truncate text-[11.5px] text-[var(--muted)]">{detail}</span>
        </span>
      </button>
      <ContainerMenu c={c} order={order} {...actions} />
    </div>
  )
}

export function NewContainerCard({ kind, onClick }: { kind: Kind; onClick: () => void }) {
  return (
    <button className="flex min-h-[62px] items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--faint)] text-[13px] font-medium text-[var(--muted)] hover:border-[var(--accent)] hover:text-[var(--accent)]" onClick={onClick}>
      <FolderPlus size={16} /> New {kind}
    </button>
  )
}

export type PreviewLine = { type: string; text: string }

const PREVIEW_STYLE: Record<string, string> = {
  scene: 'uppercase font-bold',
  shot: 'uppercase',
  character: 'uppercase pl-[36%]',
  parenthetical: 'pl-[27%]',
  dialogue: 'px-[17%]',
  transition: 'uppercase text-right',
}

/** The first lines of a file, drawn small on a sheet of paper. */
export function PagePreview({ lines, document }: { lines: PreviewLine[]; document: boolean }) {
  return (
    <div aria-hidden="true" className="pointer-events-none relative mx-auto h-full w-[78%] overflow-hidden rounded-t-sm shadow-md" style={{ background: 'var(--paper)', color: 'var(--paper-text)' }}>
      <div
        className="absolute top-0 left-0 w-[250%] origin-top-left scale-40 px-8 pt-8 text-[14px] leading-[1.3] break-words opacity-80"
        style={{ fontFamily: document ? 'Arial, sans-serif' : "'Courier Prime', 'Courier New', monospace" }}
      >
        {lines.map((l, i) => (
          <p key={i} className={`${PREVIEW_STYLE[l.type] ?? ''} ${l.type === 'dialogue' || l.type === 'parenthetical' ? '' : 'mt-2.5'}`}>
            {l.text}
          </p>
        ))}
      </div>
    </div>
  )
}

/* ---------- Dialogs ---------- */

export function NameModal({ title, initial = '', action, onSave, onClose }: { title: string; initial?: string; action: string; onSave: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState(initial)
  return (
    <Modal title={title} onClose={onClose} width={400}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim()) onSave(name)
        }}
      >
        <input autoFocus className="ui-input" aria-label="Name" placeholder="Name" maxLength={MAX_NAME} value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} />
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="ui-btn" onClick={onClose}>
            Cancel
          </button>
          <button className="ui-btn !bg-[var(--accent)] !text-white disabled:opacity-50" disabled={!name.trim()}>
            {action}
          </button>
        </div>
      </form>
    </Modal>
  )
}

/** Pick a project or folder. Folders themselves can only go into a project. */
export function MoveModal({ title, current, folder = false, onMove, onError, onClose }: { title: string; current?: string; folder?: boolean; onMove: (to: string | undefined) => void; onError: () => void; onClose: () => void }) {
  const library = useLibrary()
  const [name, setName] = useState('')
  const top = childrenOf(library).filter((c) => !folder || c.kind === 'project')

  const option = (id: string | undefined, label: string, icon: ReactNode, inside = false) => (
    <button key={id ?? 'none'} className={`ui-menu-item disabled:opacity-50 ${inside ? '!pl-8' : ''}`} disabled={id === current} onClick={() => onMove(id)}>
      <span className="flex min-w-0 items-center gap-2">
        {icon} <span className="truncate">{label}</span>
      </span>
      {id === current && <span className="flex-none text-[11px]">Here now</span>}
    </button>
  )
  const create = (kind: Kind) => {
    try {
      onMove(createContainer(kind, name))
    } catch (e) {
      console.error('Creating failed', e)
      onError()
    }
  }

  return (
    <Modal title={title} onClose={onClose} width={420}>
      <div className="thin-scroll -mx-2 max-h-72 overflow-y-auto">
        {option(undefined, folder ? 'Not in a project' : 'Not in a project or folder', <span className="w-3.5" />)}
        {top.map((c) => (
          <div key={c.id}>
            {option(c.id, c.name, <ContainerIcon kind={c.kind} className="text-[var(--muted)]" />)}
            {!folder && childrenOf(library, c.id).map((f) => option(f.id, f.name, <ContainerIcon kind="folder" className="text-[var(--muted)]" />, true))}
          </div>
        ))}
      </div>
      <form
        className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim()) create('project')
        }}
      >
        <input className="ui-input min-w-40 flex-1" aria-label="Name for a new project or folder" placeholder="Or make a new one" maxLength={MAX_NAME} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="ui-btn border border-[var(--border)] disabled:opacity-50" disabled={!name.trim()}>
          New project
        </button>
        {!folder && (
          <button type="button" className="ui-btn border border-[var(--border)] disabled:opacity-50" disabled={!name.trim()} onClick={() => create('folder')}>
            New folder
          </button>
        )}
      </form>
    </Modal>
  )
}
