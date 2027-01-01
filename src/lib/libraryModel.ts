/**
 * How files are organized: projects, folders, which one each file is in, and which files are
 * marked as currently being worked on, which were deleted, and the order the person put them in.
 *
 * Kept apart from the files themselves, so moving a file never touches (or conflicts with) its
 * text. Every entry carries the time it was last changed, and deleted projects and folders leave
 * a marker behind, so two computers' versions can always be combined entry by entry: the newest wins.
 */
export interface Container {
  kind: 'project' | 'folder'
  name: string
  /** The project a folder is in. Folders can also stand on their own. Projects have none. */
  parent?: string
  /** Projects only: the name of a built-in icon (components/ProjectIcon.tsx) or an emoji. Missing until one is picked, like the color. */
  icon?: string
  /** Projects only, as "#rrggbb". */
  color?: string
  createdAt: number
  at: number
  deleted?: boolean
}
export interface Place {
  /** Id of the project or folder the file is in. Missing when it is in neither. */
  in?: string
  at: number
}
/** Set by the writer, unlike "Last viewed". Taking a mark off leaves { on: false }, so other computers hear about it. */
export interface WorkingMark {
  on: boolean
  at: number
}
/** The person's own order for one group of cards. With no ids, the group is in its usual order. */
export interface Order {
  ids: string[]
  at: number
}
/**
 * Set when a file is deleted. Restoring leaves a mark without deletedAt, so other computers hear
 * about it. The file itself is not touched until it leaves the recycle bin.
 */
export interface BinMark {
  /** The version of the file that was deleted: one changed after this time is not in the bin (see inBin). */
  deletedAt?: number
  /** Deleted for good: every copy of that version goes. */
  gone?: true
  at: number
}
export const BIN_DAYS = 14
/** Past this many files, the ones deleted longest ago go first. */
export const BIN_MAX = 100
const DAY = 86_400_000

/** What an order is for: the main list, "Currently working on", or the id of a project (for the folders in it). */
export const TOP = 'top'
export const WORKING = 'working'

export interface Library {
  containers: Record<string, Container>
  places: Record<string, Place>
  /** By file id. */
  working: Record<string, WorkingMark>
  orders: Record<string, Order>
  /** The recycle bin, by file id. */
  bin: Record<string, BinMark>
  /** The Google Client ID for Drive backups (not a secret), so it is entered once and not in every browser. Empty after it was removed. */
  google?: { clientId: string; at: number }
}

export const emptyLibrary = (): Library => ({ containers: {}, places: {}, working: {}, orders: {}, bin: {} })

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Reads stored or downloaded data, leaving out anything that isn't a valid entry. */
export function parseLibrary(raw: string | null | undefined): Library {
  const out = emptyLibrary()
  try {
    const data = JSON.parse(raw ?? '') as unknown
    if (!isObject(data)) return out
    for (const [id, c] of Object.entries(isObject(data.containers) ? data.containers : {}))
      if (isObject(c) && typeof c.name === 'string' && typeof c.at === 'number' && (c.kind === 'project' || c.kind === 'folder')) out.containers[id] = c as unknown as Container
    for (const [id, p] of Object.entries(isObject(data.places) ? data.places : {})) if (isObject(p) && typeof p.at === 'number') out.places[id] = p as unknown as Place
    for (const [id, w] of Object.entries(isObject(data.working) ? data.working : {})) if (isObject(w) && typeof w.at === 'number') out.working[id] = { on: w.on === true, at: w.at }
    for (const [group, o] of Object.entries(isObject(data.orders) ? data.orders : {}))
      if (isObject(o) && typeof o.at === 'number' && Array.isArray(o.ids)) out.orders[group] = { ids: o.ids.filter((id) => typeof id === 'string'), at: o.at }
    for (const [id, b] of Object.entries(isObject(data.bin) ? data.bin : {}))
      if (isObject(b) && typeof b.at === 'number') out.bin[id] = { ...(typeof b.deletedAt === 'number' && { deletedAt: b.deletedAt, ...(b.gone === true && { gone: true as const }) }), at: b.at }
    if (isObject(data.google) && typeof data.google.clientId === 'string' && typeof data.google.at === 'number') out.google = { clientId: data.google.clientId, at: data.google.at }
  } catch {
    /* nothing stored yet */
  }
  return out
}

function mergeEntries<T extends { at: number }>(a: Record<string, T>, b: Record<string, T>): Record<string, T> {
  const out = { ...a }
  for (const [id, theirs] of Object.entries(b)) {
    const mine = out[id]
    // On a tie, both computers have to pick the same one.
    if (!mine || theirs.at > mine.at || (theirs.at === mine.at && canonical(theirs) > canonical(mine))) out[id] = theirs
  }
  return out
}

/** The same text for the same content, whatever order it was written in. */
export const canonical = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (isObject(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x))

const mergeGoogle = (a: Library, b: Library): Pick<Library, 'google'> => {
  const { google } = mergeEntries(a.google ? { google: a.google } : {}, b.google ? { google: b.google } : {})
  return google ? { google } : {}
}

export const mergeLibraries = (a: Library, b: Library): Library => ({
  containers: mergeEntries(a.containers, b.containers),
  places: mergeEntries(a.places, b.places),
  working: mergeEntries(a.working, b.working),
  orders: mergeEntries(a.orders, b.orders),
  bin: mergeEntries(a.bin, b.bin),
  ...mergeGoogle(a, b),
})

type FileVersion = { id: string; updatedAt: number }

