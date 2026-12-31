import { ChevronDown, Clapperboard, Copy, FileText, Files, LogOut, Pencil, Plus, Settings, Trash2, Upload } from 'lucide-react'
import { useState } from 'react'
import { binFiles } from '../lib/bin'
import { binChanged } from '../lib/cloud'
import { createDocument, createScript, duplicateOf, FREE_MODE, listFiles, loadScript, ME, nextFile } from '../lib/storage'
import { placeCopy, useLibrary } from '../lib/library'
import { pathOf, placeOf } from '../lib/libraryModel'
import type { Script } from '../lib/types'
import { Popover } from './Popover'

/** Screenplay or document, at a glance. */
export function KindIcon({ kind, size = 14, className = '' }: { kind?: 'document'; size?: number; className?: string }) {
  const Icon = kind === 'document' ? FileText : Clapperboard
  return <Icon size={size} className={`flex-none ${className}`} aria-label={kind === 'document' ? 'Document' : 'Script'} />
}

/** The top-left menu in both editors: every script and document that isn't archived or deleted, plus new, import, rename, copy and delete. */
export function FilesMenu({
  current,
  getCurrent,
  onOpen,
  onHome,
  onRename,
  onEditCover,
  onImport,
  onToast,
}: {
  current: Script
  /** The open file with its latest, possibly unsaved, typing. */
  getCurrent: () => Script
  onOpen: (s: Script) => void
  onHome: () => void
  onRename: (id: string, title: string) => void
  onEditCover: (id: string) => void
  onImport: () => void
  onToast: (msg: string) => void
}) {
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const [settingsFor, setSettingsFor] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null)
  const [, refresh] = useState(0)
  const library = useLibrary()

  return (
    <Popover
      className="w-72"
      title="Your scripts and documents"
      trigger={() => (
        // Inverse of the current theme (dark on light, light on dark) so this menu stands out.
        <span className="ui-btn max-w-[280px] !bg-[var(--text)] font-semibold !text-[var(--panel)] shadow-sm hover:opacity-85">
          <KindIcon kind={current.kind} size={15} className="opacity-70" />
          <span className="truncate">{current.titlePage.title || 'Untitled'}</span>
          <ChevronDown size={14} className="flex-none opacity-70" />
        </span>
      )}
    >
      {(close) => (
        <div>
          <button
            className="ui-menu-item"
            onClick={() => {
              onHome()
              close()
            }}
          >
            <span className="flex items-center gap-2">
              <Files size={14} /> All files
            </span>
            <span className="text-[11px] text-[var(--faint)]">projects, folders, export</span>
          </button>
          <div className="my-1 h-px bg-[var(--border)]" />
          <div className="px-2.5 pt-1 pb-1 text-[11px] font-semibold text-[var(--muted)] uppercase">Scripts and documents</div>
          <div className="thin-scroll max-h-80 overflow-y-auto">
            {listFiles().filter((m) => !m.archived || m.id === current.id).map((m) => (
              <div key={m.id}>
                <div className={`ui-menu-item group !gap-2 ${m.id === current.id ? 'selected' : ''}`}>
                  <button
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    onClick={() => {
                      close()
                      if (m.id === current.id) return
                      const s = loadScript(m.id)
                      if (s) onOpen(s)
                    }}
                  >
                    <KindIcon kind={m.kind} className="text-[var(--muted)]" />
                    <span className="min-w-0 flex-1 truncate">
                      {m.title}
                      <span className="block truncate text-[11px] text-[var(--faint)]">{[m.archived && 'Archived', pathOf(library, placeOf(library, m.id)), new Date(m.updatedAt).toLocaleString()].filter(Boolean).join(' · ')}</span>
                    </span>
                  </button>
                  <button
                    className={`ui-icon-btn !h-6 !w-6 flex-none ${settingsFor === m.id ? 'active opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
                    title={m.kind === 'document' ? 'Document settings' : 'Script settings'}
                    onClick={() => {
                      setPendingDelete(null)
                      setRenaming(null)
                      setSettingsFor((v) => (v === m.id ? null : m.id))
                    }}
                  >
                    <Settings size={13} />
                  </button>
                  {(m.id !== current.id || !FREE_MODE) && (
                    <button
                      className={`ui-icon-btn !h-6 flex-none ${pendingDelete === m.id ? '!w-auto px-1.5 opacity-100' : '!w-6 opacity-0 group-hover:opacity-100'}`}
                      title={`Delete ${m.kind === 'document' ? 'document' : 'script'} (click twice)`}
                      onClick={() => {
                        if (pendingDelete !== m.id) return setPendingDelete(m.id)
                        setPendingDelete(null)
                        try {
                          binFiles([m.id], m.id === current.id ? getCurrent() : undefined)
                        } catch (e) {
                          console.error('Deleting failed', e)
                          return onToast("This browser's storage is full, so the file couldn't move to the recycle bin. Empty the bin in All files first.")
                        }
                        onToast(`Moved "${m.title}" to the recycle bin`)
                        binChanged()
                        refresh((n) => n + 1)
                        if (m.id === current.id) {
                          // Deleted the open file: open the next one, or a blank page if none are left.
                          close()
                          onOpen(nextFile())
                        }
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
                          onRename(m.id, renaming.title)
                          setRenaming(null)
                        }}
                      >
                        <input
                          autoFocus
                          className="ui-input min-w-0 flex-1"
                          value={renaming.title}
                          onChange={(e) => setRenaming({ id: m.id, title: e.target.value })}
                          onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setRenaming(null))}
                          aria-label={m.kind === 'document' ? 'Document title' : 'Script title'}
                        />
                        <button className="ui-btn !h-7 !bg-[var(--accent)] !text-white" type="submit">
                          Save
                        </button>
                      </form>
                    ) : (
                      <button className="ui-menu-item" onClick={() => setRenaming({ id: m.id, title: /^Untitled( Document)?$/.test(m.title) ? '' : m.title })}>
                        <span className="flex items-center gap-2">
                          <Pencil size={13} /> Rename
                        </span>
                      </button>
                    )}
                    {m.kind !== 'document' && (
                      <button
                        className="ui-menu-item"
                        onClick={() => {
                          setSettingsFor(null)
                          close()
                          onEditCover(m.id)
                        }}
                      >
                        <span className="flex items-center gap-2">
                          <FileText size={13} /> Edit cover page…
                        </span>
                      </button>
                    )}
                    <button
                      className="ui-menu-item"
                      onClick={() => {
                        const s = m.id === current.id ? getCurrent() : loadScript(m.id)
                        if (!s) return
                        setSettingsFor(null)
                        close()
                        onToast('Duplicated')
                        const copy = duplicateOf(s)
                        placeCopy(s.id, copy.id)
                        onOpen(copy)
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
              close()
              onOpen(createScript('blank'))
            }}
          >
            <span className="flex items-center gap-2">
              <Plus size={14} /> New script
            </span>
          </button>
          <button
            className="ui-menu-item"
            onClick={() => {
              close()
              onOpen(createDocument())
            }}
          >
            <span className="flex items-center gap-2">
              <Plus size={14} /> New document
            </span>
          </button>
          <button
            className="ui-menu-item"
            title="Final Draft and Fountain files open as scripts. Word and HTML files open as documents."
            onClick={() => {
              close()
              onImport()
            }}
          >
            <span className="flex items-center gap-2">
              <Upload size={14} /> Import a file…
            </span>
            <span className="text-[11px] text-[var(--faint)]">.fdx .fountain .docx</span>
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
  )
}
