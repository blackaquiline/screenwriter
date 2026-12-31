import { CloudUpload, ExternalLink, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import * as drive from '../lib/gdrive'
import { Modal } from './Popover'

export function DriveModal({
  lastBackup,
  document = false,
  onBackup,
  onRestore,
  onClose,
}: {
  lastBackup?: number
  document?: boolean
  onBackup: () => Promise<void>
  onRestore: (json: string) => void
  onClose: () => void
}) {
  const [clientId, setClientIdState] = useState(drive.getClientId())
  const [draftId, setDraftId] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [files, setFiles] = useState<drive.DriveFile[] | null>(null)
  const origin = window.location.origin

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  if (!clientId) {
    return (
      <Modal title="Back up to Google Drive" onClose={onClose} width={560}>
        <p className="text-[13px] leading-relaxed">
          Google needs a one-time setup so this app is allowed to save files to your Drive. It takes about five minutes, and only you can use it.
        </p>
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
        <div className="mt-4 flex gap-2">
          <input className="ui-input" placeholder="1234…apps.googleusercontent.com" value={draftId} onChange={(e) => setDraftId(e.target.value)} />
          <button
            className="ui-btn flex-none !bg-[var(--accent)] !text-white"
            disabled={!draftId.trim().endsWith('.apps.googleusercontent.com')}
            onClick={() => {
              drive.setClientId(draftId)
              setClientIdState(draftId.trim())
            }}
          >
            Save
          </button>
        </div>
      </Modal>
    )
  }

  return (
    <Modal title="Back up to Google Drive" onClose={onClose} width={520}>
      <p className="text-[13px] leading-relaxed text-[var(--muted)]">
        Saves this {document ? 'document' : 'script'} to a <b>Screenwriter Backups</b> folder in your Google Drive, as a full backup ({document ? '.screenwriter.json, with notes and comments' : '.screenwriter.json, with board, stash, notes and comments'}) and a{' '}
        {document ? 'Word' : '.fountain'} copy. Backing up again updates the same files, and Drive keeps earlier versions.
      </p>
      <div className="mt-4 flex items-center gap-2">
        <button className="ui-btn !h-10 !bg-[var(--accent)] !px-4 !text-white" disabled={!!busy} onClick={() => run('backup', onBackup)}>
          <CloudUpload size={16} /> {busy === 'backup' ? 'Backing up…' : 'Back up now'}
        </button>
        <span className="text-[12px] text-[var(--muted)]">{lastBackup ? `Last backup ${new Date(lastBackup).toLocaleString()}` : 'Not backed up yet'}</span>
      </div>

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
            <span className="min-w-0 flex-1 truncate">{f.name.replace(/\.screenwriter\.json$/, '')}</span>
            <span className="text-[11px] text-[var(--faint)]">{new Date(f.modifiedTime).toLocaleString()}</span>
            <button className="ui-btn !h-7 border border-[var(--border)]" disabled={!!busy} onClick={() => run('restore', async () => onRestore(await drive.download(f.id)))}>
              Open as copy
            </button>
          </div>
        ))}
      </div>

      {error && <p className="mt-3 rounded-lg bg-[#e5484d1a] px-3 py-2 text-[12.5px] text-[#e5484d]">{error}</p>}
      <div className="mt-5 flex items-center justify-between text-[11.5px] text-[var(--faint)]">
        <a className="flex items-center gap-1 hover:text-[var(--accent)]" href="https://drive.google.com/drive/search?q=Screenwriter%20Backups" target="_blank" rel="noreferrer">
          <ExternalLink size={12} /> Open in Drive
        </a>
        <button
          className="hover:text-[var(--accent)]"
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
