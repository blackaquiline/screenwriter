import { defaultBoard, defaultNotes, type Script } from './types'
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
function readMe(): { name: string; admin: boolean } | null {
  if (typeof document === 'undefined') return null
  const raw = document.cookie.split(';').map((c) => c.trim()).find((c) => c.startsWith('sw_me='))
  if (!raw) return null
  const [name, role] = decodeURIComponent(raw.slice(6)).split(':')
  return name ? { name, admin: role === 'a' } : null
}
export const ME = FREE_MODE ? null : readMe()
export const IS_ADMIN = !!ME?.admin
const NS = FREE_MODE ? 'swfree' : ME && !ME.admin ? `swu~${ME.name}` : 'sw'

const INDEX_KEY = `${NS}:index`
const CURRENT_KEY = `${NS}:current`
const scriptKey = (id: string) => `${NS}:script:${id}`

export interface ScriptMeta {
  id: string
  title: string
  updatedAt: number
}

export function newId() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
}

export function listScripts(): ScriptMeta[] {
  try {
    return (JSON.parse(localStorage.getItem(INDEX_KEY) ?? '[]') as ScriptMeta[]).sort((a, b) => b.updatedAt - a.updatedAt)
  } catch {
    return []
  }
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
  return {
    ...s,
    board: s.board ?? defaultBoard(),
    stash: s.stash ?? [],
    notes: { ...defaultNotes(), ...(s.notes ?? {}) },
    comments: s.comments ?? [],
    voices: s.voices ?? {},
  }
}

export function saveScript(script: Script) {
  localStorage.setItem(scriptKey(script.id), JSON.stringify(script))
  const list = listScripts().filter((m) => m.id !== script.id)
  list.push({ id: script.id, title: script.titlePage.title || 'Untitled', updatedAt: script.updatedAt })
  writeIndex(list)
  localStorage.setItem(CURRENT_KEY, script.id)
}

export function deleteScript(id: string) {
  localStorage.removeItem(scriptKey(id))
  writeIndex(listScripts().filter((m) => m.id !== id))
}

export function createScript(kind: 'blank' | 'sample' = 'blank'): Script {
  const s = normalizeScript(kind === 'sample' ? sampleScript(newId()) : blankScript(newId()))
  saveScript(s)
  return s
}

export function loadInitialScript(): Script {
  const current = localStorage.getItem(CURRENT_KEY)
  if (current) {
    const s = loadScript(current)
    if (s) return s
  }
  const first = listScripts()[0]
  if (first) {
    const s = loadScript(first.id)
    if (s) return s
  }
  return createScript('sample')
}

/* Preferences */

export type Theme = 'light' | 'dark' | 'sepia'

export interface Prefs {
  theme: Theme
  leftOpen: boolean
  rightOpen: boolean
  rightTab: 'cast' | 'stash' | 'notes'
  view: 'script' | 'split' | 'board'
  dailyGoal: number
}

const PREFS_KEY = `${NS}:prefs`

export function loadPrefs(): Prefs {
  const d: Prefs = { theme: 'light', leftOpen: true, rightOpen: true, rightTab: 'cast', view: 'script', dailyGoal: 3 }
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
