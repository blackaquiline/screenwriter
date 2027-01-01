import { withTitle } from './document'
import { buildDocumentFile, buildScriptFile } from './exportFiles'
import * as drive from './gdrive'
import { placeOfFile, readLibrary, restorePlace } from './library'
import { chainOf, childrenOf, type Library } from './libraryModel'
import { isDeletedFile, listFiles, loadScript, newId, normalizeScript, saveOtherScript } from './storage'
import type { Script } from './types'

/** Google Drive backups of whole files, in Drive folders that match the person's projects and folders. */

const chainFor = (lib: Library, fileId: string) => chainOf(lib, placeOfFile(fileId))

async function send(tree: drive.Tree, folder: string, lib: Library, s: Script): Promise<drive.DriveIds> {
  const copy = s.kind === 'document' ? (await buildDocumentFile(s, 'docx')).blob : await (await buildScriptFile(s, 'fountain')).text()
  const chain = chainFor(lib, s.id)
  // The projects and folders go along, so a restored copy can bring back ones that aren't there any more.
  const json = JSON.stringify({ app: 'screenwriter', version: 1, script: s, place: chain.at(-1)?.id, containers: Object.fromEntries(chain.map(({ id, ...c }) => [id, c])) })
  return drive.backup(tree, folder, s.titlePage.title, json, copy, s.drive ?? {})
}

let running = false
/** One at a time, or two could make the same Drive folder twice. */
async function alone<T>(fn: () => Promise<T>): Promise<T> {
  if (running) throw new Error('A backup is already running. Wait for it to finish.')
  running = true
  try {
    return await fn()
  } finally {
    running = false
  }
}

/** Keeps a file's new Drive ids. */
export type SaveIds = (id: string, ids: drive.DriveIds) => void

/** For a file that isn't open. It may have been changed or deleted in another tab during the upload. */
export const saveIds: SaveIds = (id, ids) => {
  const now = isDeletedFile(id) ? null : loadScript(id)
  // A millisecond is enough for other computers to notice, without making an old draft look new.
  if (now) saveOtherScript({ ...now, drive: ids, updatedAt: now.updatedAt + 1 })
}

export const backUpFile = (s: Script, save: SaveIds) =>
  alone(async () => {
    const tree = await drive.readTree()
    const lib = readLibrary()
    save(s.id, await send(tree, await drive.ensureFolder(tree, chainFor(lib, s.id)), lib, s))
  })

export interface BackupResult {
  saved: number
  /** Already on Drive and not changed since. */
  unchanged: number
  failed: string[]
  error?: string
}

/** Every file that isn't in the recycle bin, and every project and folder, including empty ones. */
export const backUpEverything = (o: { getOpen?: () => Script; save: SaveIds; onProgress: (done: number, total: number) => void; stopped: () => boolean }) =>
  alone(async (): Promise<BackupResult> => {
    const tree = await drive.readTree()
    const lib = readLibrary()
    for (const top of childrenOf(lib)) {
      await drive.ensureFolder(tree, [top])
      for (const c of childrenOf(lib, top.id)) await drive.ensureFolder(tree, [top, c])
    }
    const files = listFiles()
    const out: BackupResult = { saved: 0, unchanged: 0, failed: [] }
    for (const [i, m] of files.entries()) {
      if (o.stopped()) break
      o.onProgress(i, files.length)
      try {
        const open = o.getOpen?.()
        const s = open?.id === m.id ? open : loadScript(m.id)
        if (!s) throw new Error('This file could not be read.')
        const folder = await drive.ensureFolder(tree, chainFor(lib, m.id))
        if (drive.isUpToDate(tree, folder, s.updatedAt, s.drive ?? {})) {
          out.unchanged++
          continue
        }
        o.save(m.id, await send(tree, folder, lib, s))
        out.saved++
      } catch (e) {
        out.failed.push(m.title)
        out.error = e instanceof Error ? e.message : String(e)
      }
    }
    return out
  })

/** What the app knows about backups without asking Google. It is kept in the files, so it follows the person to other computers. */
export function backupSummary() {
  const files = listFiles()
  const done = files.map((m) => loadScript(m.id)?.drive).filter((d) => !!d?.lastBackup) as drive.DriveIds[]
  const latest = done.sort((a, b) => b.lastBackup! - a.lastBackup!)[0] as drive.DriveIds | undefined
  return { total: files.length, backedUp: done.length, last: latest?.lastBackup, rootId: latest?.rootId }
}

/** A new file from a backup, put in the project or folder it was in. The caller saves and opens it. */
export function fileFromBackup(raw: string): Script {
  const data = JSON.parse(raw) as { script?: Script; place?: string; containers?: unknown }
  if (!data.script) throw new Error('That file is not a WP Screenwriter backup.')
  const s = withTitle(normalizeScript({ ...data.script, id: newId(), drive: undefined, archivedAt: undefined, updatedAt: Date.now() }), `${data.script.titlePage.title || 'Untitled'} (from Drive)`)
  restorePlace(s.id, data.place, data.containers)
  return s
}
