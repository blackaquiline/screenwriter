// The PDF writer (jsPDF and the Courier Prime fonts) is big, so it lives in its own chunk.
// Each deploy gives that chunk a new file name and removes the old one. A tab opened before
// a deploy would then fail to load it the first time someone clicks Download PDF.
// To avoid that, we load the chunk in the background soon after the app starts, keep the
// loaded module for the life of the tab, and explain the problem if loading still fails.

type PdfModule = typeof import('./pdf')

let pending: Promise<PdfModule> | null = null

export function loadPdf(): Promise<PdfModule> {
  if (!pending) {
    pending = import('./pdf').catch((e) => {
      pending = null // let a later click try again
      throw e
    })
  }
  return pending
}

/** Start loading the PDF writer once the browser is idle, so it is ready before anyone exports. */
export function preloadPdf() {
  const start = () => void loadPdf().catch(() => {})
  const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }
  if (w.requestIdleCallback) w.requestIdleCallback(start, { timeout: 5000 })
  else setTimeout(start, 2000)
}

/** True when a lazily loaded chunk could not be fetched, which usually means the site was updated. */
export function isStaleChunkError(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e)
  return /dynamically imported module|Importing a module script failed|module script|Failed to fetch/i.test(msg)
}

export function pdfErrorMessage(e: unknown) {
  if (isStaleChunkError(e)) return 'WP Screenwriter was updated since this page was opened. Reload the page, then export again. Your script is saved.'
  return `Could not make the PDF: ${e instanceof Error ? e.message : String(e)}`
}
