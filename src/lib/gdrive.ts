/**
 * Google Drive backup using Google Identity Services and the Drive v3 REST API.
 * Uses the narrow drive.file scope: the app can only see files it created itself.
 */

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
const FOLDER = 'Screenwriter Backups'
const CLIENT_KEY = 'sw:gclient'

export function getClientId(): string {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || localStorage.getItem(CLIENT_KEY) || ''
}
export function setClientId(id: string) {
  localStorage.setItem(CLIENT_KEY, id.trim())
}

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
        resolve()
      },
      error_callback: (e) => reject(new Error(e.message || e.type)),
    })
    client.requestAccessToken({ prompt: token ? '' : 'consent' })
  })
}

export function disconnect() {
  if (token && window.google) window.google.accounts.oauth2.revoke(token.value)
  token = null
}

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  if (!isConnected()) await connect()
  const res = await fetch(`https://www.googleapis.com${path}`, {
    ...init,
    headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token!.value}` },
  })
  if (!res.ok) {
    const body = await res.text()
    throw new Error(`Google Drive error ${res.status}: ${body.slice(0, 200)}`)
  }
  return res
}

async function folderId(): Promise<string> {
  const q = encodeURIComponent(`name='${FOLDER}' and mimeType='application/vnd.google-apps.folder' and trashed=false`)
  const found = (await (await api(`/drive/v3/files?q=${q}&fields=files(id)`)).json()) as { files: { id: string }[] }
  if (found.files[0]) return found.files[0].id
  const made = await api('/drive/v3/files?fields=id', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: FOLDER, mimeType: 'application/vnd.google-apps.folder' }),
  })
  return ((await made.json()) as { id: string }).id
}

/** Create or update a file in the backup folder; returns its id. */
async function upsert(name: string, mime: string, body: string | Blob, existingId?: string): Promise<string> {
  const boundary = `sw${Math.random().toString(36).slice(2)}`
  const meta: Record<string, unknown> = { name, mimeType: mime }
  if (!existingId) meta.parents = [await folderId()]
  const payload = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`,
    `--${boundary}\r\nContent-Type: ${mime}${typeof body === 'string' ? '; charset=UTF-8' : ''}\r\n\r\n`,
    body,
    `\r\n--${boundary}--`,
  ])
  const send = (id?: string) =>
    api(`/upload/drive/v3/files${id ? `/${id}` : ''}?uploadType=multipart&fields=id`, {
      method: id ? 'PATCH' : 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: payload,
    })
  try {
    return ((await (await send(existingId)).json()) as { id: string }).id
  } catch (e) {
    // The file may have been deleted in Drive: make a new one.
    if (existingId && /404/.test(String(e))) return upsert(name, mime, body)
    throw e
  }
}

export interface DriveIds {
  jsonId?: string
  /** The readable copy: .fountain for a script, .docx for a document. */
  fountainId?: string
  lastBackup?: number
}

export async function backup(title: string, json: string, copy: string | Blob, ids: DriveIds): Promise<DriveIds> {
  const base = (title || 'Untitled').replace(/[\\/:*?"<>|]+/g, ' ').trim()
  const jsonId = await upsert(`${base}.screenwriter.json`, 'application/json', json, ids.jsonId)
  const fountainId = await (typeof copy === 'string'
    ? upsert(`${base}.fountain`, 'text/plain', copy, ids.fountainId)
    : upsert(`${base}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', copy, ids.fountainId))
  return { jsonId, fountainId, lastBackup: Date.now() }
}

export interface DriveFile {
  id: string
  name: string
  modifiedTime: string
}

export async function listBackups(): Promise<DriveFile[]> {
  const q = encodeURIComponent(`'${await folderId()}' in parents and trashed=false and name contains '.screenwriter.json'`)
  const r = (await (await api(`/drive/v3/files?q=${q}&orderBy=modifiedTime desc&fields=files(id,name,modifiedTime)`)).json()) as { files: DriveFile[] }
  return r.files
}

export async function download(id: string): Promise<string> {
  return (await api(`/drive/v3/files/${id}?alt=media`)).text()
}
