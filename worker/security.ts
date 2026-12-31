/**
 * Sign-in security: the key that signs login cookies, limits on password
 * guesses, and the emailed codes that finish a sign-in. Everything here is
 * stored in the CLOUD D1 database, which (unlike KV) counts reliably when many
 * requests arrive at once.
 *
 * Emailed codes turn on when RESEND_API_KEY and ADMIN_EMAIL are both set and
 * CLOUD is bound. Until then sign-in needs only the password. Once they are on
 * there is no way around them: if an email can't be sent, the sign-in stops.
 * If email ever breaks, removing RESEND_API_KEY turns codes off again.
 */
import type { D1 } from './cloud'

export interface SecurityEnv {
  AUTH_USER?: string
  AUTH_PASSWORD?: string
  CLOUD?: D1
  /** Resend (resend.com) API key, used to send the codes. */
  RESEND_API_KEY?: string
  /** Where the admin's codes go. */
  ADMIN_EMAIL?: string
  /** Sender. Its domain must be verified in Resend. */
  MAIL_FROM?: string
}

const DEFAULT_FROM = 'WP Screenwriter <codes@signin.workingprint.com>'
const enc = new TextEncoder()

let ready: Promise<unknown> | null = null
function ensureSchema(db: D1) {
  ready ??= db
    .batch([
      db.prepare('CREATE TABLE IF NOT EXISTS auth_settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)'),
      db.prepare('CREATE TABLE IF NOT EXISTS auth_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL)'),
      db.prepare(
        `CREATE TABLE IF NOT EXISTS auth_challenges (
          id TEXT PRIMARY KEY, user TEXT NOT NULL, ver TEXT NOT NULL, purpose TEXT NOT NULL, email TEXT,
          code TEXT, attempts INTEGER NOT NULL DEFAULT 0, sends INTEGER NOT NULL DEFAULT 0, expires_at INTEGER NOT NULL)`,
      ),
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

/* ---------- Emailed codes ---------- */

export const emailCodesOn = (env: SecurityEnv) => !!(env.RESEND_API_KEY && env.ADMIN_EMAIL && env.CLOUD)

/** Which settings are still missing, for the admin page. */
export const missingForCodes = (env: SecurityEnv) =>
  [!env.RESEND_API_KEY && 'RESEND_API_KEY', !env.ADMIN_EMAIL && 'ADMIN_EMAIL', !env.CLOUD && 'CLOUD (D1 database)'].filter((x): x is string => !!x)

const EMAIL_RE = /^[^\s@<>"',;:\\()[\]]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/i
export function cleanEmail(input: unknown): string | null {
  const e = String(input ?? '').trim()
  return e.length <= 200 && EMAIL_RE.test(e) ? e : null
}

/** "sam@example.com" becomes "s•••@example.com". */
export const maskEmail = (e: string) => e.replace(/^(.)[^@]*/, '$1•••')

/** login: finish signing in. enroll: same, but the account has no verified email yet. email: change the email. */
export type Purpose = 'login' | 'enroll' | 'email'

export interface Challenge {
  id: string
  user: string
  ver: string
  purpose: Purpose
  email: string | null
  sends: number
}

const CODE_MINUTES = 10
const MAX_TRIES = 5
const MAX_SENDS = 5
export const PENDING_SECONDS = 30 * 60

const hashId = (env: SecurityEnv, token: string) => sign(env, 'challenge', token)

/** Start a check. The returned token goes in a cookie; only its hash is stored. */
export async function startChallenge(env: SecurityEnv, c: { user: string; ver: string; purpose: Purpose }): Promise<string> {
  const db = env.CLOUD!
  await ensureSchema(db)
  const token = randomToken()
  const now = Date.now()
  await db.batch([
    db.prepare('DELETE FROM auth_challenges WHERE expires_at < ?').bind(now),
    db.prepare('DELETE FROM auth_limits WHERE reset_at < ?').bind(now),
    db
      .prepare('INSERT INTO auth_challenges (id, user, ver, purpose, expires_at) VALUES (?, ?, ?, ?, ?)')
      .bind(await hashId(env, token), c.user, c.ver, c.purpose, now + PENDING_SECONDS * 1000),
  ])
  return token
}

export async function getChallenge(env: SecurityEnv, token: string | undefined): Promise<Challenge | null> {
  if (!env.CLOUD || !token) return null
  await ensureSchema(env.CLOUD)
  return env.CLOUD.prepare('SELECT id, user, ver, purpose, email, sends FROM auth_challenges WHERE id = ? AND expires_at > ?')
    .bind(await hashId(env, token), Date.now())
    .first<Challenge>()
}

/** Email a new code for this check. Returns an error to show, or null when it was sent. */
export async function sendCode(env: SecurityEnv, c: Challenge, email: string): Promise<string | null> {
  const db = env.CLOUD!
  const wait = await hit(env, `send:${c.user}`, 10, 60 * MINUTE)
  if (wait) return waitText(wait)
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0')
  const row = await db
    .prepare('UPDATE auth_challenges SET email = ?, code = ?, attempts = 0, sends = sends + 1, expires_at = ? WHERE id = ? AND sends < ? RETURNING id')
    .bind(email, await sign(env, 'code', `${c.id}:${code}`), Date.now() + CODE_MINUTES * MINUTE, c.id, MAX_SENDS)
    .first()
  if (!row) return 'That is too many codes for one sign-in. Go back and sign in again.'
  const intro = c.purpose === 'login' ? `Use this code to finish signing in as ${c.user}:` : `Use this code to confirm this email address for the account ${c.user}:`
  const sent = await sendMail(env, email, `${code} is your WP Screenwriter code`, [
    intro,
    code,
    `It works for ${CODE_MINUTES} minutes.`,
    c.purpose === 'login'
      ? "If you didn't just sign in, someone else knows your password. Don't share this code, and change your password."
      : "If you didn't ask for this, you can ignore this email.",
  ])
  return sent ? null : "The email couldn't be sent. Try again in a minute."
}

/** Check a typed code. Each code allows a few tries and works once. Returns the check it belongs to. */
export async function redeemCode(env: SecurityEnv, token: string | undefined, typed: string): Promise<Challenge | null> {
  const db = env.CLOUD
  if (!db || !token) return null
  await ensureSchema(db)
  const id = await hashId(env, token)
  const row = await db
    .prepare(
      `UPDATE auth_challenges SET attempts = attempts + 1 WHERE id = ? AND expires_at > ? AND code IS NOT NULL AND attempts < ?
       RETURNING id, user, ver, purpose, email, sends, code`,
    )
    .bind(id, Date.now(), MAX_TRIES)
    .first<Challenge & { code: string }>()
  if (!row || !(await safeEqual(row.code, await sign(env, 'code', `${id}:${typed.replace(/\D/g, '')}`)))) return null
  // Only the request that removes it may use it.
  const gone = await db.prepare('DELETE FROM auth_challenges WHERE id = ? AND code = ? RETURNING id').bind(id, row.code).first()
  return gone ? row : null
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** Send a short email. Lines that are only a code are shown large. */
export async function sendMail(env: SecurityEnv, to: string, subject: string, lines: string[]): Promise<boolean> {
  const html = lines
    .map((l) => (/^\d{6}$/.test(l) ? `<p style="font:700 30px/1.2 monospace;letter-spacing:6px;margin:20px 0">${l}</p>` : `<p style="font:15px/1.5 sans-serif;margin:0 0 12px">${esc(l)}</p>`))
    .join('')
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      // Resend refuses requests that have no User-Agent.
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json', 'user-agent': 'wp-screenwriter/1.0' },
      body: JSON.stringify({ from: env.MAIL_FROM || DEFAULT_FROM, to: [to], subject, text: lines.join('\n\n'), html }),
    })
    if (!res.ok) console.error('Resend refused an email', res.status, (await res.text()).slice(0, 300))
    return res.ok
  } catch (e) {
    console.error('Could not reach Resend', String(e))
    return false
  }
}
