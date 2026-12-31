/**
 * Sign-in security: the key that signs login cookies, limits on password
 * guesses, and the codes from an authenticator app that finish a sign-in.
 * Everything here is stored in the CLOUD D1 database, which (unlike KV) counts
 * reliably when many requests arrive at once.
 *
 * Codes need no outside service and no settings: they are on wherever CLOUD is
 * bound. Someone with no authenticator yet sets one up at their next sign-in.
 */
import type { D1 } from './cloud'

export interface SecurityEnv {
  AUTH_USER?: string
  AUTH_PASSWORD?: string
  CLOUD?: D1
}

const enc = new TextEncoder()

let ready: Promise<unknown> | null = null
function ensureSchema(db: D1) {
  ready ??= db
    .batch([
      db.prepare('CREATE TABLE IF NOT EXISTS auth_settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)'),
      db.prepare('CREATE TABLE IF NOT EXISTS auth_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL)'),
      // Half-finished sign-ins and authenticator setups.
      db.prepare(
        `CREATE TABLE IF NOT EXISTS auth_steps (
          id TEXT PRIMARY KEY, user TEXT NOT NULL, ver TEXT NOT NULL, purpose TEXT NOT NULL, secret TEXT,
          attempts INTEGER NOT NULL DEFAULT 0, expires_at INTEGER NOT NULL)`,
      ),
      // One authenticator per person. last_step stops a code from working twice.
      db.prepare('CREATE TABLE IF NOT EXISTS auth_totp (user TEXT PRIMARY KEY, secret TEXT NOT NULL, bound TEXT NOT NULL, last_step INTEGER NOT NULL)'),
      db.prepare('CREATE TABLE IF NOT EXISTS auth_backup (user TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (user, hash))'),
      db.prepare('CREATE TABLE IF NOT EXISTS auth_devices (user TEXT NOT NULL, id TEXT NOT NULL, ver TEXT NOT NULL, expires_at INTEGER NOT NULL, PRIMARY KEY (user, id))'),
    ])
    .catch((e) => {
      ready = null
      throw e
    })
  return ready
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const randomToken = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)))

/** Compare two strings without leaking where they differ. */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))])
  const x = new Uint8Array(ha)
  const y = new Uint8Array(hb)
  let diff = 0
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i]
  return diff === 0
}

/* ---------- Signing key ---------- */

let cachedKey: Promise<string> | null = null

/**
 * The secret that signs login cookies: random, made on first use and kept in D1.
 * It has nothing to do with anyone's password, so a cookie can't be used to test
 * password guesses. Sites with no database (previews) fall back to the admin password.
 */
function signingKey(env: SecurityEnv): Promise<string> {
  const db = env.CLOUD
  if (!db) return Promise.resolve(`${env.AUTH_USER}\u0000${env.AUTH_PASSWORD}`)
  cachedKey ??= (async () => {
    await ensureSchema(db)
    await db.prepare("INSERT OR IGNORE INTO auth_settings (name, value) VALUES ('signing_key', ?)").bind(randomToken()).run()
    const row = await db.prepare("SELECT value FROM auth_settings WHERE name = 'signing_key'").first<{ value: string }>()
    if (!row) throw new Error('No signing key')
    return row.value
  })().catch((e) => {
    cachedKey = null
    throw e
  })
  return cachedKey
}

/** Sign some text. "use" keeps signatures made for one thing from working for another. */
export async function sign(env: SecurityEnv, use: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(await signingKey(env)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`${use}\u0000${data}`))))
}

/* ---------- Limits ---------- */

const MINUTE = 60_000

/** Counts one use of a limit. Returns 0 if allowed, or how many ms until it is allowed again. */
async function hit(env: SecurityEnv, what: string, max: number, windowMs: number): Promise<number> {
  const db = env.CLOUD
  if (!db) return 0
  await ensureSchema(db)
  const now = Date.now()
  const row = await db
    .prepare(
      `INSERT INTO auth_limits (key, count, reset_at) VALUES (?1, 1, ?2)
       ON CONFLICT (key) DO UPDATE SET
         count = CASE WHEN reset_at <= ?3 THEN 1 ELSE count + 1 END,
         reset_at = CASE WHEN reset_at <= ?3 THEN ?2 ELSE reset_at END
       RETURNING count, reset_at AS resetAt`,
    )
    .bind(await sign(env, 'limit', what), now + windowMs, now)
    .first<{ count: number; resetAt: number }>()
  return row && row.count > max ? Math.max(1, row.resetAt - now) : 0
}

async function giveBack(env: SecurityEnv, what: string) {
  if (!env.CLOUD) return
  await env.CLOUD.prepare('UPDATE auth_limits SET count = MAX(count - 1, 0) WHERE key = ?').bind(await sign(env, 'limit', what)).run()
}

