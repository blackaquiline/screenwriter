import { PenLine } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { fileFromBackup } from '../lib/backup'
import { setOpenScript } from '../lib/cloud'
import { download } from '../lib/download'
import { IMPORT_ACCEPT, importFile } from '../lib/importFile'
import { placeNewFile } from '../lib/library'
import { go } from '../lib/route'
import { withTitle } from '../lib/document'
import { createDocument, createScript, currentFile, loadPrefs, loadScript, ME, saveOtherScript, savePrefs, saveScript, listFiles, type Theme } from '../lib/storage'
import type { Script } from '../lib/types'
import { AccountButton, AccountModal, accountReopening } from './AccountModal'
import { ThemeMenu } from './AppMenus'
import { CloudButton } from './CloudButton'
import { DriveModal } from './DriveModal'
import { LegalFooter } from './LegalFooter'
import { ScriptsHome, type FilesProps } from './ScriptsHome'

/** Where signed-in people land: their projects, folders and files, with no file open. */
export default function HomePage({ inside, onOpen }: { inside?: string; onOpen: (s: Script) => void }) {
  const [theme, setTheme] = useState<Theme>(() => loadPrefs().theme)
  const [account, setAccount] = useState(accountReopening)
  const [driving, setDriving] = useState<'open' | 'start' | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [, refresh] = useState(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const importInto = useRef<string | undefined>(undefined)
  const latest = currentFile()

  useEffect(() => setOpenScript(null), [])
  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])
  useEffect(() => {
    if (!message) return
    const t = setTimeout(() => setMessage(null), 6000)
    return () => clearTimeout(t)
  }, [message])

  /** Opens what "make" returns, or says why it couldn't. */
  const openNew = async (into: string | undefined, make: () => Script | Promise<Script>, failed: string) => {
    try {
      const s = await make()
      saveScript(s)
      placeNewFile(s.id, into)
      onOpen(s)
    } catch (e) {
      console.error(failed, e)
      setMessage(failed)
    }
  }
  const STORAGE_FULL = "This browser's storage is full. Delete a file you no longer need and empty the recycle bin, then try again."

  const files: FilesProps = {
    currentId: '',
    getCurrent: () => {
      throw new Error('No file is open on the Home page')
    },
    onOpen,
    onNew: (kind, into) => void openNew(into, () => (kind === 'document' ? createDocument() : createScript('blank')), STORAGE_FULL),
    onImport: (into) => {
      importInto.current = into
      fileInput.current?.click()
    },
    onRename: (id, title) => {
      const s = loadScript(id)
      if (s) saveOtherScript({ ...withTitle(s, title.trim()), updatedAt: Date.now() })
      refresh((n) => n + 1)
    },
    onDeleted: () => refresh((n) => n + 1),
    onArchiveCurrent: () => {},
    download,
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 flex-none items-center gap-2 border-b border-[var(--border)] bg-[var(--panel)] px-3">
        <button className="flex items-center gap-2 text-[14px] font-semibold" title="Home" onClick={() => inside && go({})}>
          <img src="/favicon.svg" alt="" width={22} height={22} /> <span className="hidden sm:inline">WP Screenwriter</span>
        </button>
        {window.self === window.top && ME && <AccountButton onClick={() => setAccount(true)} />}
        <div className="flex-1" />
        {latest && (
          <button className="ui-btn min-w-0 border border-[var(--border)]" title={`Continue ${latest.title}`} onClick={() => go({ file: latest.id })}>
            <PenLine size={14} className="flex-none" /> <span className="max-w-56 truncate">Continue {latest.title}</span>
          </button>
        )}
        {!listFiles().length && (
          <button className="ui-btn border border-[var(--border)]" onClick={() => void openNew(undefined, () => createScript('sample'), STORAGE_FULL)}>
            <PenLine size={14} /> Try the sample script
          </button>
        )}
        <CloudButton onBackUp={() => setDriving('start')} />
        <ThemeMenu
          theme={theme}
          onChange={(t) => {
            setTheme(t)
            savePrefs({ ...loadPrefs(), theme: t })
          }}
        />
      </header>
      <main className="min-h-0 flex-1">
        <ScriptsHome {...files} name="home" defaultLayout="grid" inside={inside} onGo={(id) => go(id ? { in: id } : {})} onClose={() => {}} />
      </main>
      <LegalFooter />
      <input
        ref={fileInput}
        type="file"
        accept={IMPORT_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) void openNew(importInto.current, () => importFile(f), `Could not read ${f.name}`)
          e.target.value = ''
        }}
      />
      {account && (
        <AccountModal
          onDrive={() => {
            setAccount(false)
            setDriving('open')
          }}
          onClose={() => setAccount(false)}
        />
      )}
      {driving && (
        <DriveModal
          start={driving === 'start'}
          onRestore={(raw) => {
            const s = fileFromBackup(raw)
            saveScript(s)
            onOpen(s)
          }}
          onClose={() => setDriving(null)}
        />
      )}
      {message && (
        <div role="alert" className="fixed bottom-12 left-1/2 z-[200] max-w-[90vw] -translate-x-1/2 rounded-lg bg-[#1d1f23] px-4 py-2.5 text-[13px] text-white shadow-xl">
          {message}
        </div>
      )}
    </div>
  )
}
