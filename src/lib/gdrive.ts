/**
 * Google Drive backup using Google Identity Services and the Drive v3 REST API.
 * Uses the narrow drive.file scope: the app can only see files it created itself.
 */

import { after, editLibrary, readLibrary } from './library'

declare global {
  interface Window {
    google?: {
      accounts: {
        oauth2: {
          initTokenClient: (cfg: {
            client_id: string
            scope: string
            callback: (r: { access_token?: string; expires_in?: number; error?: string }) => void
            error_callback?: (e: { type: string; message?: string }) => void
          }) => { requestAccessToken: (o?: { prompt?: string }) => void }
          revoke: (token: string, cb?: () => void) => void
        }
      }
    }
  }
}

const SCOPE = 'https://www.googleapis.com/auth/drive.file'
export const FOLDER = 'Screenwriter Backups'
const CLIENT_KEY = 'sw:gclient'
/** The client ID Google last gave this browser access with: proof that the setup works, which a saved ID alone isn't. */
const GRANTED_KEY = 'sw:gclient:ok'
/** On Drive folders made for a project or folder: its id, so renaming either one doesn't make a second folder. */
const TAG = 'swContainer'
const FOLDER_MIME = 'application/vnd.google-apps.folder'

/** The account's Client ID, or the one only this browser has (from before it was saved to the account). */
export function getClientId(): string {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || (readLibrary().google?.clientId ?? localStorage.getItem(CLIENT_KEY) ?? '')
}
export function setClientId(id: string) {
  localStorage.setItem(CLIENT_KEY, id.trim())
  toAccount(id.trim())
}
const toAccount = (clientId: string) => editLibrary((lib) => (lib.google = { clientId, at: after(lib.google?.at) }))
/** Saves this browser's Client ID to the account if the account has none. Other people may share this browser, so only call it for someone who has used it. */
export function shareClientId() {
  const mine = localStorage.getItem(CLIENT_KEY)
  if (mine && !readLibrary().google) toAccount(mine)
}

export const wasGranted = () => !!getClientId() && localStorage.getItem(GRANTED_KEY) === getClientId()

let token: { value: string; expires: number } | null = null

function loadGis(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = 'https://accounts.google.com/gsi/client'
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => reject(new Error('Could not load Google sign-in. Check your connection.'))
    document.head.appendChild(s)
  })
}

export function isConnected() {
  return !!token && token.expires > Date.now() + 60_000
}

/** When Google's permission runs out. Google gives about an hour at a time, and only after a click. */
export const accessUntil = () => (isConnected() ? token!.expires : undefined)

/** Ask Google for an access token (shows Google's consent popup the first time). */
export async function connect(): Promise<void> {
  const clientId = getClientId()
  if (!clientId) throw new Error('Google Drive is not set up yet.')
  await loadGis()
  await new Promise<void>((resolve, reject) => {
    const client = window.google!.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (r) => {
        if (r.error || !r.access_token) return reject(new Error(r.error || 'Google did not grant access.'))
        token = { value: r.access_token, expires: Date.now() + (r.expires_in ?? 3600) * 1000 }
        localStorage.setItem(GRANTED_KEY, clientId)
        shareClientId()
        resolve()
      },
      error_callback: (e) => reject(
          new Error(
            e.type === 'popup_failed_to_open'
              ? "Your browser blocked Google's sign-in window. Allow pop-ups for this site, then try again."
              : e.type === 'popup_closed'
                ? "Google's window was closed before you gave permission, so nothing was backed up. Try again when you're ready."
                : e.message || e.type,
          ),
        ),
    })
    client.requestAccessToken({ prompt: wasGranted() ? '' : 'consent' })
  })
}

