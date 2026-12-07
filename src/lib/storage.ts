import { defaultBoard, defaultNotes, type Script } from './types'
import { blankScript, sampleScript } from './sample'

/**
 * Offline-first persistence in localStorage. Kept behind this small API so a
 * Cloudflare (D1/KV) or Supabase sync layer can be added in a later phase.
 */

const INDEX_KEY = 'sw:index'
const CURRENT_KEY = 'sw:current'
const scriptKey = (id: string) => `sw:script:${id}`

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

const PREFS_KEY = 'sw:prefs'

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

const todayKey = () => `sw:daily:${new Date().toISOString().slice(0, 10)}`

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
