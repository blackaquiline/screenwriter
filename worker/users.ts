/**
 * Accounts that mk creates from the admin page.
 *
 * They live in the USERS KV namespace, one key per account ("user:<name>").
 * Passwords are never stored: only a PBKDF2-SHA256 hash with a random salt.
 * Each account has a "ver" string that is baked into its session cookies.
 * Resetting the password or deleting the account changes or removes it, which
 * signs that person out everywhere.
 */

export interface KV {
  get(key: string): Promise<string | null>
  put(key: string, value: string): Promise<void>
  delete(key: string): Promise<void>
  list(opts: { prefix: string; cursor?: string }): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }>
}

export interface UserRecord {
  name: string
  salt: string
  hash: string
  iter: number
  ver: string
  createdAt: number
  lastLogin?: number
}

const enc = new TextEncoder()
const ITERATIONS = 100_000 // the most Workers allows for PBKDF2

export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{1,31}$/

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const randomB64 = (n: number) => b64(crypto.getRandomValues(new Uint8Array(n)))

async function derive(password: string, salt: string, iter: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: iter }, key, 256)
  return b64(new Uint8Array(bits))
}

export async function getUser(kv: KV, name: string): Promise<UserRecord | null> {
  const raw = await kv.get(`user:${name}`)
  return raw ? (JSON.parse(raw) as UserRecord) : null
}

export async function listUsers(kv: KV): Promise<UserRecord[]> {
  const names: string[] = []
  let cursor: string | undefined
  do {
    const page = await kv.list({ prefix: 'user:', cursor })
    names.push(...page.keys.map((k) => k.name.slice(5)))
    cursor = page.list_complete ? undefined : page.cursor
  } while (cursor)
  const users = await Promise.all(names.map((n) => getUser(kv, n)))
  return users.filter((u): u is UserRecord => !!u).sort((a, b) => a.name.localeCompare(b.name))
}

export async function setPassword(kv: KV, name: string, password: string, existing?: UserRecord | null): Promise<UserRecord> {
  const salt = randomB64(16)
  const rec: UserRecord = {
    name,
    salt,
    iter: ITERATIONS,
    hash: await derive(password, salt, ITERATIONS),
    ver: randomB64(6).replace(/[^A-Za-z0-9]/g, 'x'),
    createdAt: existing?.createdAt ?? Date.now(),
    lastLogin: existing?.lastLogin,
  }
  await kv.put(`user:${name}`, JSON.stringify(rec))
  return rec
}

export async function checkPassword(rec: UserRecord, password: string): Promise<boolean> {
  const got = await derive(password, rec.salt, rec.iter)
  // Constant-time compare of two equal-length base64 strings.
  if (got.length !== rec.hash.length) return false
  let diff = 0
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ rec.hash.charCodeAt(i)
  return diff === 0
}

const WORDS = (
  'amber birch cedar delta ember fable garnet harbor indigo juniper kestrel lantern maple north ' +
  'olive pepper quartz raven saffron timber umber velvet willow yarrow zephyr cobalt meadow ' +
  'canyon river summit falcon orchid copper marble lagoon thistle cinder heron'
).split(' ')

/** A readable password like "willow-cobalt-raven-42". */
export function suggestPassword(): string {
  const r = crypto.getRandomValues(new Uint32Array(4))
  const w = (i: number) => WORDS[r[i] % WORDS.length]
  return `${w(0)}-${w(1)}-${w(2)}-${10 + (r[3] % 90)}`
}