/**
 * Deleted, whether or not it can still be restored. Someone who kept writing in the file on another
 * computer or in another tab after it was deleted still needs it, so that newer version is not deleted.
 */
export function isDeleted(lib: Library, f: FileVersion): boolean {
  const deletedAt = lib.bin[f.id]?.deletedAt
  return deletedAt !== undefined && f.updatedAt <= deletedAt
}
export const isGone = (lib: Library, f: FileVersion) => isDeleted(lib, f) && !!lib.bin[f.id].gone
export const inBin = (lib: Library, f: FileVersion) => isDeleted(lib, f) && !lib.bin[f.id].gone

export const leavesBinAt = (deletedAt: number) => deletedAt + BIN_DAYS * DAY
export const daysLeft = (deletedAt: number, now = Date.now()) => Math.min(BIN_DAYS, Math.max(0, Math.ceil((leavesBinAt(deletedAt) - now) / DAY)))

/** The files in the recycle bin, last deleted first. */
export const binOf = <T extends FileVersion>(lib: Library, files: T[]): (T & { deletedAt: number })[] =>
  files
    .filter((f) => inBin(lib, f))
    .map((f) => ({ ...f, deletedAt: lib.bin[f.id].deletedAt! }))
    // On a tie, every computer has to pick the same order.
    .sort((a, b) => b.deletedAt - a.deletedAt || (a.id < b.id ? -1 : 1))

/** The files whose time in the recycle bin is over, or that no longer fit in it. */
export const binOverdue = (lib: Library, files: FileVersion[], now = Date.now()) => binOf(lib, files).filter((f, i) => i >= BIN_MAX || leavesBinAt(f.deletedAt) <= now)

export const isWorkingOn = (lib: Library, fileId: string) => !!lib.working[fileId]?.on

/** A project or folder that is still there. A folder goes away with its project. */
export function getContainer(lib: Library, id: string | undefined | null): Container | null {
  const c = id ? lib.containers[id] : undefined
  if (!c || c.deleted) return null
  return c.parent && !getContainer(lib, c.parent) ? null : c
}

/**
 * Where a file is now. Deleting a folder leaves its files in the folder's project, and deleting
 * a project leaves its files in no project.
 */
export function placeOf(lib: Library, fileId: string): string | undefined {
  const id = lib.places[fileId]?.in
  if (!id) return undefined
  if (getContainer(lib, id)) return id
  const parent = lib.containers[id]?.parent
  return parent && getContainer(lib, parent) ? parent : undefined
}

export type ContainerRow = Container & { id: string }

/** Projects first, then by name. */
const byName = (a: ContainerRow, b: ContainerRow) =>
  a.kind === b.kind ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) : a.kind === 'project' ? -1 : 1

export const hasOrder = (lib: Library, group: string) => !!lib.orders[group]?.ids.length

/** Projects and folders directly inside a project, or at the top level, in the person's own order (new ones last) or by name. */
export function childrenOf(lib: Library, parent?: string): ContainerRow[] {
  const rows = Object.entries(lib.containers)
    .filter(([id, c]) => (c.parent ?? undefined) === parent && getContainer(lib, id))
    .map(([id, c]) => ({ ...c, id }))
    .sort(byName)
  const group = parent ?? TOP
  if (!hasOrder(lib, group)) return rows
  const place = new Map(lib.orders[group].ids.map((id, i) => [id, i]))
  const placeOfRow = (c: ContainerRow) => place.get(c.id) ?? Infinity
  return rows.sort((a, b) => (placeOfRow(a) === placeOfRow(b) ? a.createdAt - b.createdAt : placeOfRow(a) - placeOfRow(b)))
}

/** Every file marked as being worked on, in the person's own order. Newly marked ones come first, newest mark first. */
export function workingIds(lib: Library): string[] {
  const place = new Map((lib.orders[WORKING]?.ids ?? []).map((id, i) => [id, i]))
  const placeOfId = (id: string) => place.get(id) ?? -1
  return Object.keys(lib.working)
    .filter((id) => lib.working[id].on)
    .sort((a, b) => (placeOfId(a) === placeOfId(b) ? lib.working[b].at - lib.working[a].at : placeOfId(a) - placeOfId(b)))
}

/**
 * The order to store after moving one card to a place (from 0) among the cards shown. "stored" may
 * also name cards that aren't shown now, such as an archived file or a deleted folder: they stay
 * next to the same cards, so they come back where they were.
 */
export function movedOrder(stored: string[], shown: string[], id: string, to: number): string[] {
  const rest = shown.filter((x) => x !== id)
  const all = stored.filter((x) => x !== id)
  const next = rest[to]
  all.splice(next === undefined ? all.indexOf(rest[rest.length - 1]) + 1 : all.indexOf(next), 0, id)
  return all
}

/** A project or folder and the project it is in, outermost first. Empty for the top level. */
export function chainOf(lib: Library, id: string | undefined): ContainerRow[] {
  const c = getContainer(lib, id)
  return c ? [...chainOf(lib, c.parent), { ...c, id: id! }] : []
}

/** Adds projects and folders this library has never had. Ones it has, or that were deleted here, stay as they are. */
export function addMissing(lib: Library, containers: unknown) {
  for (const [id, c] of Object.entries(parseLibrary(JSON.stringify({ containers })).containers)) lib.containers[id] ??= c
}

/** "Project / Folder", or an empty string for the top level. */
export function pathOf(lib: Library, id: string | undefined): string {
  const c = getContainer(lib, id)
  if (!c) return ''
  return c.parent ? `${pathOf(lib, c.parent)} / ${c.name}` : c.name
}