export function disconnect() {
  if (token && window.google) window.google.accounts.oauth2.revoke(token.value)
  token = null
  localStorage.removeItem(GRANTED_KEY)
  made.clear()
}

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  // Asking again opens a window, which browsers only allow after a click, so that is up to the caller (connect).
  if (!isConnected()) throw new Error("Google's permission has run out. Press Back up now to continue.")
  const res = await fetch(`https://www.googleapis.com${path}`, {
    ...init,
    signal: AbortSignal.timeout(180_000),
    headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token!.value}` },
  })
  if (res.status === 401) token = null
  if (!res.ok) {
    const body = await res.text()
    throw new Error(`Google Drive error ${res.status}: ${body.slice(0, 200)}`)
  }
  return res
}

interface Item {
  id: string
  name: string
  mimeType: string
  modifiedTime: string
  parents?: string[]
  trashed?: boolean
  appProperties?: Record<string, string>
}
const FIELDS = 'id,name,mimeType,modifiedTime,parents,trashed,appProperties'

/** What this tab made or changed. Drive's list can lag behind by a moment, which would otherwise make things twice. */
const made = new Map<string, Item>()

/** Everything of ours on Drive that isn't in its trash, by id. With the drive.file scope, the list is only what this app made. */
export type Tree = Map<string, Item>

export async function readTree(): Promise<Tree> {
  const tree: Tree = new Map()
  let page = ''
  do {
    const r = (await (
      await api(`/drive/v3/files?q=${encodeURIComponent('trashed=false')}&orderBy=createdTime&pageSize=1000&fields=nextPageToken,files(${FIELDS})${page && `&pageToken=${encodeURIComponent(page)}`}`)
    ).json()) as { files: Item[]; nextPageToken?: string }
    for (const f of r.files) tree.set(f.id, f)
    page = r.nextPageToken ?? ''
  } while (page)
  for (const id of made.keys()) if (!tree.has(id)) await lookUp(tree, id)
  return tree
}

/** A file or folder by id, or undefined when it was deleted on Drive. */
async function lookUp(tree: Tree, id: string): Promise<Item | undefined> {
  if (tree.has(id)) return tree.get(id)
  try {
    const f = (await (await api(`/drive/v3/files/${id}?fields=${FIELDS}`)).json()) as Item
    if (f.trashed) return undefined
    tree.set(id, f)
    return f
  } catch (e) {
    if (/error 404/.test(String(e))) return undefined
    throw e
  }
}

const remember = (tree: Tree, f: Item) => {
  tree.set(f.id, f)
  made.set(f.id, f)
  return f
}

const sendMeta = async (tree: Tree, method: 'POST' | 'PATCH', path: string, meta: unknown) =>
  remember(
    tree,
    (await (
      await api(`/drive/v3/files${path}${path.includes('?') ? '&' : '?'}fields=${FIELDS}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(meta) })
    ).json()) as Item,
  )

/**
 * Where to move something from, or null to leave it. Something the person moved out of
 * our folders on Drive themselves stays where they put it.
 */
const moveFrom = (tree: Tree, f: Item, to: string) => {
  const from = f.parents?.[0]
  return from && from !== to && tree.get(from)?.mimeType === FOLDER_MIME ? from : null
}
const moveQuery = (from: string, to: string) => `addParents=${to}&removeParents=${from}`

const isRoot = (f: Item) => f.mimeType === FOLDER_MIME && f.name === FOLDER && !f.appProperties?.[TAG]

/** A folder's own name and the ones it is in, from the backup folder down. */
function pathIn(tree: Tree, id: string | undefined): string {
  const f = id ? tree.get(id) : undefined
  if (!f) return ''
  const above = pathIn(tree, f.parents?.[0])
  return above ? `${above} / ${f.name}` : f.name
}

export interface FolderSpec {
  id: string
  name: string
}

/** The Drive folder for a project or folder (outermost first), made or renamed to match the app. An empty chain is the backup folder itself. */
export async function ensureFolder(tree: Tree, chain: FolderSpec[]): Promise<string> {
  const root = [...tree.values()].find(isRoot) ?? (await sendMeta(tree, 'POST', '', { name: FOLDER, mimeType: FOLDER_MIME }))
  let parent = root.id
  for (const c of chain) {
    const f = [...tree.values()].find((x) => x.mimeType === FOLDER_MIME && x.appProperties?.[TAG] === c.id)
    if (!f) parent = (await sendMeta(tree, 'POST', '', { name: c.name, mimeType: FOLDER_MIME, parents: [parent], appProperties: { [TAG]: c.id } })).id
    else {
      const from = moveFrom(tree, f, parent)
      if (from || f.name !== c.name) await sendMeta(tree, 'PATCH', `/${f.id}${from ? `?${moveQuery(from, parent)}` : ''}`, { name: c.name })
      parent = f.id
    }
  }
  return parent
}

