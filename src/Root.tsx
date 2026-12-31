import { useCallback, useState } from 'react'
import App from './App'
import DocumentApp from './DocumentApp'
import { parseMarkerHash } from './editor/bookmarks'
import { loadInitialScript, loadScript } from './lib/storage'
import type { Script } from './lib/types'

/** Shows the right editor for the open file: screenplays in App, general documents in DocumentApp. */
export default function Root() {
  // A marker link (#marker=<file>.<marker>) opens that file; otherwise the last one.
  const [open, setOpen] = useState<{ file: Script; modal?: 'title' }>(() => {
    const h = parseMarkerHash(location.hash)
    return { file: (h && loadScript(h.scriptId)) || loadInitialScript() }
  })
  const openFile = useCallback((file: Script, modal?: 'title') => setOpen({ file, modal }), [])
  return open.file.kind === 'document' ? (
    <DocumentApp key={open.file.id} initial={open.file} onOpenFile={openFile} />
  ) : (
    <App key={open.file.id} initial={open.file} initialModal={open.modal} onOpenDocument={openFile} />
  )
}