/** The visitor's address. For IPv6, the whole /64 network, since one person has all of it. */
function addressOf(request: Request): string {
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown'
  if (!ip.includes(':')) return ip
  const [head, tail] = ip.split('::')
  const h = head ? head.split(':') : []
  const t = tail ? tail.split(':') : []
  const full = ip.includes('::') ? [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h
  return full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':')
}

/**
 * Count a password try before checking it, so many tries at once can't slip through.
 * 10 wrong passwords per 15 minutes from one address, and 50 an hour for one account
 * from anywhere (higher, so a stranger can't easily lock someone out).
 */
export async function passwordTry(env: SecurityEnv, request: Request, user: string): Promise<{ waitMs: number; ok: () => Promise<void> }> {
  const from = `ip:${addressOf(request)}`
  const account = `user:${user}`
  const waitIp = await hit(env, from, 10, 15 * MINUTE)
  // A blocked address doesn't also use up the account's tries.
  const waitMs = waitIp || (await hit(env, account, 50, 60 * MINUTE))
  return { waitMs, ok: async () => void (await Promise.all([giveBack(env, from), giveBack(env, account)])) }
}

export const waitText = (ms: number) => {
  const m = Math.ceil(ms / MINUTE)
  return `Too many tries. Wait ${m} minute${m === 1 ? '' : 's'}, then try again.`
}

/* ---------- Authenticator codes ---------- */

export const codesOn = (env: SecurityEnv) => !!env.CLOUD

/**
 * Whose authenticator it is. "key" is the username, or ADMIN_KEY for the admin.
 * "bound" is '' for accounts. For the admin it is the session marker, which changes
 * with AUTH_PASSWORD: changing that password in Cloudflare is how an admin who lost
 * both phone and backup codes gets to set up a new authenticator.
 */
export interface Owner {
  key: string
  bound: string
}
export const ADMIN_KEY = ':admin' // ":" can't be in a username

const STEP_MS = 30_000
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function newSecret(): string {
  // 32 letters of 5 bits each: 160 bits, the size the standard (RFC 4226) recommends.
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => BASE32[b & 31]).join('')
}

function fromBase32(text: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(Math.floor((text.length * 5) / 8))
  let bits = 0
  let value = 0
  let n = 0
  for (const c of text) {
    value = ((value << 5) | BASE32.indexOf(c)) & 0xfff
    bits += 5
    if (bits >= 8) {
      bits -= 8
      out[n++] = (value >> bits) & 255
    }
  }
  return out
}

