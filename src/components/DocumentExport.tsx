import { useState } from 'react'
import { documentText } from '../lib/document'
import { safeName } from '../lib/download'
import { isStaleChunkError } from '../lib/pdfLoader'
import type { Script } from '../lib/types'
import { Modal } from './Popover'

/** Export for general documents: PDF, Word or plain text. */
export function DocumentExport({
  getScript,
  download,
  onDone,
  onClose,
}: {
  getScript: () => Script
  download: (name: string, blob: Blob) => Promise<void> | void
  onDone: () => void
  onClose: () => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const title = getScript().titlePage.title || 'Untitled'

  const run = async (label: string, ext: string, make: (s: Script) => Promise<{ blob: Blob; missing?: number }>) => {
    setBusy(label)
    setMessage(null)
    try {
      const { blob, missing } = await make(getScript())
      await download(`${safeName(title, 'document')}.${ext}`, blob)
      onDone()
      if (missing) setMessage(`Downloaded, but ${missing === 1 ? 'one picture' : `${missing} pictures`} couldn't be included because the site hosting ${missing === 1 ? 'it' : 'them'} doesn't allow it. Save the picture to your computer and insert it from there.`)
      else onClose()
    } catch (e) {
      console.error('Export failed', e)
      setMessage(isStaleChunkError(e) ? 'The app was updated since this page was opened. Reload the page, then export again. Your document is saved.' : `Could not make the file: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(null)
    }
  }

  const button = (label: string, main: boolean, onClick: () => void) => (
    <button disabled={!!busy} className={`ui-btn !h-10 justify-center disabled:opacity-60 ${main ? '!bg-[var(--accent)] !text-white' : 'border border-[var(--border)]'}`} onClick={onClick}>
      {busy === label ? 'Preparing…' : label}
    </button>
  )

  return (
    <Modal title={`Export "${title}"`} onClose={onClose} width={440}>
      <div className="grid grid-cols-3 gap-2">
        {button('PDF', true, () => run('PDF', 'pdf', async (s) => (await import('../lib/docPdf')).buildDocumentPdf(s)))}
        {button('Word (.docx)', false, () => run('Word (.docx)', 'docx', async (s) => (await import('../lib/docWord')).buildDocx(s)))}
        {button('Plain text', false, () => run('Plain text', 'txt', async (s) => ({ blob: new Blob([documentText(s.content)], { type: 'text/plain;charset=utf-8' }) })))}
      </div>
      <p className="mt-3 text-[11.5px] leading-relaxed text-[var(--muted)]">Word files also open in Google Docs and Pages. Comments, notes and markers stay in the app.</p>
      {message && (
        <p role="alert" className="mt-3 text-[12px] leading-relaxed text-[var(--accent)]">
          {message}
        </p>
      )}
    </Modal>
  )
}
