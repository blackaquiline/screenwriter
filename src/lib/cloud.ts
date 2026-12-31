import { binCopy, eraseGone, expireBin, hasOverdue } from './bin'
import { isGone } from './libraryModel'
import { librarySync, mergeFromSite, placeCopy, readLibrary } from './library'
import { withTitle } from './document'
import type { Script } from './types'
import { FREE_MODE, ME, cloudQueue, isDeletedFile, listScripts, loadScript, newId, normalizeScript, removeLocalScript, storeScript } from './storage'

/**
 * Cloud save for signed-in people. The browser stays the main copy (so writing
 * works offline); changed scripts are sent to the site about once a minute and
 * when the tab is hidden, and scripts saved from other computers are pulled in
 * when the app opens. The server enforces per-person limits (worker/cloud.ts).
 *
 * If a script was changed on two computers, neither version is lost: the other
 * computer's version is kept here as a separate copy.
 */

export const CLOUD_ENABLED = !FREE_MODE && !!ME && typeof window !== 'undefined' && window.self === window.top
const SYNC_EVERY_MS = 60_000

export interface CloudStatus {
  state: 'off' | 'idle' | 'syncing' | 'saved' | 'offline' | 'error' | 'full' | 'limit'
  lastSync?: number
  message?: string
  /** Files in the recycle bin are counted apart, but take up space (bytes) like the rest. */
  usage?: { scripts: number; binned: number; bytes: number; savesToday: number }
  limits?: { maxScripts: number; maxUserBytes: number; maxScriptBytes: number; dailySaves: number }
  cloudIds?: string[]
}

let status: CloudStatus = { state: CLOUD_ENABLED ? 'idle' : 'off' }
const listeners = new Set<(s: CloudStatus) => void>()
const set = (patch: Partial<CloudStatus>) => {
  status = { ...status, ...patch }
  listeners.forEach((l) => l(status))
}
export const getCloudStatus = () => status
export function onCloudStatus(fn: (s: CloudStatus) => void) {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}

/** Fingerprint of a script's content, ignoring the timestamp, so unchanged scripts are never re-sent. */
function sigOf(s: Script): string {
  const { updatedAt: _u, ...rest } = s
  const str = JSON.stringify(rest)
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 0x01000193)
  return `${str.length}:${(h >>> 0).toString(36)}`
}

const api = (path: string, init?: RequestInit) => fetch(`/api/cloud${path}`, { credentials: 'same-origin', ...init })

async function fetchScript(id: string): Promise<Script | null> {
  const r = await api(`/scripts/${id}`)
  return r.ok ? normalizeScript((await r.json()) as Script) : null
}

/** The site's clock, so a computer with the wrong date doesn't empty the recycle bin early. */
let siteTime: number | undefined

let openScriptId: string | null = null
/** Called once the editor is showing a script: from then on the open script is never replaced underneath it. */
export function setOpenScript(id: string | null) {
  openScriptId = id
}

async function refreshList(): Promise<{ id: string; title: string; updatedAt: number; size: number }[] | null> {
  const r = await api('')
  if (r.status === 401) {
    set({ state: 'error', message: 'You were signed out. Sign in again to keep saving to the site.' })
    return null
  }
  if (!r.ok) throw new Error(String(r.status))
  siteTime = Date.parse(r.headers.get('date') ?? '') || undefined
  const data = await r.json()
  set({ usage: data.usage, limits: data.limits, cloudIds: data.scripts.map((s: { id: string }) => s.id) })
  // Projects and folders changed on another computer (0 means the site has none).
  if (typeof data.library === 'number' && data.library !== librarySync.get().rev) await pullLibrary()
  return data.scripts
}

async function pullLibrary() {
  const r = await api('/library')
  if (!r.ok) return
  const { rev, data } = (await r.json()) as { rev: number; data: string | null }
  mergeFromSite(data, rev)
}

