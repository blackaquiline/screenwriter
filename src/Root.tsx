import { useCallback, useEffect, useRef, useState } from 'react'
import App from './App'
import DocumentApp from './DocumentApp'
import HomePage from './components/HomePage'
import { parseMarkerHash } from './editor/bookmarks'
import { go, HOME_ENABLED, mayLeave, onRoute, parseRoute, showFileInUrl } from './lib/route'
import { cloudQueue, currentFile, isDeletedFile, loadInitialScript, loadScript } from './lib/storage'
import type { Script } from './lib/types'

/** "n" is new each time a file is opened, so the editor always starts fresh with the file it is given. */
type Open = { file: Script; modal?: 'title'; n: number } | null

let opened = 0
const opening = (file: Script, modal?: 'title'): Open => ({ file, modal, n: ++opened })

/** The file the address asks for: a marker link (#marker=<file>.<marker>) or #file=<id>. */
function fileInAddress(): Script | null {
  const id = parseMarkerHash(location.hash)?.scriptId ?? parseRoute(location.hash).file
  return id && !isDeletedFile(id) ? loadScript(id) : null
}

/** Shows Home, or the right editor for the open file: screenplays in App, general documents in DocumentApp. */
export default function Root() {
  const [open, setOpen] = useState<Open>(() => {
    const file = fileInAddress()
    if (file) return opening(file)
    return HOME_ENABLED ? null : opening(loadInitialScript())
  })
  const [inside, setInside] = useState(() => parseRoute(location.hash).in)
  const openFile = useCallback((file: Script, modal?: 'title') => setOpen(opening(file, modal)), [])

  const openRef = useRef(open)
  useEffect(() => {
    openRef.current = open
    // Remembered for "Continue" on the Home page, and by the free version for its next visit.
    if (open) cloudQueue.setCurrent(open.file.id)
  }, [open])

  useEffect(() => {
    if (!HOME_ENABLED) return
    return onRoute(() => {
      const editing = !!openRef.current
      if (editing && parseMarkerHash(location.hash)) return // the editor follows marker links itself
      if (editing && !mayLeave()) {
        // Couldn't save, so the editor stays open. Saving a file makes it the current one, so that's the one open.
        showFileInUrl(currentFile()?.id ?? openRef.current!.file.id)
        return
      }
      setInside(parseRoute(location.hash).in)
      const file = fileInAddress()
      setOpen(file ? opening(file) : null)
    })
  }, [])

  if (!open) return <HomePage inside={inside} onOpen={(s) => go({ file: s.id })} />
  return open.file.kind === 'document' ? (
    <DocumentApp key={open.n} initial={open.file} onOpenFile={openFile} />
  ) : (
    <App key={open.n} initial={open.file} initialModal={open.modal} onOpenDocument={openFile} />
  )
}
