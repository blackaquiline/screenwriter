import { lastExported } from '../lib/storage'

/** Reminder bar for the free version: work lives only in this browser. */
export function FreeBanner({ scriptId, updatedAt, noun = 'script', onDownload }: { scriptId: string; updatedAt: number; noun?: string; onDownload: () => void }) {
  const last = lastExported(scriptId)
  const stale = updatedAt > last + 1000
  return (
    <div className={`flex flex-none flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-1.5 text-[12.5px] ${stale ? 'border-[#f0c36d] bg-[#fff6dd] text-[#6b4e00]' : 'border-[var(--border)] bg-[var(--panel-2)] text-[var(--muted)]'}`}>
      <span>
        <b>Free version.</b> Your {noun} is saved only in this browser. Download a copy before you leave or clear your browsing data.
      </span>
      <span className="opacity-80">{last ? (stale ? `Changed since your last download (${new Date(last).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })})` : 'Downloaded and up to date') : 'Not downloaded yet'}</span>
      <span className="flex-1" />
      <button className="ui-btn !h-7 !bg-[var(--accent)] !text-white" onClick={onDownload}>
        Download my {noun}
      </button>
      <a className="ui-btn !h-7" href="/login">
        Sign in
      </a>
    </div>
  )
}
