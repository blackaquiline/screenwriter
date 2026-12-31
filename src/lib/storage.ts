import { defaultBoard, defaultNotes, type Script } from './types'
import { blankDocument, normalizeDocSettings, withTitle } from './document'
import { isDeleted, mergeLibraries, parseLibrary } from './libraryModel'
import { blankScript, sampleScript } from './sample'

/**
 * Offline-first persistence in localStorage. Kept behind this small API so a
 * Cloudflare (D1/KV) or Supabase sync layer can be added in a later phase.
 */

/**
 * The free version (served at /write, no login) keeps its scripts apart from the
 * signed-in workspace, even in the same browser.
 */
export const FREE_MODE = typeof location !== 'undefined' && /^\/write\/?$/.test(location.pathname)

/**
 * Who is signed in, from the readable sw_me cookie the server sets ("<name>:a"
 * for the admin, "<name>:u" for everyone else). Each person gets their own
 * storage space, so two people sharing a browser never see each other's
 * scripts. The admin keeps the original "sw" space.
 */
export function readMe(): { name: string; admin: boolean; former: string[] } | null {
  if (typeof document === 'undefined') return null
  const raw = document.cookie.split(';').map((c) => c.trim()).find((c) => c.startsWith('sw_me='))
  if (!raw) return null
  const [name, role, former] = decodeURIComponent(raw.slice(6)).split(':')
  return name ? { name, admin: role === 'a', former: former ? former.split('+').filter(Boolean) : [] } : null
}
export const ME = FREE_MODE ? null : readMe()
export const IS_ADMIN = !!ME?.admin
export const NS = FREE_MODE ? 'swfree' : ME && !ME.admin ? `swu~${ME.name}` : 'sw'

/**
 * After someone changes their username (at /account), move what this browser kept
 * under their old names into the new name's space. Runs before anything reads it.
 */
function moveFormerSpaces() {
  if (!ME || ME.admin || !ME.former.length || typeof localStorage === 'undefined') return
  const parse = (v: string | null) => {
    try {
      return v ? JSON.parse(v) : null
    } catch {
      return null
    }
  }
  for (const old of ME.former) {
    if (old === ME.name) continue
    const from = `swu~${old}:`
    const keys: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k?.startsWith(from)) keys.push(k)
    }
    for (const k of keys) {
      const rest = k.slice(from.length)
      const to = `${NS}:${rest}`
      const mine = localStorage.getItem(to)
      const theirs = localStorage.getItem(k)
      if (mine === null || theirs === null) {
        if (theirs !== null) localStorage.setItem(to, theirs)
      } else if (rest === 'index') {
        // Both spaces have scripts: keep every script, newest entry wins.
        const list = [...(parse(theirs) ?? []), ...(parse(mine) ?? [])] as { id: string; updatedAt: number }[]
        const byId = new Map<string, { id: string; updatedAt: number }>()
        for (const m of list) if (!byId.has(m.id) || byId.get(m.id)!.updatedAt < m.updatedAt) byId.set(m.id, m)
        localStorage.setItem(to, JSON.stringify([...byId.values()]))
      } else if (rest === 'cloud:dirty' || rest === 'cloud:deleted') {
        localStorage.setItem(to, JSON.stringify([...new Set([...(parse(theirs) ?? []), ...(parse(mine) ?? [])])]))
      } else if (rest === 'cloud:synced' || rest === 'dictionary') {
        localStorage.setItem(to, JSON.stringify({ ...(parse(theirs) ?? {}), ...(parse(mine) ?? {}) }))
      } else if (rest === 'library') {
        localStorage.setItem(to, JSON.stringify(mergeLibraries(parseLibrary(theirs), parseLibrary(mine))))
      } else if (rest === 'cloud:library') {
        // The two were just combined, so the result has to go to the site.
        localStorage.setItem(to, JSON.stringify({ rev: 0, dirty: true }))
      }
      // Anything else (prefs, current script) keeps the new space's value.
      localStorage.removeItem(k)
    }
  }
}
try {
  moveFormerSpaces()
} catch {
  /* storage full or blocked: the old space stays as it was */
}

const INDEX_KEY = `${NS}:index`
const CURRENT_KEY = `${NS}:current`
const scriptKey = (id: string) => `${NS}:script:${id}`

export interface ScriptMeta {
  id: string
  title: string
  updatedAt: number
  /** Set for general documents; screenplays have none. */
  kind?: 'document'
  archived?: boolean
}

export function newId() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
}

/** Every file in this browser, including ones in the recycle bin. */
export function listScripts(): ScriptMeta[] {
  try {
    return (JSON.parse(localStorage.getItem(INDEX_KEY) ?? '[]') as ScriptMeta[]).sort((a, b) => b.updatedAt - a.updatedAt)
  } catch {
    return []
  }
}