/** The 6-digit code for one 30-second step (RFC 6238 with SHA-1, which every authenticator app supports). */
export async function codeAt(secret: string, step: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', fromBase32(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const msg = new DataView(new ArrayBuffer(8))
  msg.setBigUint64(0, BigInt(step))
  const mac = new DataView(await crypto.subtle.sign('HMAC', key, msg.buffer))
  return String((mac.getUint32(mac.getUint8(19) & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

/** The step a typed code belongs to, allowing for a clock up to 30 seconds off. 0 if it is wrong. */
async function stepOf(secret: string, typed: string): Promise<number> {
  const now = Math.floor(Date.now() / STEP_MS)
  let found = 0
  for (const step of [now - 1, now, now + 1]) if (await safeEqual(typed, await codeAt(secret, step))) found = step
  return found
}

export async function hasAuthenticator(env: SecurityEnv, o: Owner): Promise<boolean> {
  await ensureSchema(env.CLOUD!)
  return !!(await env.CLOUD!.prepare('SELECT 1 AS x FROM auth_totp WHERE user = ? AND bound = ?').bind(o.key, o.bound).first())
}

/** Everyone who has set one up, for the admin page. */
export async function authenticatorUsers(db: D1): Promise<Set<string>> {
  await ensureSchema(db)
  const { results } = await db.prepare('SELECT user FROM auth_totp').all<{ user: string }>()
  return new Set(results.map((r) => r.user))
}

const BACKUP_CODES = 10
const BACKUP_LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789' // no i, l, o, 0 or 1

/** Like "k7wq-m3xp". */
function newBackupCode(): string {
  let s = ''
  while (s.length < 8) {
    const b = crypto.getRandomValues(new Uint8Array(1))[0]
    if (b < 248) s += BACKUP_LETTERS[b % 31] // 248 = 8 * 31, so every letter is equally likely
  }
  return `${s.slice(0, 4)}-${s.slice(4)}`
}

const backupHash = async (code: string) => b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(code))))

const backupsLeftSql = 'SELECT COUNT(*) AS n FROM auth_backup WHERE user = ?'
export async function backupCodesLeft(env: SecurityEnv, o: Owner): Promise<number> {
  await ensureSchema(env.CLOUD!)
  return (await env.CLOUD!.prepare(backupsLeftSql).bind(o.key).first<{ n: number }>())?.n ?? 0
}

/** Replace someone's backup codes. They are only ever shown here; the database keeps hashes. */
export async function newBackupCodes(env: SecurityEnv, o: Owner): Promise<string[]> {
  const db = env.CLOUD!
  const codes = Array.from({ length: BACKUP_CODES }, newBackupCode)
  const hashes = await Promise.all(codes.map(backupHash))
  await db.batch([
    db.prepare('DELETE FROM auth_backup WHERE user = ?').bind(o.key),
    ...hashes.map((h) => db.prepare('INSERT INTO auth_backup (user, hash) VALUES (?, ?)').bind(o.key, h)),
  ])
  return codes
}

/** Check a code from the app, or a backup code. Each one works once. */
export async function checkCode(env: SecurityEnv, o: Owner, input: string): Promise<{ ok: boolean; waitMs?: number }> {
  const db = env.CLOUD!
  await ensureSchema(db)
  const limit = `code:${o.key}`
  const waitMs = await hit(env, limit, 20, 60 * MINUTE)
  if (waitMs) return { ok: false, waitMs }
  const typed = input.toLowerCase().replace(/[^a-z0-9]/g, '')
  let ok = false
  if (/^\d{6}$/.test(typed)) {
    const row = await db.prepare('SELECT secret FROM auth_totp WHERE user = ? AND bound = ?').bind(o.key, o.bound).first<{ secret: string }>()
    const step = row ? await stepOf(row.secret, typed) : 0
    ok = !!step && !!(await db.prepare('UPDATE auth_totp SET last_step = ?1 WHERE user = ?2 AND secret = ?3 AND last_step < ?1 RETURNING user').bind(step, o.key, row!.secret).first())
  } else if (typed.length === 8 && (await hasAuthenticator(env, o))) {
    ok = !!(await db.prepare('DELETE FROM auth_backup WHERE user = ? AND hash = ? RETURNING user').bind(o.key, await backupHash(`${typed.slice(0, 4)}-${typed.slice(4)}`)).first())
  }
  if (ok) await giveBack(env, limit)
  return { ok }
}

/** Forget someone's authenticator and backup codes, so their next sign-in sets up a new one. */
export async function removeAuthenticator(db: D1, key: string) {
  await ensureSchema(db)
  await db.batch(['auth_totp', 'auth_backup', 'auth_devices', 'auth_steps'].map((t) => db.prepare(`DELETE FROM ${t} WHERE user = ?`).bind(key)))
}

/** Copy to a new username. The old one is removed after the account itself is renamed, so it is never left without. */
export async function copyAuthenticator(db: D1, from: string, to: string) {
  await ensureSchema(db)
  await db.batch([
    db.prepare('INSERT OR REPLACE INTO auth_totp (user, secret, bound, last_step) SELECT ?, secret, bound, last_step FROM auth_totp WHERE user = ?').bind(to, from),
    db.prepare('INSERT OR REPLACE INTO auth_backup (user, hash) SELECT ?, hash FROM auth_backup WHERE user = ?').bind(to, from),
    db.prepare('INSERT OR REPLACE INTO auth_devices (user, id, ver, expires_at) SELECT ?, id, ver, expires_at FROM auth_devices WHERE user = ?').bind(to, from),
  ])
}

/* ---------- Trusted devices ---------- */

/*
 * A browser someone chose to trust skips the code, but never the password. It holds one
 * random token, which several people sharing that browser can each trust separately.
 * Trust ends after TRUST_DAYS, and at once when the password or authenticator changes ("ver").
 */
export const TRUST_DAYS = 90
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/
const deviceId = backupHash // SHA-256 is enough: the token is 256 random bits

export async function isTrusted(env: SecurityEnv, user: string, ver: string, token: string | undefined): Promise<boolean> {
  if (!token || !TOKEN_RE.test(token)) return false
  await ensureSchema(env.CLOUD!)
  return !!(await env.CLOUD!.prepare('SELECT 1 AS x FROM auth_devices WHERE user = ? AND id = ? AND ver = ? AND expires_at > ?').bind(user, await deviceId(token), ver, Date.now()).first())
}

/** Trust this browser. Returns the token for its cookie. */
export async function trustDevice(env: SecurityEnv, user: string, ver: string, existing: string | undefined): Promise<string> {
  const db = env.CLOUD!
  await ensureSchema(db)
  const token = existing && TOKEN_RE.test(existing) ? existing : randomToken()
  const now = Date.now()
  await db.batch([
    db.prepare('DELETE FROM auth_devices WHERE expires_at < ?').bind(now),
    db.prepare('INSERT OR REPLACE INTO auth_devices (user, id, ver, expires_at) VALUES (?, ?, ?, ?)').bind(user, await deviceId(token), ver, now + TRUST_DAYS * 86_400_000),
  ])
  return token
}

export async function trustedDevices(env: SecurityEnv, user: string, ver: string): Promise<number> {
  await ensureSchema(env.CLOUD!)
  return (await env.CLOUD!.prepare('SELECT COUNT(*) AS n FROM auth_devices WHERE user = ? AND ver = ? AND expires_at > ?').bind(user, ver, Date.now()).first<{ n: number }>())?.n ?? 0
}

/** Stop trusting one browser, or all of someone's when no token is given. */
export async function forgetDevices(env: SecurityEnv, user: string, token?: string) {
  await ensureSchema(env.CLOUD!)
  if (token === undefined) await env.CLOUD!.prepare('DELETE FROM auth_devices WHERE user = ?').bind(user).run()
  else await env.CLOUD!.prepare('DELETE FROM auth_devices WHERE user = ? AND id = ?').bind(user, await deviceId(token)).run()
}

/* ---------- Steps between the password and being signed in ---------- */

/** login: enter a code. setup: no authenticator yet, so add one. move: signed in, switching to a new one. */
export type Purpose = 'login' | 'setup' | 'move'

export interface Step {
  id: string
  /** Username, or ADMIN_KEY. */
  user: string
  ver: string
  purpose: Purpose
  /** The new authenticator's secret, for setup and move. */
  secret: string | null
}

const MAX_TRIES = 6
export const PENDING_SECONDS = 20 * 60

const hashId = (env: SecurityEnv, token: string) => sign(env, 'step', token)

/** Start a step. The returned token goes in a cookie; only its hash is stored. */
export async function startStep(env: SecurityEnv, c: { user: string; ver: string; purpose: Purpose }): Promise<string> {
  const db = env.CLOUD!
  await ensureSchema(db)
  const token = randomToken()
  const now = Date.now()
  await db.batch([
    db.prepare('DELETE FROM auth_steps WHERE expires_at < ?').bind(now),
    db.prepare('DELETE FROM auth_limits WHERE reset_at < ?').bind(now),
    db
      .prepare('INSERT INTO auth_steps (id, user, ver, purpose, secret, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(await hashId(env, token), c.user, c.ver, c.purpose, c.purpose === 'login' ? null : newSecret(), now + PENDING_SECONDS * 1000),
  ])
  return token
}

export async function getStep(env: SecurityEnv, token: string | undefined): Promise<Step | null> {
  if (!env.CLOUD || !token) return null
  await ensureSchema(env.CLOUD)
  return env.CLOUD.prepare('SELECT id, user, ver, purpose, secret FROM auth_steps WHERE id = ? AND expires_at > ?')
    .bind(await hashId(env, token), Date.now())
    .first<Step>()
}

/** Count a try at this step. False once there have been too many. */
export async function stepTry(env: SecurityEnv, s: Step): Promise<boolean> {
  return !!(await env.CLOUD!.prepare('UPDATE auth_steps SET attempts = attempts + 1 WHERE id = ? AND attempts < ? RETURNING id').bind(s.id, MAX_TRIES).first())
}

/** Finish a step. False if another request already did. */
export async function endStep(env: SecurityEnv, s: Step): Promise<boolean> {
  return !!(await env.CLOUD!.prepare('DELETE FROM auth_steps WHERE id = ? RETURNING id').bind(s.id).first())
}

/** Does this code prove the new authenticator was added correctly? Returns its step, or 0. */
export const checkNewCode = (s: Step, typed: string) => stepOf(s.secret!, typed.replace(/\D/g, ''))

/**
 * Save the new authenticator. A setup only counts if there still isn't one, so a
 * password alone can never replace an authenticator that exists.
 */
export async function saveAuthenticator(env: SecurityEnv, o: Owner, s: Step, usedStep: number): Promise<boolean> {
  const replace = s.purpose === 'move' ? '' : ' WHERE auth_totp.bound <> excluded.bound'
  return !!(await env
    .CLOUD!.prepare(
      `INSERT INTO auth_totp (user, secret, bound, last_step) VALUES (?, ?, ?, ?)
       ON CONFLICT (user) DO UPDATE SET secret = excluded.secret, bound = excluded.bound, last_step = excluded.last_step${replace} RETURNING user`,
    )
    .bind(o.key, s.secret, o.bound, usedStep)
    .first())
}