/** Send projects, folders and what's in them. If another computer got there first, combine the two and try again. */
async function pushLibrary(keepalive?: boolean): Promise<Partial<CloudStatus> | null> {
  for (let attempt = 0; attempt < 4 && librarySync.get().dirty; attempt++) {
    const body = JSON.stringify(readLibrary())
    const r = await api(`/library?base=${librarySync.get().rev}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body, keepalive: keepalive && body.length < 60_000 })
    const answer = await r.json().catch(() => ({}))
    if (r.ok) librarySync.set({ rev: answer.rev, dirty: JSON.stringify(readLibrary()) !== body })
    else if (r.status === 409) mergeFromSite(answer.data, answer.rev)
    else if (r.status === 401) return { state: 'error', message: 'You were signed out. Sign in again to keep saving to the site.' }
    else if (r.status === 429) return { state: 'limit', message: answer.message }
    else return { state: 'error', message: "Your projects and folders couldn't be saved to the site. It will try again shortly." }
  }
  return null
}

/** Pull in scripts saved from other computers. Run before the app first renders. */
export async function initialSync(): Promise<void> {
  if (!CLOUD_ENABLED) return
  set({ state: 'syncing' })
  try {
    const remote = await refreshList()
    if (!remote) return
    eraseGone()
    const lib = readLibrary()
    const dirty = cloudQueue.dirty()
    const deleted = cloudQueue.deleted()
    const synced = cloudQueue.synced()
    const remoteIds = new Set(remote.map((r) => r.id))
    let pickCurrent = !listScripts().length
    for (const r of remote) {
      if (deleted.has(r.id) || r.id === openScriptId) continue
      if (isGone(lib, r)) {
        cloudQueue.markDeleted(r.id) // deleted for good, but the site wasn't told yet
        continue
      }
      const local = loadScript(r.id)
      if (local && (synced[r.id]?.at === r.updatedAt || dirty.has(r.id))) continue // up to date, or edited here (sent on the next sync)
      if (local && local.updatedAt >= r.updatedAt) continue
      const s = await fetchScript(r.id)
      if (!s) continue
      storeScript(s)
      cloudQueue.setSynced(s.id, { at: r.updatedAt, sig: sigOf(s) })
      // On a computer with no scripts yet, open the most recent one from the site.
      if (pickCurrent && !s.archivedAt && !isDeletedFile(s.id)) {
        cloudQueue.setCurrent(s.id)
        pickCurrent = false
      }
    }
    // A script this computer synced before that is gone from the site was deleted on another
    // computer, so remove it here too (unless it was edited here since). If the site has no
    // scripts at all, skip this, so nothing is lost if cloud storage was ever reset.
    if (remote.length) {
      for (const m of listScripts()) {
        if (remoteIds.has(m.id) || !synced[m.id] || m.id === openScriptId) continue
        // Restored here while another computer was deleting it for good: it goes back to the site (below).
        if (lib.bin[m.id] && !lib.bin[m.id].deletedAt) continue
        const local = loadScript(m.id)
        const unchanged = !dirty.has(m.id) || (local && sigOf(local) === synced[m.id].sig)
        if (unchanged) {
          removeLocalScript(m.id)
          cloudQueue.setSynced(m.id, null)
        }
      }
    }
    // Scripts that exist only here get uploaded.
    for (const m of listScripts()) {
      if (!remoteIds.has(m.id)) {
        cloudQueue.setSynced(m.id, null)
        cloudQueue.markDirty(m.id)
      }
    }
    set({ state: 'saved', lastSync: Date.now(), message: undefined })
  } catch {
    set({ state: 'offline', message: "Can't reach the site right now. Your work is saved in this browser." })
  }
}

let busy = false
const blockedUntil = new Map<string, number>()

/** Send changed and deleted scripts to the site. */
export async function flush(opts: { keepalive?: boolean; manual?: boolean } = {}): Promise<void> {
  if (!CLOUD_ENABLED || busy) return
  if (status.state === 'limit' && !opts.manual) return
  const dirty = [...cloudQueue.dirty()]
  const overdue = hasOverdue()
  if (!dirty.length && !cloudQueue.deleted().size && !overdue && !librarySync.get().dirty && !opts.manual) return
  busy = true
  set({ state: 'syncing' })
  let outcome: Partial<CloudStatus> = { state: 'saved', message: undefined }
  try {
    // Another computer may have restored a file since this one last looked, so ask before emptying anything.
    if (overdue && (await refreshList())) expireBin(Math.min(Date.now(), siteTime ?? Date.now()))
    const refused = await pushLibrary(opts.keepalive)
    outcome = { ...outcome, ...refused }
    if (!refused) eraseGone(openScriptId)
    const { bin } = readLibrary()
    for (const id of refused ? [] : cloudQueue.deleted()) {
      if (bin[id] && !bin[id].gone) {
        cloudQueue.clearDeleted(id) // restored on another computer
        continue
      }
      // A version saved after the file was deleted is kept.
      const r = await api(`/scripts/${id}${bin[id] ? `?before=${bin[id].deletedAt}` : ''}`, { method: 'DELETE', keepalive: opts.keepalive })
      if (r.ok || r.status === 404) {
        cloudQueue.clearDeleted(id)
        cloudQueue.setSynced(id, null)
      }
    }
    for (const id of dirty) {
      if (!opts.manual && (blockedUntil.get(id) ?? 0) > Date.now()) continue
      const s = loadScript(id)
      if (!s) {
        cloudQueue.clearDirty(id)
        continue
      }
      const sig = sigOf(s)
      const prev = cloudQueue.synced()[id]
      if (prev && prev.sig === sig) {
        cloudQueue.clearDirty(id)
        continue
      }
      const res = await push(s, prev?.at ?? 0, opts.keepalive)
      if (res.ok) {
        cloudQueue.setSynced(id, { at: s.updatedAt, sig })
        const now = loadScript(id)
        if (!now || sigOf(now) === sig) cloudQueue.clearDirty(id) // else it changed while sending: goes next time
        continue
      }
      const body = await res.json().catch(() => ({}))
      if (res.status === 409) {
        // Changed on another computer too. Keep that version as a copy, then save this one.
        const theirs = await fetchScript(id)
        if (theirs && sigOf(theirs) === sig) {
          // Not another computer: this same version got there, but the page closed or reloaded before the answer came back.
          cloudQueue.setSynced(id, { at: theirs.updatedAt, sig })
          cloudQueue.clearDirty(id)
        } else if (theirs) {
          const copy = withTitle(normalizeScript({ ...theirs, id: newId(), drive: undefined, archivedAt: undefined }), `${theirs.titlePage.title || 'Untitled'} (from another computer)`)
          storeScript(copy)
          placeCopy(id, copy.id)
          binCopy(id, copy.id)
          cloudQueue.markDirty(copy.id)
          // From here on this computer's version replaces the one on the site.
          cloudQueue.setSynced(id, { at: theirs.updatedAt, sig: '' })
          outcome = { ...outcome, message: `"${s.titlePage.title || 'Untitled'}" was also changed on another computer. That version is saved as a separate script.` }
          const again = await push(s, theirs.updatedAt, opts.keepalive)
          if (again.ok) {
            cloudQueue.setSynced(id, { at: s.updatedAt, sig })
            cloudQueue.clearDirty(id)
          }
        }
      } else if (res.status === 429 && body.error === 'daily_limit') {
        outcome = { state: 'limit', message: body.message }
        break
      } else if (res.status === 429) {
        continue // saved very recently; it goes on the next round
      } else if (res.status === 413 || res.status === 507) {
        blockedUntil.set(id, Date.now() + 10 * 60_000)
        outcome = { state: 'full', message: body.message }
      } else if (res.status === 401) {
        outcome = { state: 'error', message: 'You were signed out. Sign in again to keep saving to the site.' }
        break
      } else {
        outcome = { state: 'error', message: 'Saving to the site failed. It will try again shortly.' }
      }
    }
    if (opts.manual || !opts.keepalive) await refreshList().catch(() => {})
    set({ ...outcome, lastSync: outcome.state === 'saved' ? Date.now() : status.lastSync })
  } catch {
    set({ state: 'offline', message: "Can't reach the site right now. Your work is saved in this browser and will be sent when you're back online." })
  } finally {
    busy = false
  }
}

function push(s: Script, base: number, keepalive?: boolean) {
  const body = JSON.stringify(s)
  return api(`/scripts/${s.id}?base=${base}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body,
    keepalive: keepalive && body.length < 60_000, // browsers cap keepalive bodies at 64 KB
  })
}

/** After files went to the recycle bin or left it: tell the site, or without one, empty what's overdue. */
export function binChanged() {
  if (CLOUD_ENABLED) return void flush()
  expireBin()
  eraseGone()
}

let started = false
export function startAutoSync() {
  if (!CLOUD_ENABLED || started) return
  started = true
  setInterval(() => void flush(), SYNC_EVERY_MS)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flush({ keepalive: true })
  })
  window.addEventListener('online', () => void flush())
  setTimeout(() => void flush(), 5_000) // upload anything new from this computer soon after opening
}