const library = () => parseLibrary(localStorage.getItem(`${NS}:library`))

/** The files that aren't deleted. */
export function listFiles(): ScriptMeta[] {
  const lib = library()
  return listScripts().filter((m) => !isDeleted(lib, m))
}

/** True for a file that is in the recycle bin or on its way out of it, so it can't be opened. */
export function isDeletedFile(id: string): boolean {
  const m = listScripts().find((x) => x.id === id)
  return !!m && isDeleted(library(), m)
}

function writeIndex(list: ScriptMeta[]) {
  localStorage.setItem(INDEX_KEY, JSON.stringify(list))
}

export function loadScript(id: string): Script | null {
  try {
    const raw = localStorage.getItem(scriptKey(id))
    return raw ? normalizeScript(JSON.parse(raw) as Script) : null
  } catch {
    return null
  }
}

/** Fill in fields added after a script was first saved. */
export function normalizeScript(s: Script): Script {
  if (s.kind === 'document') return { ...s, doc: normalizeDocSettings(s.doc), notes: { ...defaultNotes(), ...(s.notes ?? {}) }, comments: s.comments ?? [] }
  return {
    ...s,
    board: s.board ?? defaultBoard(),
    stash: s.stash ?? [],
    notes: { ...defaultNotes(), ...(s.notes ?? {}) },
    comments: s.comments ?? [],
    voices: s.voices ?? {},
    castGroups: s.castGroups ?? [],
  }
}

/** Scripts deleted in this tab. A late autosave (e.g. when the editor closes) must not bring them back. */
const deletedHere = new Set<string>()
/** False once the file is restored, or was changed elsewhere after it was deleted. */
const staysDeleted = (id: string) => deletedHere.has(id) && !listFiles().some((m) => m.id === id)

/** For a file that went to the recycle bin: this tab stops saving it, and it isn't the current file any more. */
export function letGo(id: string) {
  deletedHere.add(id)
  if (localStorage.getItem(CURRENT_KEY) === id) localStorage.removeItem(CURRENT_KEY)
}

export function saveScript(script: Script) {
  if (staysDeleted(script.id)) return
  storeScript(script)
  localStorage.setItem(CURRENT_KEY, script.id)
  if (!FREE_MODE) editIdSet(DIRTY_KEY, (s) => s.add(script.id))
}

/** Save a script that isn't open (e.g. renamed from the scripts menu) without making it current. */
export function saveOtherScript(script: Script) {
  if (staysDeleted(script.id)) return
  storeScript(script)
  if (!FREE_MODE) editIdSet(DIRTY_KEY, (s) => s.add(script.id))
}

/**
 * Archive or restore a file that isn't open. The time it was last changed moves by only a
 * millisecond: enough for other computers to notice, without making an old draft look new.
 */
export function setArchived(id: string, on: boolean) {
  const s = loadScript(id)
  if (s) saveOtherScript({ ...s, archivedAt: on ? Date.now() : undefined, updatedAt: s.updatedAt + 1 })
}

/** A separate copy of a file. A copy of an archived file is not archived. */
export function duplicateOf(s: Script): Script {
  const copy = normalizeScript({ ...s, id: newId(), drive: undefined, archivedAt: undefined, updatedAt: Date.now() })
  return withTitle(copy, `${s.titlePage.title || 'Untitled'} (copy)`)
}

/** Write a script without making it current or queueing it for cloud save (used when it came from the cloud). */
export function storeScript(script: Script) {
  localStorage.setItem(scriptKey(script.id), JSON.stringify(script))
  const list = listScripts().filter((m) => m.id !== script.id)
  list.push({ id: script.id, title: script.titlePage.title || 'Untitled', updatedAt: script.updatedAt, ...(script.kind && { kind: script.kind }), ...(script.archivedAt && { archived: true }) })
  writeIndex(list)
}

/** Remove a file for good, here and on the site. The recycle bin (bin.ts) comes before this. */
export function deleteScript(id: string) {
  removeLocalScript(id)
  if (!FREE_MODE) {
    editIdSet(DIRTY_KEY, (s) => s.delete(id))
    editIdSet(DELETED_KEY, (s) => s.add(id))
  }
}

/** Remove a script from this browser only (also used when it was deleted on another computer). */
export function removeLocalScript(id: string) {
  localStorage.removeItem(scriptKey(id))
  writeIndex(listScripts().filter((m) => m.id !== id))
  letGo(id)
}

/* Cloud save bookkeeping (see cloud.ts): scripts changed or deleted here since the last sync. */
const DIRTY_KEY = `${NS}:cloud:dirty`
const DELETED_KEY = `${NS}:cloud:deleted`
const SYNCED_KEY = `${NS}:cloud:synced`

