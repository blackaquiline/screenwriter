/**
 * Cloud save: signed-in people can keep their scripts on the site, so they
 * follow them to other computers. Stored in the CLOUD D1 database.
 *
 * Limits keep this well inside Cloudflare's free tier:
 *   - each script is gzipped before it is stored
 *   - at most MAX_SCRIPTS scripts and MAX_USER_BYTES (compressed) per person. Files in the
 *     recycle bin don't count as scripts (there can be BIN_MAX more), but their size does count
 *   - a script can be saved at most once every MIN_SAVE_GAP_MS
 *   - at most DAILY_SAVES saves per person per day
 * The app itself only sends changes about once a minute (see src/lib/cloud.ts).
 */

import { BIN_MAX, isDeleted, parseLibrary } from '../src/lib/libraryModel'

export interface D1Stmt {
  bind(...values: unknown[]): D1Stmt
  first<T = Record<string, unknown>>(): Promise<T | null>
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>
  run(): Promise<unknown>
}
export interface D1 {
  prepare(sql: string): D1Stmt
  batch(stmts: D1Stmt[]): Promise<unknown[]>
}

export const LIMITS = {
  maxScripts: 25,
  adminMaxScripts: 100,
  maxScriptBytes: 4_000_000, // uncompressed JSON per script
  maxStoredBytes: 1_800_000, // compressed, under D1's 2 MB per value
  maxUserBytes: 25_000_000, // compressed, all of one person's scripts
  adminMaxUserBytes: 100_000_000,
  minSaveGapMs: 10_000,
  dailySaves: 1500,
  maxLibraryBytes: 500_000, // projects and folders, uncompressed
}

let ready: Promise<unknown> | null = null
function ensureSchema(db: D1) {
  ready ??= db
    .batch([
      db.prepare(
        `CREATE TABLE IF NOT EXISTS scripts (
          user TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, updated_at INTEGER NOT NULL,
          saved_at INTEGER NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (user, id))`,
      ),
      db.prepare(`CREATE TABLE IF NOT EXISTS usage (user TEXT NOT NULL, day TEXT NOT NULL, saves INTEGER NOT NULL, PRIMARY KEY (user, day))`),
      // Projects and folders: one row per person, combined with other computers' changes by the app (src/lib/libraryModel.ts).
      db.prepare(`CREATE TABLE IF NOT EXISTS library (user TEXT NOT NULL PRIMARY KEY, rev INTEGER NOT NULL, data TEXT NOT NULL)`),
    ])
    .catch((e) => {
      ready = null
      throw e
    })
  return ready
}

async function gzip(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}
async function gunzip(data: ArrayBuffer | Uint8Array | number[]): Promise<string> {
  // D1 may hand BLOBs back as an ArrayBuffer, a typed array or a plain array of numbers.
  const bytes = Array.isArray(data) ? new Uint8Array(data) : data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data)
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).text()
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } })

const ID_RE = /^[a-z0-9]{6,40}$/i
const today = () => new Date().toISOString().slice(0, 10)
const DAILY_LIMIT_MESSAGE = "You've reached today's cloud save limit. Your work is still saved in this browser, and cloud saving resumes tomorrow."
const countSave = (db: D1, user: string) =>
  db.prepare('INSERT INTO usage (user, day, saves) VALUES (?, ?, 1) ON CONFLICT (user, day) DO UPDATE SET saves = saves + 1').bind(user, today())

export interface UsageRow {
  user: string
  scripts: number
  bytes: number
}

/** Per-person totals for the admin page. */
export async function usageByUser(db: D1): Promise<Map<string, UsageRow>> {
  await ensureSchema(db)
  const { results } = await db.prepare('SELECT user, COUNT(*) AS scripts, COALESCE(SUM(size),0) AS bytes FROM scripts GROUP BY user').all<UsageRow>()
  return new Map(results.map((r) => [r.user, r]))
}

export async function deleteUserScripts(db: D1, user: string) {
  await ensureSchema(db)
  await db.batch(['scripts', 'usage', 'library'].map((table) => db.prepare(`DELETE FROM ${table} WHERE user = ?`).bind(user)))
}

/** Move someone's cloud scripts and save counts to their new username. */
export async function renameUserScripts(db: D1, from: string, to: string) {
  await ensureSchema(db)
  await db.batch(['scripts', 'usage', 'library'].map((table) => db.prepare(`UPDATE ${table} SET user = ? WHERE user = ?`).bind(to, from)))
}

