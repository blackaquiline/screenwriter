import { CircleCheck, CloudUpload, ExternalLink, FolderOpen, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { backUpEverything, backUpFile, backupSummary, saveIds, type SaveIds } from '../lib/backup'
import * as drive from '../lib/gdrive'
import type { Script } from '../lib/types'
import { Modal } from './Popover'

const when = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const count = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`

function DriveLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a className="inline-flex items-center gap-1 text-[var(--accent)] underline" href={href} target="_blank" rel="noreferrer">
      {children} <ExternalLink size={12} className="flex-none" />
    </a>
  )
}

/** Without "open" (on the Home page), it is only about all files. */
export function DriveModal({
  open,
  start = false,
  onRestore,
  onClose,
}: {
  open?: { file: Script; getCurrent: () => Script; save: SaveIds }
  /** Back up right away, if this browser has the Client ID. */
  start?: boolean
  onRestore: (json: string) => void
  onClose: () => void
}) {
  const [clientId, setClientIdState] = useState(drive.getClientId())
  const [draftId, setDraftId] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [files, setFiles] = useState<drive.DriveFile[] | null>(null)
  const [summary, setSummary] = useState(backupSummary)
  const stop = useRef(false)
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => void (gone.current = true)
  }, [])
  const origin = window.location.origin
  const isDoc = open?.file.kind === 'document'
  const mine = open?.file.drive

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label)
    setError(null)
    setDone(null)
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
      setProgress('')
      setSummary(backupSummary())
    }
  }
  /** The editor only takes ids while it is still there. */
  const save: SaveIds = (id, ids) => (open && !gone.current ? open.save(id, ids) : saveIds(id, ids))
  // Opening another file during a backup could mix the two up, so this stays until it is done.
  const close = () => {
    if (busy !== 'file' && busy !== 'all') onClose()
  }

  const everything = async () => {
    stop.current = false
    const r = await backUpEverything({
      getOpen: open && (() => open.getCurrent()),
      save,
      onProgress: (i, total) => setProgress(`File ${i + 1} of ${total}`),
      stopped: () => stop.current || gone.current,
    })
    const parts = [`${count(r.saved)} saved to Google Drive`, ...(r.unchanged ? [`${r.unchanged} already up to date`] : [])]
    setDone(`${stop.current ? 'Stopped. ' : ''}${parts.join(', ')}.`)
    if (r.failed.length) throw new Error(`${count(r.failed.length)} could not be backed up (${r.failed.slice(0, 3).join(', ')}${r.failed.length > 3 ? ' and more' : ''}). ${r.error}`)
  }

  const started = useRef(false)
  useEffect(() => {
    if (!start || started.current || !drive.getClientId()) return
    started.current = true
    void run('all', everything)
  })

  const validId = draftId.trim().endsWith('.apps.googleusercontent.com')
  const saveId = () => {
    drive.setClientId(draftId)
    setClientIdState(draftId.trim())
  }

  const where = summary.last && (
    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
      <FolderOpen size={15} className="flex-none text-[var(--muted)]" />
      <DriveLink href={drive.folderUrl(summary.rootId)}>{summary.rootId ? `Open ${drive.FOLDER} in Google Drive` : `Find ${drive.FOLDER} in Google Drive`}</DriveLink>
    </div>
  )
  const tally = summary.last && `Last backup ${when(summary.last)}. ${summary.backedUp} of ${count(summary.total)} backed up.`

  const steps = (
        <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-[12.5px] leading-relaxed text-[var(--muted)]">
          <li>
            Open{' '}
            <a className="text-[var(--accent)] underline" href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noreferrer">
              Google Cloud console
            </a>{' '}
            and create a project (any name, e.g. Screenwriter).
          </li>
          <li>
            Turn on the{' '}
            <a className="text-[var(--accent)] underline" href="https://console.cloud.google.com/apis/library/drive.googleapis.com" target="_blank" rel="noreferrer">
              Google Drive API
            </a>
            .
          </li>
          <li>Under Google Auth Platform, set up the consent screen: External, add your own Gmail as a test user.</li>
          <li>
            Create an OAuth client: type <b>Web application</b>, with Authorized JavaScript origin <code className="rounded bg-[var(--hover)] px-1">{origin}</code>
          </li>
          <li>Copy the Client ID and paste it below.</li>
        </ol>
  )

  if (!clientId) {
    return (
      <Modal title="Back up to Google Drive" onClose={onClose} width={560}>
        {summary.last ? (
          <>
            <div className="rounded-lg border border-[var(--border)] px-4 py-3 text-[13px] leading-relaxed">
              <p className="font-semibold">You already have backups on Google Drive</p>
              <p className="text-[var(--muted)]">{tally}</p>
              {where}
            </div>
            <p className="mt-4 text-[13px] leading-relaxed">
              This browser doesn't have your Client ID, so it can't back up yet. Copy the one you made before from{' '}
              <DriveLink href="https://console.cloud.google.com/auth/clients">your Google clients</DriveLink> and paste it below. You don't need to repeat the setup.
            </p>
            <details className="mt-3 text-[12.5px] text-[var(--muted)]">
              <summary className="cursor-pointer">Show the full setup steps</summary>
              {steps}
            </details>
          </>
        ) : (
          <>
            <p className="text-[13px] leading-relaxed">
              Google Drive backup isn't set up in this browser yet. Google needs a one-time setup so this app is allowed to save files to your Drive. It takes about five minutes.
            </p>
            <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--muted)]">Already did this in another browser? Paste the same Client ID below.</p>
            {steps}
          </>
        )}
        <div className="mt-4 flex gap-2">
          <input className="ui-input" placeholder="1234…apps.googleusercontent.com" value={draftId} onChange={(e) => setDraftId(e.target.value)} />
          <button className="ui-btn flex-none border border-[var(--border)]" disabled={!validId} onClick={saveId}>
            Save
          </button>
          <button
            className="ui-btn flex-none !bg-[var(--accent)] !text-white"
            disabled={!validId}
            title={validId ? undefined : 'Paste your Client ID first'}
            onClick={() => {
              saveId()
              void run('all', everything)
            }}
          >
            <CloudUpload size={15} /> Back up now
          </button>
        </div>
      </Modal>
    )
  }

  const granted = drive.wasGranted()
  return (
    <Modal title="Back up to Google Drive" onClose={close} width={560}>
      <div className="rounded-lg border border-[var(--border)] px-4 py-3 text-[13px] leading-relaxed">
        {granted || summary.last ? (
          <p className="flex items-center gap-2 font-semibold">
            <CircleCheck size={16} className="flex-none text-[#2f9e5f]" /> {granted ? 'Google Drive backup is set up' : 'Your files have been backed up to Google Drive'}
          </p>
        ) : (
          <p className="font-semibold">Client ID saved. Nothing is backed up yet.</p>
        )}
        <p className="text-[var(--muted)]">
          {tally || `Your first backup makes a folder named ${drive.FOLDER} in your Google Drive.`}
          {!granted && ' Google will ask for your permission when you back up from this browser.'}
        </p>
        {where}
        {summary.last && <p className="mt-1 text-[11.5px] text-[var(--faint)]">If Google says you need access, switch to the Google account you backed up with.</p>}
        <div className="mt-3 flex items-center gap-2">
          <button className="ui-btn !h-9 !bg-[var(--accent)] !px-3 !text-white" disabled={!!busy} onClick={() => run('all', everything)}>
            <CloudUpload size={15} /> {busy === 'all' ? 'Backing up…' : 'Back up now'}
          </button>
          {busy === 'all' && (
            <>
              <button className="ui-btn !h-9" onClick={() => (stop.current = true)}>
                Stop
              </button>
              <span className="text-[12px] text-[var(--muted)]">{progress}</span>
            </>
          )}
        </div>
        <p className="mt-2 text-[12px] text-[var(--muted)]">
          Saves all your files into Drive folders that match your projects and folders. Each file gets a full backup, with its notes and comments, and a Fountain or Word copy. Backing up again updates the same files.
        </p>
      </div>
      {done && (
        <p className="mt-3 text-[12.5px]" role="status">
          {done}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-[#e5484d1a] px-3 py-2 text-[12.5px] text-[#e5484d]">
          {error}
        </p>
      )}

      {open && (
        <div className="mt-5">
          <h3 className="text-[13px] font-semibold">This {isDoc ? 'document' : 'script'}</h3>
          <p className="mt-0.5 text-[12.5px] leading-relaxed text-[var(--muted)]">
            {mine?.lastBackup ? `Last backup ${when(mine.lastBackup)}.` : 'Not backed up yet.'} {mine?.path && `In ${mine.path}. `}
            {mine?.jsonId && <DriveLink href={mine.folderId ? drive.folderUrl(mine.folderId) : drive.fileUrl(mine.jsonId)}>{mine.folderId ? 'Open its folder' : 'Open the file'}</DriveLink>}
          </p>
          <button className="ui-btn mt-2 !h-9 border border-[var(--border)] !px-3" disabled={!!busy} onClick={() => run('file', () => backUpFile(open.getCurrent(), save).then(() => setDone(`This ${isDoc ? 'document' : 'script'} is saved to Google Drive.`)))}>
            <CloudUpload size={15} /> {busy === 'file' ? 'Backing up…' : `Back up this ${isDoc ? 'document' : 'script'}`}
          </button>
        </div>
      )}

      <div className="mt-6 border-t border-[var(--border)] pt-4">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[13px] font-semibold">Restore from Drive</h3>
          <button className="ui-btn !h-7" disabled={!!busy} onClick={() => run('list', async () => setFiles(await drive.listBackups()))}>
            <RefreshCw size={13} /> {files ? 'Refresh' : 'Show backups'}
          </button>
        </div>
        {files && files.length === 0 && <p className="text-[12.5px] text-[var(--muted)]">No backups found yet.</p>}
        {files?.map((f) => (
          <div key={f.id} className="flex items-center gap-2 border-t border-[var(--border)] py-2 text-[12.5px] first:border-0">
            <span className="min-w-0 flex-1 truncate">{f.name.replace(/\.screenwriter\.json$/, '')}{f.path && <span className="text-[var(--faint)]"> in {f.path}</span>}</span>
            <span className="text-[11px] text-[var(--faint)]">{new Date(f.modifiedTime).toLocaleString()}</span>
            <button className="ui-btn !h-7 border border-[var(--border)]" disabled={!!busy} onClick={() => run('restore', async () => onRestore(await drive.download(f.id)))}>
              Open as copy
            </button>
          </div>
        ))}
      </div>

      <div className="mt-5 flex justify-end text-[11.5px] text-[var(--faint)]">
        <button
          className="hover:text-[var(--accent)]"
          disabled={!!busy}
          onClick={() => {
            drive.disconnect()
            drive.setClientId('')
            setClientIdState('')
          }}
        >
          Change Google setup
        </button>
      </div>
    </Modal>
  )
}
