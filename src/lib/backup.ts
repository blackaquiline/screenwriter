import { withTitle } from './document'
import { buildDocumentFile, buildScriptFile } from './exportFiles'
import * as drive from './gdrive'
import { placeOfFile, readLibrary, restorePlace } from './library'
import { canonical, chainOf, childrenOf, type Library } from './libraryModel'
import { FREE_MODE, isDeletedFile, listFiles, loadScript, newId, normalizeScript, saveOtherScript } from './storage'
import type { Script } from './types'

/** Google Drive backups of whole files, in Drive folders that match the person's projects and folders. */

const chainFor = (lib: Library, fileId: string) => chainOf(lib, placeOfFile(fileId))

async function send(tree: drive.Tree, folder: string, lib: Library, s: Script): Promise<drive.DriveIds> {
  const copy = s.kind === 'document' ? (await buildDocumentFile(s, 'docx')).blob : await (await buildScriptFile(s, 'fountain')).text()
  const chain = chainFor(lib, s.id)
  // The projects and folders go along, so a restored copy can bring back ones that aren't there any more.
  const json = JSON.stringify({ app: 'screenwriter', version: 1, script: s, place: chain.at(-1)?.id, containers: Object.fromEntries(chain.map(({ id, ...c }) => [id, c])) })
  return { ...(await drive.backup(tree, folder, s.titlePage.title, json, copy, s.drive ?? {})), sig: contentSig(s) }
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

/** The file open in an editor: its latest typing, and the way to change it without the editor overwriting that. */
interface OpenFile {
  getCurrent: () => Script
  save: (ids: drive.DriveIds) => void
}
let editor: OpenFile | null = null
/** Returns what to call when the editor closes or this changes. */
export function attachEditor(e: OpenFile) {
  editor = e
  return () => {
    if (editor === e) editor = null
  }
}
const current = (id: string) => {
  const open = editor?.getCurrent()
  return open?.id === id ? open : loadScript(id)
}

/** Keeps a file's new Drive ids. It may have been changed, closed or deleted during the upload. */
export function saveIds(id: string, ids: drive.DriveIds) {
  if (isDeletedFile(id)) return
  if (editor?.getCurrent().id === id) return editor.save(ids)
  const now = loadScript(id)
  // A millisecond is enough for other computers to notice, without making an old draft look new.
  if (now) saveOtherScript({ ...now, drive: ids, updatedAt: now.updatedAt + 1 })
}

/** A fingerprint of what is backed up. Keeping the Drive ids in a file changes its time but not this. */
function contentSig(s: Script): string {
  const { updatedAt: _u, drive: _d, ...rest } = s
  const str = canonical(rest)
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 0x01000193)
  return `${str.length}:${(h >>> 0).toString(36)}`
}
const isUnchanged = (s: Script) => !!s.drive && ((s.drive.lastBackup ?? 0) >= s.updatedAt || s.drive.sig === contentSig(s))

export const backUpFile = (s: Script) =>
  alone(async () => {
    const tree = await drive.readTree()
    const lib = readLibrary()
    saveIds(s.id, await send(tree, await drive.ensureFolder(tree, chainFor(lib, s.id)), lib, s))
  })

export interface BackupResult {
  saved: number
  /** Already on Drive and not changed since. */
  unchanged: number
  failed: string[]
  error?: string
}

/** Every file that isn't in the recycle bin, and every project and folder, including empty ones. */
export const backUpEverything = (o: { onProgress?: (done: number, total: number) => void; stopped?: () => boolean } = {}) =>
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
      if (o.stopped?.()) break
      o.onProgress?.(i, files.length)
      try {
        const s = current(m.id)
        if (!s) throw new Error('This file could not be read.')
        const folder = await drive.ensureFolder(tree, chainFor(lib, m.id))
        if (drive.isUpToDate(tree, folder, isUnchanged(s), s.drive ?? {})) {
          out.unchanged++
          continue
        }
        saveIds(m.id, await send(tree, folder, lib, s))
        out.saved++
      } catch (e) {
        out.failed.push(m.title)
        out.error = e instanceof Error ? e.message : String(e)
      }
    }
    return out
  })

export const AUTO_MINUTES = 5
/** Changes when any file, project or folder does. */
const stateOfFiles = () => canonical([listFiles().map((m) => [m.id, m.updatedAt]), readLibrary().places, readLibrary().containers])
let backedUpState = ''

/** Backs up what changed, without asking for anything: it only runs while Google's permission lasts. */
export async function autoBackup() {
  if (running || !drive.isConnected() || stateOfFiles() === backedUpState) return
  try {
    const r = await backUpEverything()
    if (!r.failed.length) backedUpState = stateOfFiles()
    else console.error('Automatic backup:', r.error)
  } catch (e) {
    console.error('Automatic backup:', e)
  }
}
export function startAutoBackup() {
  if (FREE_MODE) return
  // Before 2027 the Client ID was only kept in the browser it was entered in.
  if (backupSummary().last) drive.shareClientId()
  setInterval(() => void autoBackup(), AUTO_MINUTES * 60_000)
}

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