/** The files that aren't in the recycle bin. */
async function withoutBin<T extends { id: string; updatedAt: number }>(db: D1, user: string, files: T[]): Promise<T[]> {
  const row = await db.prepare('SELECT data FROM library WHERE user = ?').bind(user).first<{ data: string }>()
  const lib = parseLibrary(row?.data)
  return files.filter((f) => !isDeleted(lib, f))
}

/** Projects and folders. Each save names the version it was based on, and is refused with the current one if that has changed. */
async function handleLibrary(request: Request, db: D1, user: string): Promise<Response> {
  const current = async () => (await db.prepare('SELECT rev, data FROM library WHERE user = ?').bind(user).first<{ rev: number; data: string }>()) ?? { rev: 0, data: null }
  if (request.method === 'GET') return json(await current())
  if (request.method !== 'PUT') return json({ error: 'Not allowed' }, 405)

  const text = await request.text()
  if (text.length > LIMITS.maxLibraryBytes) return json({ error: 'too_big' }, 413)
  try {
    const data = JSON.parse(text)
    if (typeof data?.containers !== 'object' || typeof data?.places !== 'object') throw new Error()
  } catch {
    return json({ error: 'Not a library' }, 400)
  }
  const usage = await db.prepare('SELECT saves FROM usage WHERE user = ? AND day = ?').bind(user, today()).first<{ saves: number }>()
  if ((usage?.saves ?? 0) >= LIMITS.dailySaves) return json({ error: 'daily_limit', message: DAILY_LIMIT_MESSAGE }, 429)

  const base = Number(new URL(request.url).searchParams.get('base') ?? 0)
  const saved = await (base
    ? db.prepare('UPDATE library SET rev = rev + 1, data = ? WHERE user = ? AND rev = ? RETURNING rev').bind(text, user, base)
    : db.prepare('INSERT INTO library (data, user, rev) VALUES (?, ?, 1) ON CONFLICT (user) DO NOTHING RETURNING rev').bind(text, user)
  ).first<{ rev: number }>()
  if (!saved) return json({ error: 'conflict', ...(await current()) }, 409)
  await countSave(db, user).run()
  return json({ ok: true, rev: saved.rev })
}

