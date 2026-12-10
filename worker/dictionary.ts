/**
 * The spell checker's "Add to dictionary" words for signed-in people, so they follow
 * them to other computers. Stored in the CLOUD D1 database, one row per person.
 *
 * Each word carries when it was last added or removed; saving merges with what's
 * stored (latest change wins), so two computers never undo each other.
 */
import type { D1 } from './cloud'

type Entries = Record<string, [number, 0 | 1]>

const MAX_WORDS = 10000
const MAX_BYTES = 400_000
const WORD_RE = /^[\p{L}\p{M}][\p{L}\p{M}'’.-]{0,59}$/u

let ready: Promise<unknown> | null = null
function ensureSchema(db: D1) {
  ready ??= db
    .prepare('CREATE TABLE IF NOT EXISTS dictionaries (user TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL)')
    .run()
    .catch((e) => {
      ready = null
      throw e
    })
  return ready
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

function clean(input: unknown): Entries {
  const out: Entries = {}
  if (!input || typeof input !== 'object') return out
  for (const [w, e] of Object.entries(input as Record<string, unknown>)) {
    if (!WORD_RE.test(w) || !Array.isArray(e) || typeof e[0] !== 'number' || !Number.isFinite(e[0])) continue
    out[w.toLowerCase()] = [Math.min(e[0], Date.now() + 60_000), e[1] ? 1 : 0]
  }
  return out
}

async function load(db: D1, user: string): Promise<Entries> {
  const row = await db.prepare('SELECT data FROM dictionaries WHERE user = ?').bind(user).first<{ data: string }>()
  try {
    return row ? (JSON.parse(row.data) as Entries) : {}
  } catch {
    return {}
  }
}

/** GET returns { entries }, PUT { entries } merges and returns the result. */
export async function handleDictionary(request: Request, db: D1 | undefined, user: string): Promise<Response> {
  if (!db) return json({ error: 'Not set up on this site yet.' }, 503)
  await ensureSchema(db)
  if (request.method === 'GET') return json({ entries: await load(db, user) })
  if (request.method !== 'PUT') return json({ error: 'Not allowed' }, 405)
  const origin = request.headers.get('origin')
  if (origin && origin !== new URL(request.url).origin) return json({ error: 'Forbidden' }, 403)
  const text = await request.text()
  if (text.length > MAX_BYTES * 2) return json({ error: 'too_big' }, 413)
  let body: { entries?: unknown }
  try {
    body = JSON.parse(text)
  } catch {
    return json({ error: 'Bad request' }, 400)
  }
  const merged = await load(db, user)
  for (const [w, e] of Object.entries(clean(body.entries))) if (!merged[w] || e[0] > merged[w][0]) merged[w] = e
  // Keep the newest words if someone goes over the limit; removals older than a year can go.
  const yearAgo = Date.now() - 365 * 86400_000
  const kept = Object.entries(merged)
    .filter(([, e]) => !e[1] || e[0] > yearAgo)
    .sort((a, b) => b[1][0] - a[1][0])
    .slice(0, MAX_WORDS)
  const data = JSON.stringify(Object.fromEntries(kept))
  if (data.length > MAX_BYTES) return json({ error: 'too_big' }, 413)
  await db
    .prepare('INSERT INTO dictionaries (user, data, updated_at) VALUES (?, ?, ?) ON CONFLICT (user) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
    .bind(user, data, Date.now())
    .run()
  return json({ entries: JSON.parse(data) })
}

export async function deleteUserDictionary(db: D1, user: string) {
  await ensureSchema(db)
  await db.prepare('DELETE FROM dictionaries WHERE user = ?').bind(user).run()
}

/** Move someone's dictionary to their new username. */
export async function renameUserDictionary(db: D1, from: string, to: string) {
  await ensureSchema(db)
  await db.prepare('UPDATE dictionaries SET user = ? WHERE user = ?').bind(to, from).run()
}
