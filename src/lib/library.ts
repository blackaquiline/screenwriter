import { useMemo, useSyncExternalStore } from 'react'
import { addMissing, canonical, childrenOf, emptyLibrary, mergeLibraries, movedOrder, parseLibrary, placeOf, TOP, WORKING, workingIds, type Container, type Library } from './libraryModel'
import { NS, newId } from './storage'

/** Projects and folders, as kept in this browser. cloud.ts saves them to the site. */

const KEY = `${NS}:library`
const SYNC_KEY = `${NS}:cloud:library`
export const MAX_NAME = 80

const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => e.key === KEY && emit()) // changed in another tab

const readRaw = () => localStorage.getItem(KEY) ?? ''
export const readLibrary = () => parseLibrary(readRaw())

export function useLibrary(): Library {
  const raw = useSyncExternalStore((l) => {
    listeners.add(l)
    return () => listeners.delete(l)
  }, readRaw)
  return useMemo(() => parseLibrary(raw), [raw])
}

/** Which version from the site this browser last saw, and whether there is anything newer here. */
export const librarySync = {
  get(): { rev: number; dirty: boolean } {
    try {
      return { rev: 0, dirty: false, ...JSON.parse(localStorage.getItem(SYNC_KEY) ?? '{}') }
    } catch {
      return { rev: 0, dirty: false }
    }
  },
  set: (v: { rev: number; dirty: boolean }) => localStorage.setItem(SYNC_KEY, JSON.stringify(v)),
}

/** Combine the site's version with this browser's. */
export function mergeFromSite(raw: string | null, rev: number) {
  const theirs = raw ? parseLibrary(raw) : emptyLibrary()
  const merged = mergeLibraries(readLibrary(), theirs)
  localStorage.setItem(KEY, JSON.stringify(merged))
  librarySync.set({ rev, dirty: canonical(merged) !== canonical(theirs) })
  emit()
}

/** Throws if the browser's storage is full. */
export function editLibrary(fn: (lib: Library) => void) {
  const lib = readLibrary()
  fn(lib)
  localStorage.setItem(KEY, JSON.stringify(lib))
  librarySync.set({ ...librarySync.get(), dirty: true })
  emit()
}

/** Later than the entry it replaces, even if another computer's clock is ahead. */
export const after = (at = 0) => Math.max(Date.now(), at + 1)
const cleanName = (name: string) => name.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME)

export function createContainer(kind: Container['kind'], name: string, parent?: string): string {
  const id = newId()
  const now = Date.now()
  editLibrary((lib) => (lib.containers[id] = { kind, name: cleanName(name) || `Untitled ${kind}`, ...(parent && { parent }), createdAt: now, at: now }))
  return id
}

function editContainer(id: string, change: (c: Container) => Container) {
  editLibrary((lib) => {
    const c = lib.containers[id]
    if (c) lib.containers[id] = { ...change(c), at: after(c.at) }
  })
}
export const renameContainer = (id: string, name: string) => editContainer(id, (c) => ({ ...c, name: cleanName(name) || c.name }))
/** A missing icon or color goes back to the usual one. */
export const setProjectLook = (id: string, { icon, color }: Pick<Container, 'icon' | 'color'>) =>
  editContainer(id, ({ icon: _i, color: _c, ...c }) => ({ ...c, ...(icon && { icon }), ...(color && { color }) }))
/** Files inside are kept (see placeOf), and restoring puts everything back as it was. */
export const setContainerDeleted = (id: string, deleted: boolean) => editContainer(id, ({ deleted: _d, ...c }) => (deleted ? { ...c, deleted } : c))
export const moveFolder = (id: string, parent: string | undefined) => editContainer(id, ({ parent: _p, ...c }) => (parent ? { ...c, parent } : c))

/** Put each file in a project or folder, or in neither. */
export function placeFiles(moves: { id: string; in?: string }[]) {
  if (moves.length)
    editLibrary((lib) => {
      for (const m of moves) lib.places[m.id] = { ...(m.in && { in: m.in }), at: after(lib.places[m.id]?.at) }
    })
}

/** Mark files as currently being worked on, or take the mark off. */
export const setWorkingOn = (ids: string[], on: boolean) =>
  editLibrary((lib) => {
    for (const id of ids) lib.working[id] = { on, at: after(lib.working[id]?.at) }
  })

/** An empty order goes back to the usual one. */
export const setOrder = (group: string, ids: string[]) =>
  editLibrary((lib) => {
    lib.orders[group] = { ids, at: after(lib.orders[group]?.at) }
  })

/** Move a card to a place (from 0) among the ones shown in its group. */
export function moveInOrder(group: string, shown: string[], id: string, to: number) {
  const lib = readLibrary()
  const stored = lib.orders[group]?.ids ?? []
  const now = group === WORKING ? workingIds(lib) : childrenOf(lib, group === TOP ? undefined : group).map((c) => c.id)
  // Cards added since the order was made, where they show now: new marks first, new projects and folders last.
  const known = new Set(stored)
  const added = now.filter((x) => !known.has(x))
  setOrder(group, movedOrder(group === WORKING ? [...added, ...stored] : [...stored, ...added], shown, id, to))
}

/** For a file that was just made: put it where it belongs. Never stops the file from opening. */
export function placeNewFile(id: string, container: string | undefined) {
  if (!container) return
  try {
    placeFiles([{ id, in: container }])
  } catch (e) {
    console.error('Could not put the new file in its folder', e)
  }
}
/** For a file restored from a backup, which carries the project and folder it was in. */
export function restorePlace(id: string, container: string | undefined, containers: unknown) {
  if (!container) return
  try {
    editLibrary((lib) => addMissing(lib, containers))
  } catch (e) {
    console.error('Could not bring back the project or folder', e)
  }
  placeNewFile(id, container)
}
export const placeOfFile = (id: string) => placeOf(readLibrary(), id)
/** A copy goes next to its original. */
export const placeCopy = (originalId: string, copyId: string) => placeNewFile(copyId, placeOfFile(originalId))