/** Handles /api/cloud/... for a signed-in person. */
export async function handleCloud(request: Request, db: D1 | undefined, user: string, admin: boolean): Promise<Response> {
  if (!db) return json({ error: 'Cloud save is not set up on this site yet.' }, 503)
  await ensureSchema(db)
  const url = new URL(request.url)
  const id = url.pathname.replace(/^\/api\/cloud\/?/, '').replace(/^scripts\/?/, '')
  const maxScripts = admin ? LIMITS.adminMaxScripts : LIMITS.maxScripts
  const maxUserBytes = admin ? LIMITS.adminMaxUserBytes : LIMITS.maxUserBytes

  if (request.method !== 'GET') {
    const origin = request.headers.get('origin')
    if (origin && origin !== url.origin) return json({ error: 'Forbidden' }, 403)
  }

  if (id === 'library') return handleLibrary(request, db, user)

  // List
  if (!id) {
    if (request.method !== 'GET') return json({ error: 'Not allowed' }, 405)
    const { results } = await db
      .prepare('SELECT id, title, updated_at AS updatedAt, size FROM scripts WHERE user = ? ORDER BY updated_at DESC')
      .bind(user)
      .all<{ id: string; title: string; updatedAt: number; size: number }>()
    const usage = await db.prepare('SELECT saves FROM usage WHERE user = ? AND day = ?').bind(user, today()).first<{ saves: number }>()
    const library = await db.prepare('SELECT rev FROM library WHERE user = ?').bind(user).first<{ rev: number }>()
    const live = (await withoutBin(db, user, results)).length
    return json({
      scripts: results,
      library: library?.rev ?? 0,
      usage: { scripts: live, binned: results.length - live, bytes: results.reduce((n, r) => n + r.size, 0), savesToday: usage?.saves ?? 0 },
      limits: { maxScripts, maxUserBytes, maxScriptBytes: LIMITS.maxScriptBytes, dailySaves: LIMITS.dailySaves },
    })
  }

  if (!ID_RE.test(id)) return json({ error: 'Bad script id' }, 400)

  if (request.method === 'GET') {
    const row = await db.prepare('SELECT data FROM scripts WHERE user = ? AND id = ?').bind(user, id).first<{ data: ArrayBuffer }>()
    if (!row) return json({ error: 'Not found' }, 404)
    return new Response(await gunzip(row.data), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
  }

  if (request.method === 'DELETE') {
    // "before" is when the file was deleted: a version saved after that, from another computer, stays.
    const before = Number(url.searchParams.get('before') ?? Number.MAX_SAFE_INTEGER)
    if (!Number.isSafeInteger(before)) return json({ error: 'Bad time' }, 400)
    await db.prepare('DELETE FROM scripts WHERE user = ? AND id = ? AND updated_at <= ?').bind(user, id, before).run()
    return json({ ok: true })
  }

  if (request.method !== 'PUT') return json({ error: 'Not allowed' }, 405)

  // Save
  const len = Number(request.headers.get('content-length') ?? 0)
  if (len > LIMITS.maxScriptBytes) return json({ error: 'too_big', message: 'This script is too large to save to the cloud.' }, 413)
  const text = await request.text()
  if (text.length > LIMITS.maxScriptBytes) return json({ error: 'too_big', message: 'This script is too large to save to the cloud.' }, 413)
  let script: { id?: string; updatedAt?: number; titlePage?: { title?: string } }
  try {
    script = JSON.parse(text)
  } catch {
    return json({ error: 'Not a script' }, 400)
  }
  if (script.id !== id || typeof script.updatedAt !== 'number') return json({ error: 'Not a script' }, 400)

  const now = Date.now()
  const base = Number(url.searchParams.get('base') ?? 0) // the cloud version this device last saw; 0 = none
  const force = url.searchParams.get('force') === '1'
  const existing = await db.prepare('SELECT updated_at AS updatedAt, saved_at AS savedAt, size FROM scripts WHERE user = ? AND id = ?').bind(user, id).first<{ updatedAt: number; savedAt: number; size: number }>()

  if (existing && !force && existing.updatedAt !== base) {
    // Changed somewhere else since this device last synced.
    return json({ error: 'conflict', cloudUpdatedAt: existing.updatedAt }, 409)
  }
  if (existing && now - existing.savedAt < LIMITS.minSaveGapMs) {
    const wait = Math.ceil((LIMITS.minSaveGapMs - (now - existing.savedAt)) / 1000)
    return json({ error: 'too_soon', retryAfter: wait }, 429, { 'retry-after': String(wait) })
  }
  const usage = await db.prepare('SELECT saves FROM usage WHERE user = ? AND day = ?').bind(user, today()).first<{ saves: number }>()
  if ((usage?.saves ?? 0) >= LIMITS.dailySaves) {
    return json({ error: 'daily_limit', message: DAILY_LIMIT_MESSAGE }, 429)
  }

  const data = await gzip(text)
  if (data.byteLength > LIMITS.maxStoredBytes) return json({ error: 'too_big', message: 'This script is too large to save to the cloud.' }, 413)
  const { results: files } = await db.prepare('SELECT id, updated_at AS updatedAt, size FROM scripts WHERE user = ?').bind(user).all<{ id: string; updatedAt: number; size: number }>()
  if (!existing) {
    const saving = { id, updatedAt: script.updatedAt }
    const live = await withoutBin(db, user, [...files, saving])
    if (files.length >= maxScripts + BIN_MAX || (live.includes(saving) && live.length > maxScripts)) {
      return json({ error: 'full', message: `Cloud storage holds up to ${maxScripts} scripts. Delete one you no longer need to save new ones.` }, 507)
    }
  }
  if (files.reduce((n, f) => n + f.size, 0) - (existing?.size ?? 0) + data.byteLength > maxUserBytes) {
    return json({ error: 'full', message: 'Your cloud storage is full. To make room, delete a file you no longer need and empty the recycle bin.' }, 507)
  }

  const title = String(script.titlePage?.title || 'Untitled').slice(0, 200)
  await db.batch([
    db
      .prepare(
        `INSERT INTO scripts (user, id, title, updated_at, saved_at, size, data) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user, id) DO UPDATE SET title = excluded.title, updated_at = excluded.updated_at, saved_at = excluded.saved_at, size = excluded.size, data = excluded.data`,
      )
      .bind(user, id, title, script.updatedAt, now, data.byteLength, data),
    countSave(db, user),
  ])
  return json({ ok: true, updatedAt: script.updatedAt, size: data.byteLength })
}
