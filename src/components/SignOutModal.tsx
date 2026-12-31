import { LoaderCircle, LogOut } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { flush, getCloudStatus } from '../lib/cloud'
import { librarySync } from '../lib/library'
import { cloudQueue, listScripts } from '../lib/storage'
import { Modal } from './Popover'

/** What's in this browser whose latest version isn't on the site. */
function unsavedFiles() {
  const dirty = cloudQueue.dirty()
  const onSite = new Set(getCloudStatus().cloudIds ?? [])
  const files: { id: string; title: string }[] = listScripts().filter((m) => dirty.has(m.id) || !onSite.has(m.id))
  return librarySync.get().dirty ? [{ id: 'library', title: 'Your projects and folders (which files are in them, which are marked as working on, and which are in the recycle bin)' }, ...files] : files
}

/**
 * Signs out and erases this person's files from the browser, for shared computers.
 * Saves to the site first. The erasing itself happens on the page /logout answers
 * with (worker/index.ts), once the editor is gone and can't save anything back.
 */
export function SignOutModal({ onClose }: { onClose: () => void }) {
  const [unsaved, setUnsaved] = useState<{ id: string; title: string }[] | null>(null)
  const [sure, setSure] = useState(false)

  const save = useCallback(async () => {
    setUnsaved(null)
    // The editor saves typing after a short pause; let that finish, then send everything.
    await new Promise((r) => setTimeout(r, 2000))
    await flush({ manual: true })
    if (unsavedFiles().length) {
      // The site takes each file at most once every 10 seconds.
      await new Promise((r) => setTimeout(r, 11_000))
      await flush({ manual: true })
    }
    setUnsaved(unsavedFiles())
  }, [])
  useEffect(() => void save(), [save])

  const blocked = unsaved === null || (unsaved.length > 0 && !sure)
  return (
    <Modal title="Sign out and remove files" onClose={onClose} width={460}>
      <div className="space-y-3 text-[13px] leading-relaxed">
        <p>This signs you out and removes your files from this browser, including the recycle bin. Files saved to the site stay there, and come back when you sign in again.</p>
        <p>
          <b>Draft snapshots are only in this browser, so they will be deleted for good.</b> Close any other tabs with this app open first.
        </p>
        {unsaved === null && (
          <p className="flex items-center gap-2 text-[var(--muted)]" role="status">
            <LoaderCircle size={14} className="animate-spin" /> Saving your files to the site first…
          </p>
        )}
        {unsaved?.length === 0 && <p role="status">All your files are saved to the site.</p>}
        {!!unsaved?.length && (
          <div className="rounded-md bg-[#e5484d1a] px-3 py-2" role="alert">
            <p className="font-semibold text-[#e5484d]">Not saved to the site:</p>
            <ul className="my-1 list-disc pl-5">
              {unsaved.map((f) => (
                <li key={f.id}>{f.title}</li>
              ))}
            </ul>
            <p>{getCloudStatus().message ?? 'Saving did not finish.'} Export these files, or try again.</p>
            <button className="ui-btn mt-2 border border-[var(--border)]" onClick={() => void save()}>
              Try saving again
            </button>
            <label className="mt-2 flex items-center gap-2">
              <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> Delete them anyway. I can't get them back.
            </label>
          </div>
        )}
      </div>
      <form method="post" action="/logout" className="mt-5 flex justify-end gap-2">
        <input type="hidden" name="remove" value="1" />
        <button type="button" className="ui-btn" onClick={onClose}>
          Cancel
        </button>
        <button className="ui-btn !bg-[#e5484d] !text-white disabled:opacity-50" disabled={blocked}>
          <LogOut size={14} /> Sign out and remove files
        </button>
      </form>
    </Modal>
  )
}
