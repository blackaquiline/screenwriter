import { after, editLibrary, readLibrary } from './library'
import { binOf, binOverdue, isDeleted, isGone } from './libraryModel'
import { deleteSnapshotsOf } from './snapshots'
import { deleteScript, letGo, listScripts, loadScript, saveOtherScript } from './storage'
import type { Script } from './types'

/**
 * The recycle bin. Deleting a file only marks it, next to the projects and folders (lib/library.ts),
 * so deleting and restoring reach other computers the same way moving a file does, and the newest
 * of the two wins. The file, its place and its draft snapshots stay as they were until it is
 * deleted for good: by hand, after BIN_DAYS, or when more than BIN_MAX files are in the bin.
 */

/** Move files to the recycle bin. "open" is the file in the editor, with typing that may not be saved yet. */
export function binFiles(ids: string[], open?: Script) {
  if (open && ids.includes(open.id)) {
    const saved = loadScript(open.id)
    try {
      if (JSON.stringify(saved) !== JSON.stringify(open)) saveOtherScript({ ...open, updatedAt: Date.now() })
    } catch (e) {
      console.error('The last typing could not be saved before deleting', e)
    }
  }
  const changed = new Map(listScripts().map((m) => [m.id, m.updatedAt]))
  editLibrary((lib) => {
    // Never before the file's last change, even if that came from a computer whose clock is ahead.
    for (const id of ids) lib.bin[id] = { deletedAt: Math.max(Date.now(), changed.get(id) ?? 0), at: after(lib.bin[id]?.at) }
  })
  ids.forEach(letGo)
}

export const restoreFiles = (ids: string[]) =>
  editLibrary((lib) => {
    for (const id of ids) lib.bin[id] = { at: after(lib.bin[id]?.at) }
  })

/** The file, and the draft snapshots of it in this browser. */
function erase(id: string) {
  deleteScript(id)
  deleteSnapshotsOf(id).catch((e) => console.error('Draft snapshots could not be deleted', e))
}

export function deleteForGood(ids: string[]) {
  const files = listScripts().filter((m) => ids.includes(m.id))
  // The files go first: that makes room for the marks if the browser's storage is full.
  files.forEach((m) => erase(m.id))
  editLibrary((lib) => {
    for (const m of files) lib.bin[m.id] = { deletedAt: isDeleted(lib, m) ? lib.bin[m.id].deletedAt : Math.max(Date.now(), m.updatedAt), gone: true, at: after(lib.bin[m.id]?.at) }
  })
}

/** A copy of a deleted file that sync made (see cloud.ts) belongs in the bin too, unless it is newer than the deletion. */
export function binCopy(originalId: string, copyId: string) {
  const mark = readLibrary().bin[originalId]
  if (mark?.deletedAt) editLibrary((lib) => (lib.bin[copyId] = { ...mark }))
}

export const listBin = () => binOf(readLibrary(), listScripts())
export const hasOverdue = () => binOverdue(readLibrary(), listScripts()).length > 0

/** Mark files whose time is up as gone. When signed in, only right after hearing from the site what other computers did. */
export function expireBin(now?: number) {
  const overdue = binOverdue(readLibrary(), listScripts(), now)
  if (overdue.length)
    editLibrary((lib) => {
      // Nobody decided anything just now, so this is barely newer than the deletion: restoring the file on another computer wins.
      for (const f of overdue) lib.bin[f.id] = { ...lib.bin[f.id], gone: true, at: lib.bin[f.id].at + 1 }
    })
}

/** Erase what was deleted for good, here or on another computer. */
export function eraseGone(except?: string | null) {
  const lib = readLibrary()
  for (const m of listScripts()) if (m.id !== except && isGone(lib, m)) erase(m.id)
}