/** Create or update a file, and move it if its folder changed. */
async function upsert(tree: Tree, folder: string, name: string, mime: string, body: string | Blob, existingId?: string): Promise<Item> {
  // Deleted on Drive, or in its trash: make a new one, so the backup is somewhere it can be found.
  const old = existingId ? await lookUp(tree, existingId) : undefined
  const from = old && moveFrom(tree, old, folder)
  const boundary = `sw${Math.random().toString(36).slice(2)}`
  const payload = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, mimeType: mime, ...(!old && { parents: [folder] }) })}\r\n`,
    `--${boundary}\r\nContent-Type: ${mime}${typeof body === 'string' ? '; charset=UTF-8' : ''}\r\n\r\n`,
    body,
    `\r\n--${boundary}--`,
  ])
  const res = await api(`/upload/drive/v3/files${old ? `/${old.id}` : ''}?uploadType=multipart&fields=${FIELDS}${from ? `&${moveQuery(from, folder)}` : ''}`, {
    method: old ? 'PATCH' : 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body: payload,
  })
  return remember(tree, (await res.json()) as Item)
}

export interface DriveIds {
  jsonId?: string
  /** The readable copy: .fountain for a script, .docx for a document. */
  fountainId?: string
  lastBackup?: number
  /** What the file held at that backup (see contentSig). */
  sig?: string
  /** The main backup folder. This and the next two are missing on backups made before 2027. */
  rootId?: string
  /** The folder the file is in, and its name with the folders above it. Missing if the person moved the file out of our folders. */
  folderId?: string
  path?: string
}

/** True if the file is on Drive, in the right folder (or one the person chose), and "unchanged" since. */
export function isUpToDate(tree: Tree, folder: string, unchanged: boolean, ids: DriveIds): boolean {
  const both = [ids.jsonId, ids.fountainId].map((id) => (id ? tree.get(id) : undefined))
  return !!ids.rootId && tree.has(ids.rootId) && unchanged && both.every((f) => f && !moveFrom(tree, f, folder))
}

export async function backup(tree: Tree, folder: string, title: string, json: string, copy: string | Blob, ids: DriveIds): Promise<DriveIds> {
  const lastBackup = Date.now() // the start, so a change made during the upload counts as newer
  const base = (title || 'Untitled').replace(/[\\/:*?"<>|]+/g, ' ').trim()
  const saved = await upsert(tree, folder, `${base}.screenwriter.json`, 'application/json', json, ids.jsonId)
  const readable = await (typeof copy === 'string'
    ? upsert(tree, folder, `${base}.fountain`, 'text/plain', copy, ids.fountainId)
    : upsert(tree, folder, `${base}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', copy, ids.fountainId))
  const rootId = [...tree.values()].find(isRoot)?.id
  const at = saved.parents?.[0]
  return { jsonId: saved.id, fountainId: readable.id, lastBackup, rootId, ...(at && tree.has(at) && { folderId: at, path: pathIn(tree, at) }) }
}

export const folderUrl = (id?: string) => (id ? `https://drive.google.com/drive/folders/${encodeURIComponent(id)}` : `https://drive.google.com/drive/search?q=${encodeURIComponent(FOLDER)}`)
export const fileUrl = (id: string) => `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`

export interface DriveFile {
  id: string
  name: string
  modifiedTime: string
  /** The folders it is in. */
  path: string
}

export async function listBackups(): Promise<DriveFile[]> {
  const tree = await readTree()
  return [...tree.values()]
    .filter((f) => f.name.endsWith('.screenwriter.json'))
    .map((f) => ({ id: f.id, name: f.name, modifiedTime: f.modifiedTime, path: pathIn(tree, f.parents?.[0]) }))
    .sort((a, b) => Date.parse(b.modifiedTime) - Date.parse(a.modifiedTime))
}

export async function download(id: string): Promise<string> {
  return (await api(`/drive/v3/files/${id}?alt=media`)).text()
}
