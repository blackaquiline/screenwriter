/**
 * Accounts that mk creates from the admin page.
 *
 * They live in the USERS KV namespace, one key per account ("user:<name>").
 * Passwords are never stored: only a PBKDF2-SHA256 hash with a random salt.
 * Each account has a "ver" string that is baked into its session cookies.
 * Resetting the password or deleting the account changes or removes it, which
 * signs that person out everywhere.
 *
 * People can also change their own username and password at /account. A
 * renamed account keeps its old names in "formerNames", and each old name is
 * held by a "former:<name>" key so nobody else can take it (the app uses the
 * old names to move scripts saved in the browser over to the new name).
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
  /** Names this account had before, newest last. */
  formerNames?: string[]
  /** The address this person proved is theirs with an emailed code. Sign-in codes go here. */
  email?: string
}

const enc = new TextEncoder()
const ITERATIONS = 100_000 // the most Workers allows for PBKDF2

export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{1,31}$/

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const randomB64 = (n: number) => b64(crypto.getRandomValues(new Uint8Array(n)))

/** Goes into session cookies; giving an account a new one signs it out everywhere. */
const newVer = () => randomB64(6).replace(/[^A-Za-z0-9]/g, 'x')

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
    ver: newVer(),
    createdAt: existing?.createdAt ?? Date.now(),
    lastLogin: existing?.lastLogin,
    formerNames: existing?.formerNames,
    email: existing?.email,
  }
  await kv.put(`user:${name}`, JSON.stringify(rec))
  return rec
}

/** Save a verified email, or remove it (which also signs the person out everywhere). */
export async function setEmail(kv: KV, rec: UserRecord, email: string | undefined): Promise<UserRecord> {
  const next: UserRecord = { ...rec, email, ver: email ? rec.ver : newVer() }
  await kv.put(`user:${rec.name}`, JSON.stringify(next))
  return next
}

/** Why a name can't be used for an account, or null if it's free. */
export async function nameUnavailable(kv: KV, name: string, adminName: string): Promise<string | null> {
  if (!USERNAME_RE.test(name)) return 'Usernames are 2 to 32 characters: lowercase letters, numbers, dot, dash or underscore.'
  if (name === adminName.toLowerCase()) return 'That username is taken. Pick another one.'
  if (await kv.get(`user:${name}`)) return 'That username is taken. Pick another one.'
  if (await kv.get(`former:${name}`)) return 'That username was used by another account before. Pick another one.'
  return null
}

const MAX_FORMER = 5

/**
 * Give an account a new name. The caller checks the new name is free first.
 * Writes the new record before removing the old one, so a failure part way
 * never loses the account.
 */
export async function renameUser(kv: KV, rec: UserRecord, newName: string): Promise<UserRecord> {
  const oldName = rec.name
  const former = [...(rec.formerNames ?? []).filter((n) => n !== newName), oldName]
  // Keep the last few names; free up the oldest ones.
  const dropped = former.length > MAX_FORMER ? former.splice(0, former.length - MAX_FORMER) : []
  const next: UserRecord = { ...rec, name: newName, formerNames: former }
  await kv.put(`user:${newName}`, JSON.stringify(next))
  await kv.put(`former:${oldName}`, newName)
  await Promise.all([
    kv.delete(`user:${oldName}`),
    kv.delete(`former:${newName}`), // renaming back to an old name
    ...dropped.map((n) => kv.delete(`former:${n}`)),
    // Old names of this account now point at the new name.
    ...former.filter((n) => n !== oldName).map((n) => kv.put(`former:${n}`, newName)),
  ])
  return next
}

/** Remove an account and free up its old names. */
export async function deleteUser(kv: KV, rec: UserRecord) {
  await Promise.all([kv.delete(`user:${rec.name}`), ...(rec.formerNames ?? []).map((n) => kv.delete(`former:${n}`))])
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