function readIdSet(key: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(key) ?? '[]') as string[])
  } catch {
    return new Set()
  }
}
function editIdSet(key: string, fn: (s: Set<string>) => void) {
  const s = readIdSet(key)
  fn(s)
  localStorage.setItem(key, JSON.stringify([...s]))
}
export const cloudQueue = {
  dirty: () => readIdSet(DIRTY_KEY),
  deleted: () => readIdSet(DELETED_KEY),
  clearDirty: (id: string) => editIdSet(DIRTY_KEY, (s) => s.delete(id)),
  markDirty: (id: string) => editIdSet(DIRTY_KEY, (s) => s.add(id)),
  markDeleted: (id: string) => editIdSet(DELETED_KEY, (s) => s.add(id)),
  clearDeleted: (id: string) => editIdSet(DELETED_KEY, (s) => s.delete(id)),
  /** Per script: the cloud version this device last saw, and a fingerprint of what it sent. */
  synced(): Record<string, { at: number; sig: string }> {
    try {
      return JSON.parse(localStorage.getItem(SYNCED_KEY) ?? '{}')
    } catch {
      return {}
    }
  },
  setSynced(id: string, v: { at: number; sig: string } | null) {
    const m = cloudQueue.synced()
    if (v) m[id] = v
    else delete m[id]
    localStorage.setItem(SYNCED_KEY, JSON.stringify(m))
  },
  setCurrent: (id: string) => localStorage.setItem(CURRENT_KEY, id),
}

export function createScript(kind: 'blank' | 'sample' = 'blank'): Script {
  const s = normalizeScript(kind === 'sample' ? sampleScript(newId()) : blankScript(newId()))
  saveScript(s)
  return s
}

export function createDocument(): Script {
  const s = normalizeScript(blankDocument(newId()))
  saveScript(s)
  return s
}

/** What to open when the open file goes away: the latest file that isn't archived or deleted, or a blank script. */
export function nextFile(): Script {
  for (const m of listFiles()) {
    const s = m.archived ? null : loadScript(m.id)
    if (s) return s
  }
  return createScript('blank')
}

/** The file that was open last, if it's still in use. */
export function currentFile(): ScriptMeta | null {
  const id = localStorage.getItem(CURRENT_KEY)
  return listFiles().find((m) => m.id === id && !m.archived) ?? null
}

export function loadInitialScript(): Script {
  const current = localStorage.getItem(CURRENT_KEY)
  if (current && !isDeletedFile(current)) {
    const s = loadScript(current)
    if (s) return s
  }
  return listScripts().length ? nextFile() : createScript('sample')
}

/* Preferences */

export type Theme = 'light' | 'dark' | 'sepia'

export interface Prefs {
  theme: Theme
  leftOpen: boolean
  rightOpen: boolean
  rightTab: 'cast' | 'stash' | 'notes' | 'thesaurus'
  /** Right panel tab in documents. */
  docTab: 'thesaurus' | 'notes'
  view: 'script' | 'split' | 'board'
  dailyGoal: number
  /** Page zoom in the editor: a scale (1 = 100%) or 'fit' to fill the editor's width. */
  zoom: number | 'fit'
}

const PREFS_KEY = `${NS}:prefs`

export function loadPrefs(): Prefs {
  const d: Prefs = { theme: 'light', leftOpen: true, rightOpen: true, rightTab: 'cast', docTab: 'thesaurus', view: 'script', dailyGoal: 3, zoom: 1 }
  try {
    return { ...d, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') }
  } catch {
    return d
  }
}

export function savePrefs(p: Prefs) {
  localStorage.setItem(PREFS_KEY, JSON.stringify(p))
}

/* Daily page goal: remembers each script's length at the start of the day. */

const todayKey = () => `${NS}:daily:${new Date().toISOString().slice(0, 10)}`

export function dailyBaseline(scriptId: string, currentLines: number): number {
  const key = todayKey()
  let data: Record<string, number> = {}
  try {
    data = JSON.parse(localStorage.getItem(key) ?? '{}')
  } catch {
    /* ignore */
  }
  if (data[scriptId] === undefined) {
    data[scriptId] = currentLines
    localStorage.setItem(key, JSON.stringify(data))
  }
  return data[scriptId]
}

/* Free version: remember when the writer last downloaded their work. */
const EXPORT_KEY = `${NS}:lastExport`
export function markExported(scriptId: string) {
  try {
    const m = JSON.parse(localStorage.getItem(EXPORT_KEY) ?? '{}')
    m[scriptId] = Date.now()
    localStorage.setItem(EXPORT_KEY, JSON.stringify(m))
  } catch {
    /* ignore */
  }
}
export function lastExported(scriptId: string): number {
  try {
    return JSON.parse(localStorage.getItem(EXPORT_KEY) ?? '{}')[scriptId] ?? 0
  } catch {
    return 0
  }
}
