/**
 * The spell checker as the app sees it: settings, the person's own dictionary (kept in
 * this browser and, when signed in, on the site so it follows them to other computers),
 * and a cache of which words are misspelled. The dictionary itself lives in a Web Worker
 * (spell.worker.ts) that is only started once a script is open.
 */
import { CLOUD_ENABLED } from '../lib/cloud'
import { NS } from '../lib/storage'
import { normalize } from './core'
import type { FromWorker, SpellLang, ToWorker } from './spell.worker'
import { SCREENPLAY_WORDS, SPOKEN_WORDS } from './words'

export type { SpellLang }

export interface SpellSettings {
  /** Red underlines while typing. */
  spelling: boolean
  /** Blue underlines while typing. */
  grammar: boolean
  lang: SpellLang
}

const SETTINGS_KEY = `${NS}:spell`
const DICT_KEY = `${NS}:dictionary`

function loadSettings(): SpellSettings {
  const d: SpellSettings = { spelling: true, grammar: true, lang: navigator.language === 'en-GB' ? 'en-GB' : 'en-US' }
  try {
    return { ...d, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') }
  } catch {
    return d
  }
}

/**
 * The person's dictionary: each word with when it was last added or removed, so that
 * two computers can be merged without a removed word coming back (latest change wins).
 */
type DictEntries = Record<string, [at: number, removed: 0 | 1]>

function loadDict(): DictEntries {
  try {
    return JSON.parse(localStorage.getItem(DICT_KEY) ?? '{}') as DictEntries
  } catch {
    return {}
  }
}

function merge(a: DictEntries, b: DictEntries): DictEntries {
  const out = { ...a }
  for (const [w, e] of Object.entries(b)) if (!out[w] || e[0] > out[w][0]) out[w] = e
  return out
}

const key = (w: string) => normalize(w).toLowerCase()

class SpellEngine {
  settings = loadSettings()
  private dict = loadDict()
  private worker: Worker | null = null
  private state: 'off' | 'loading' | 'ready' | 'failed' = 'off'
  private cache = new Map<string, boolean>()
  private pending = new Set<string>()
  private inFlight = new Map<number, string[]>()
  private flushTimer = 0
  private nextId = 1
  private suggestWaiters = new Map<number, (list: string[]) => void>()
  private suggestCache = new Map<string, string[]>()
  private listeners = new Set<() => void>()
  private idleWaiters: (() => void)[] = []
  private syncTimer = 0
  /** Words ignored in the open script ("Ignore" in the menu). */
  ignored = new Set<string>()
  /** Bumped whenever something that changes the underlines changes. */
  version = 0

  /** Words and grammar issues ignored in the open script. */
  setIgnored(list: string[]) {
    const next = new Set(list.map(key))
    if (next.size === this.ignored.size && [...next].every((w) => this.ignored.has(w))) return
    this.ignored = next
    this.changed()
  }

  /** Start the worker (once). Cheap to call often. */
  start() {
    if (this.worker || typeof Worker === 'undefined') return
    this.state = 'loading'
    this.worker = new Worker(new URL('./spell.worker.ts', import.meta.url), { type: 'module' })
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.onMessage(e.data)
    this.worker.onerror = () => {
      this.state = 'failed'
      this.resolveIdle()
    }
    this.send({ type: 'init', lang: this.settings.lang, words: this.words() })
    if (CLOUD_ENABLED) void this.pull()
  }

  get ready() {
    return this.state === 'ready'
  }
  get failed() {
    return this.state === 'failed'
  }

  private send(m: ToWorker) {
    this.worker?.postMessage(m)
  }

  private onMessage(m: FromWorker) {
    if (m.type === 'ready') {
      this.state = 'ready'
      this.flush()
      this.changed()
    } else if (m.type === 'failed') {
      this.state = 'failed'
      this.resolveIdle()
    } else if (m.type === 'checked') {
      const words = this.inFlight.get(m.id) ?? []
      this.inFlight.delete(m.id)
      const bad = new Set(m.bad)
      for (const w of words) this.cache.set(w, !bad.has(w))
      if (bad.size) this.changed()
      if (!this.inFlight.size && !this.pending.size) this.resolveIdle()
    } else if (m.type === 'suggested') {
      this.suggestCache.set(m.word, m.list)
      this.suggestWaiters.get(m.id)?.(m.list)
      this.suggestWaiters.delete(m.id)
    }
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  private changed() {
    this.version++
    this.listeners.forEach((l) => l())
  }

  setSettings(patch: Partial<SpellSettings>) {
    const langChanged = patch.lang && patch.lang !== this.settings.lang
    this.settings = { ...this.settings, ...patch }
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings))
    if (langChanged && this.worker) {
      this.cache.clear()
      this.suggestCache.clear()
      this.state = 'loading'
      this.send({ type: 'init', lang: this.settings.lang, words: this.words() })
    }
    this.changed()
  }

  /**
   * Is this word spelled right? 'pending' means the answer isn't known yet; it is asked
   * for in the background and subscribers hear about it when it arrives.
   */
  status(word: string): 'ok' | 'bad' | 'pending' {
    const k = key(word)
    if (this.ignored.has(k) || this.has(k) || SPOKEN_WORDS.has(k) || SCREENPLAY_WORDS.has(k)) return 'ok'
    const hit = this.cache.get(word)
    if (hit !== undefined) return hit ? 'ok' : 'bad'
    if (this.state === 'failed') return 'ok'
    this.pending.add(word)
    if (!this.flushTimer) this.flushTimer = window.setTimeout(() => this.flush(), 40)
    return 'pending'
  }

  private flush() {
    this.flushTimer = 0
    if (this.state !== 'ready' || !this.pending.size) return
    const words = [...this.pending]
    this.pending.clear()
    for (let i = 0; i < words.length; i += 2000) {
      const id = this.nextId++
      const chunk = words.slice(i, i + 2000)
      this.inFlight.set(id, chunk)
      this.send({ type: 'check', id, words: chunk })
    }
  }

  /** Resolves once every word asked about so far has an answer. */
  whenIdle(): Promise<void> {
    if (this.state === 'failed' || (this.state === 'ready' && !this.pending.size && !this.inFlight.size)) return Promise.resolve()
    this.start()
    return new Promise((r) => this.idleWaiters.push(r))
  }

  private resolveIdle() {
    const w = this.idleWaiters
    this.idleWaiters = []
    w.forEach((r) => r())
  }

  suggest(word: string): Promise<string[]> {
    const hit = this.suggestCache.get(word)
    if (hit) return Promise.resolve(hit)
    this.start()
    const id = this.nextId++
    return new Promise((resolve) => {
      this.suggestWaiters.set(id, resolve)
      this.send({ type: 'suggest', id, word })
      setTimeout(() => this.suggestWaiters.has(id) && (this.suggestWaiters.delete(id), resolve([])), 8000)
    })
  }

  /* ---------- The person's dictionary ---------- */

  has(word: string) {
    const e = this.dict[key(word)]
    return !!e && !e[1]
  }

  words(): string[] {
    return Object.keys(this.dict)
      .filter((w) => !this.dict[w][1])
      .sort()
  }

  addWord(word: string) {
    this.setWord(word, false)
  }

  removeWord(word: string) {
    this.setWord(word, true)
    // It may have been cached as correct only because it was in the dictionary.
    for (const w of [...this.cache.keys()]) if (key(w) === key(word)) this.cache.delete(w)
  }

  private setWord(word: string, removed: boolean) {
    const k = key(word)
    if (!k) return
    this.dict = { ...this.dict, [k]: [Date.now(), removed ? 1 : 0] }
    this.saveDict()
    this.send({ type: 'words', words: this.words() })
    this.changed()
    if (CLOUD_ENABLED) {
      clearTimeout(this.syncTimer)
      this.syncTimer = window.setTimeout(() => void this.push(), 1500)
    }
  }

  private saveDict() {
    try {
      localStorage.setItem(DICT_KEY, JSON.stringify(this.dict))
    } catch {
      /* storage full: the words still work until the page is closed */
    }
  }

  /** Bring in words added on other computers. */
  private async pull() {
    try {
      const r = await fetch('/api/dictionary', { credentials: 'same-origin' })
      if (!r.ok) return
      const remote = ((await r.json()) as { entries?: DictEntries }).entries ?? {}
      const merged = merge(this.dict, remote)
      const localNewer = JSON.stringify(merged) !== JSON.stringify(remote)
      if (JSON.stringify(merged) !== JSON.stringify(this.dict)) {
        this.dict = merged
        this.saveDict()
        this.cache.clear()
        this.send({ type: 'words', words: this.words() })
        this.changed()
      }
      if (localNewer) await this.push()
    } catch {
      /* offline: try again next time */
    }
  }

  private async push() {
    try {
      await fetch('/api/dictionary', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ entries: this.dict }),
      })
    } catch {
      /* offline: sent with the next change */
    }
  }
}

export const spell = new SpellEngine()
