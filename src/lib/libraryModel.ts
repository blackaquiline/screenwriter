/**
 * How files are organized: projects, folders, which one each file is in, and which files are
 * marked as currently being worked on.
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
export interface Library {
  containers: Record<string, Container>
  places: Record<string, Place>
  /** By file id. */
  working: Record<string, WorkingMark>
}

export const emptyLibrary = (): Library => ({ containers: {}, places: {}, working: {} })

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

export const mergeLibraries = (a: Library, b: Library): Library => ({
  containers: mergeEntries(a.containers, b.containers),
  places: mergeEntries(a.places, b.places),
  working: mergeEntries(a.working, b.working),
})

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

/** Projects and folders directly inside a project, or at the top level, by name. */
export function childrenOf(lib: Library, parent?: string): ContainerRow[] {
  return Object.entries(lib.containers)
    .filter(([id, c]) => (c.parent ?? undefined) === parent && getContainer(lib, id))
    .map(([id, c]) => ({ ...c, id }))
    .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) : a.kind === 'project' ? -1 : 1))
}

/** "Project / Folder", or an empty string for the top level. */
export function pathOf(lib: Library, id: string | undefined): string {
  const c = getContainer(lib, id)
  if (!c) return ''
  return c.parent ? `${pathOf(lib, c.parent)} / ${c.name}` : c.name
}
