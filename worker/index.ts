/**
 * Login gate for the Screenwriter app on Cloudflare Workers.
 *
 * Every request passes through here first. Without a valid session cookie the
 * visitor gets the landing page or the login page; with one, the static app is
 * served from ASSETS.
 *
 * The main (admin) account lives in Cloudflare secrets, never in this repo:
 *   AUTH_USER      the admin username
 *   AUTH_PASSWORD  the admin password
 * Changing either one signs the admin out everywhere.
 *
 * Emailed sign-in codes (security.ts) turn on when these are set too:
 *   RESEND_API_KEY the key for resend.com, which sends the emails
 *   ADMIN_EMAIL    where the admin's codes go
 *
 * Other accounts are created by the admin at /admin and stored in the USERS KV
 * namespace (see users.ts). They can write but can't open /admin. They can
 * change their own username and password at /account.
 *
 * Signed-in people can also keep their scripts on the site (cloud save, see
 * cloud.ts), stored in the CLOUD D1 database with per-person limits.
 */
import { accountPage, type AccountView } from './account'
import { adminPage, esc } from './admin'
import { deleteUserScripts, handleCloud, renameUserScripts, usageByUser, type D1 } from './cloud'
import { deleteUserDictionary, handleDictionary, renameUserDictionary } from './dictionary'
import { handleThesaurus } from './thesaurus'
import { handleWordHippo } from './wordhippo'
import { cleanEmail, emailCodesOn, getChallenge, maskEmail, missingForCodes, passwordTry, PENDING_SECONDS, safeEqual, sendCode, sendMail, sign, startChallenge, redeemCode, waitText, type Challenge, type SecurityEnv } from './security'
import { USERNAME_RE, checkPassword, deleteUser, getUser, listUsers, nameUnavailable, renameUser, setEmail, setPassword, suggestPassword, type KV, type UserRecord } from './users'

interface Env extends SecurityEnv {
  ASSETS: { fetch: (req: Request) => Promise<Response> }
  USERS?: KV
  CLOUD?: D1
}

interface Session {
  name: string
  admin: boolean
  /** Signed in with an emailed code as well as the password. */
  mfa: boolean
}

const COOKIE = 'sw_session'
/**
 * Readable by the app (not HttpOnly): "<name>:a" for the admin, "<name>:u" for others, then
 * ":<old>+<old>" if the account was renamed. Used only to keep each person's scripts apart in
 * the browser, and to move them over after a rename.
 */
const ME_COOKIE = 'sw_me'
const SESSION_DAYS = 30
const ADMIN_VER = 'admin-'
/** Holds the check between a correct password and the emailed code. */
const PENDING_COOKIE = 'sw_pending'

/** The admin's session marker. It changes with the admin username or password, which signs the admin out. */
const adminVer = async (env: Env) => ADMIN_VER + (await sign(env, 'admin', `${env.AUTH_USER}\u0000${env.AUTH_PASSWORD}`))

/** Cookie value "<name>.<exp>.<ver>.<mfa>.<sig>". ver is the admin marker, or the account's current ver. */
async function makeSession(env: Env, name: string, ver: string, mfa: boolean): Promise<string> {
  const exp = String(Date.now() + SESSION_DAYS * 86_400_000)
  const body = `${name}.${exp}.${ver}.${mfa ? 1 : 0}`
  return `${body}.${await sign(env, 'session', body)}`
}

function readCookie(header: string | null, name: string): string | undefined {
  return header
    ?.split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1)
}

async function getSession(env: Env, cookieHeader: string | null): Promise<Session | null> {
  const value = readCookie(cookieHeader, COOKIE)
  if (!value) return null
  const parts = value.split('.')
  if (parts.length < 5) return null
  const sig = parts.pop()!
  const mfa = parts.pop()!
  const ver = parts.pop()!
  const exp = parts.pop()!
  const name = parts.join('.')
  if (!name || Number(exp) < Date.now()) return null
  if (!(await safeEqual(sig, await sign(env, 'session', `${name}.${exp}.${ver}.${mfa}`)))) return null
  // Once emailed codes are on, sign-ins made without one no longer count.
  if (mfa !== '1' && emailCodesOn(env)) return null
  if (ver.startsWith(ADMIN_VER)) return name === env.AUTH_USER && (await safeEqual(ver, await adminVer(env))) ? { name, admin: true, mfa: mfa === '1' } : null
  // Another account: it must still exist and not have had its password reset since.
  if (!env.USERS) return null
  const rec = await getUser(env.USERS, name)
  return rec && rec.ver === ver ? { name, admin: false, mfa: mfa === '1' } : null
}

function signInHeaders(sessionValue: string, s: Pick<Session, 'name' | 'admin'>, former: string[] = [], location = '/'): Headers {
  const h = new Headers({ location })
  const me = `${s.name}:${s.admin ? 'a' : 'u'}${former.length ? `:${former.join('+')}` : ''}`
  h.append('set-cookie', `${COOKIE}=${sessionValue}; Path=/; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`)
  h.append('set-cookie', `${ME_COOKIE}=${me}; Path=/; Max-Age=${SESSION_DAYS * 86400}; Secure; SameSite=Lax`)
  h.append('set-cookie', pendingCookie('', 0))
  return h
}

const pendingCookie = (token: string, seconds = PENDING_SECONDS) => `${PENDING_COOKIE}=${token}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`

/** True for forms posted from another site. */
const fromElsewhere = (request: Request) => {
  const origin = request.headers.get('origin')
  return !!origin && origin !== new URL(request.url).origin
}

const slowDown = () => new Promise((r) => setTimeout(r, 800)) // makes guessing passwords slow

function landingPage(signedIn = false): string {
  // Signed-in visitors (who reach this from the app's Tools menu) get a link back to their scripts.
  return signedIn ? LANDING.replace(/href="\/login">Sign in</g, 'href="/">My scripts<') : LANDING
}

const html = (body: string, status = 200, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', ...headers } })

/** The small centered card used for signing in, codes and signing out. "body" is trusted HTML. */
function cardPage(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" href="/favicon.ico" sizes="32x32"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<title>${title} · WP Screenwriter</title>
<style>
:root{color-scheme:light dark;--bg:light-dark(#eef0f3,#121316);--card:light-dark(#fff,#1a1b1f);--ink:light-dark(#1d1f23,#e6e7ea);--muted:light-dark(#6b7079,#9b9fa8);--line:light-dark(#e3e5e8,#2b2d33);--accent:light-dark(#3e63dd,#7c98ff)}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--ink);font:15px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:16px}
.card{width:100%;max-width:360px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:32px 28px;box-shadow:0 10px 30px rgba(0,0,0,.08)}
h1{font:700 22px/1.2 "Courier Prime","Courier New",monospace;margin:0 0 4px;letter-spacing:.02em}p{margin:0 0 22px;color:var(--muted);font-size:13px}
label{display:block;font-size:12px;font-weight:600;color:var(--muted);margin:14px 0 6px}
input{width:100%;font:16px/1.3 inherit;padding:10px 12px;border-radius:9px;border:1px solid var(--line);background:transparent;color:var(--ink);outline:none}input:focus{border-color:var(--accent)}
button{width:100%;margin-top:22px;height:44px;border:0;border-radius:9px;background:var(--accent);color:#fff;font:600 15px inherit;cursor:pointer}
.alt{display:block;text-align:center;margin-top:14px;font-size:13px;color:var(--muted);text-decoration:none}.alt:hover{color:var(--accent)}button.alt{width:100%;height:auto;margin-top:14px;padding:0;background:none;font-weight:400;font-size:13px;color:var(--muted)}
#code{font:600 24px/1.2 "Courier Prime","Courier New",monospace;letter-spacing:.3em;text-align:center}.ok{background:#2f9e6424;border-radius:8px;padding:8px 10px;font-size:13px;margin-bottom:6px}
.note{text-align:center;margin-top:18px;padding-top:14px;border-top:1px solid var(--line);font-size:13px;color:var(--muted)}
.err{background:#e5484d1a;color:#e5484d;border-radius:8px;padding:8px 10px;font-size:13px;margin-bottom:6px}
</style></head><body>
<div class="card">${body}</div></body></html>`
}

const errorBox = (error: string) => (error ? `<div class="err" role="alert">${error}</div>` : '')

function loginPage(error = '', codes = false): string {
  return cardPage(
    'Sign in',
    `<form method="post" action="/login">
<h1>WP SCREENWRITER</h1><p>Sign in to keep writing.</p>
${errorBox(error)}
<label for="u">Username</label><input id="u" name="username" autocomplete="username" autofocus required>
<label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required>
<button type="submit">${codes ? 'Continue' : 'Sign in'}</button>
<div class="note">For a free account, contact the admin.</div>
<a class="alt" href="/">← Back</a>
</form>`,
  )
}

/** Step two of signing in (or of changing an email): the code, or first the address to send it to. */
function verifyPage(c: Challenge, opts: { error?: string; notice?: string; typed?: string; askEmail?: boolean } = {}): string {
  const back = c.purpose === 'email' ? '<a class="alt" href="/account">← Back to account settings</a>' : '<a class="alt" href="/login">← Sign in as someone else</a>'
  if (c.purpose === 'enroll' && (!c.email || opts.askEmail))
    return cardPage(
      'Add your email',
      `<form method="post" action="/verify"><input type="hidden" name="action" value="address">
<h1>Add your email</h1><p>Every account needs a verified email. From now on, each sign-in sends a code there.</p>
${errorBox(opts.error ?? '')}
<label for="e">Email address</label><input id="e" name="email" type="email" autocomplete="email" autofocus required value="${esc(opts.typed ?? '')}">
<button type="submit">Send me a code</button>${back}</form>`,
    )
  const to = c.email ? esc(c.purpose === 'login' ? maskEmail(c.email) : c.email) : 'your email'
  return cardPage(
    'Enter your code',
    `<form method="post" action="/verify"><input type="hidden" name="action" value="code">
<h1>Check your email</h1><p>Enter the 6-digit code sent to <b>${to}</b>. It works for 10 minutes. If you don't see it, look in spam.</p>
${errorBox(opts.error ?? '')}${opts.notice ? `<div class="ok" role="status">${opts.notice}</div>` : ''}
<label for="code">Code</label><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7" title="The 6 digits from the email" autofocus required>
<button type="submit">Continue</button></form>
<form method="post" action="/verify"><input type="hidden" name="action" value="resend"><button class="alt">Send a new code</button></form>
${c.purpose === 'enroll' ? '<form method="post" action="/verify"><input type="hidden" name="action" value="change"><button class="alt">Use a different email</button></form>' : ''}${back}`,
  )
}

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]']

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    const local = LOCAL_HOSTS.includes(url.hostname)
    if (url.protocol === 'http:' && !local) {
      url.protocol = 'https:'
      return Response.redirect(url.toString(), 308)
    }
    const res = await handle(request, env, url)
    const out = new Response(res.body, res)
    // Browsers that have been here once only ever use HTTPS for this site, for the next year.
    if (!local) out.headers.set('strict-transport-security', 'max-age=31536000')
    out.headers.set('x-content-type-options', 'nosniff')
    return out
  },
}

async function handle(request: Request, env: Env, url: URL): Promise<Response> {
  if (!env.AUTH_USER || !env.AUTH_PASSWORD) {
    return html(
      '<!doctype html><meta charset="utf-8"><link rel="icon" href="/favicon.ico" sizes="32x32"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><title>WP Screenwriter</title><body style="font:15px system-ui;padding:40px;max-width:520px">' +
        '<h2>Login is not set up yet</h2><p>Add the secrets <code>AUTH_USER</code> and <code>AUTH_PASSWORD</code> to this Worker in the Cloudflare dashboard ' +
        '(Settings &gt; Variables and Secrets), then reload.</p>',
      503,
    )
  }

  if (url.pathname === '/logout') {
    const h = new Headers({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY' })
    h.append('set-cookie', `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`)
    h.append('set-cookie', `${ME_COOKIE}=; Path=/; Max-Age=0; Secure; SameSite=Lax`)
    h.append('set-cookie', pendingCookie('', 0))
    // "Sign out and remove my files from this browser". Only by a form on this site, so a link elsewhere can't erase anyone's files.
    if (request.method === 'POST') {
      if (fromElsewhere(request)) return html('Forbidden', 403)
      const s = await getSession(env, request.headers.get('cookie'))
      const form = await request.formData()
      if (s && form.get('remove') === '1') return new Response(removeFilesPage(s), { headers: h })
    }
    h.set('location', '/login')
    return new Response(null, { status: 303, headers: h })
  }

  if (url.pathname === '/login') {
    const codes = emailCodesOn(env)
    if (request.method === 'POST') {
      if (fromElsewhere(request)) return html('Forbidden', 403)
      const form = await request.formData()
      const user = String(form.get('username') ?? '').trim().toLowerCase().slice(0, 100)
      const pass = String(form.get('password') ?? '')
      const attempt = await passwordTry(env, request, user)
      if (attempt.waitMs) return html(loginPage(waitText(attempt.waitMs), codes), 429, { 'retry-after': String(Math.ceil(attempt.waitMs / 1000)) })
      const admin = (await safeEqual(user, env.AUTH_USER.toLowerCase())) && (await safeEqual(pass, env.AUTH_PASSWORD))
      const rec = !admin && env.USERS && USERNAME_RE.test(user) ? await getUser(env.USERS, user) : null
      if (admin || (rec && (await checkPassword(rec, pass)))) {
        await attempt.ok()
        if (codes) return startCodeStep(env, admin ? { name: env.AUTH_USER, ver: await adminVer(env), email: env.ADMIN_EMAIL } : rec!)
        return finishSignIn(env, admin ? null : rec, false)
      }
      await slowDown()
      return html(loginPage('That username and password do not match.', codes), 401)
    }
    if (await getSession(env, request.headers.get('cookie'))) return Response.redirect(new URL('/', url).toString(), 303)
    return html(loginPage('', codes))
  }

  if (url.pathname === '/verify') return handleVerify(request, env)

  const session = await getSession(env, request.headers.get('cookie'))
  const signedIn = !!session

  if (url.pathname === '/api/dictionary') {
    if (!session) return new Response(JSON.stringify({ error: 'signed_out' }), { status: 401, headers: { 'content-type': 'application/json' } })
    return handleDictionary(request, env.CLOUD, session.name)
  }

  if (url.pathname.startsWith('/api/cloud')) {
    if (!session) return new Response(JSON.stringify({ error: 'signed_out' }), { status: 401, headers: { 'content-type': 'application/json' } })
    return handleCloud(request, env.CLOUD, session.name, session.admin)
  }

  // Public so the free version at /write gets synonyms too. Only looks up single words or short phrases.
  if (url.pathname === '/api/thesaurus') return handleThesaurus(request)
  // Full WordHippo results for the Thesaurus tab (WordHippo has no API, see worker/wordhippo.ts).
  if (url.pathname === '/api/wordhippo') return handleWordHippo(request)

  if (url.pathname === '/account' || url.pathname === '/account/') {
    if (!session) return Response.redirect(new URL('/login', url).toString(), 303)
    return handleAccount(request, env, session)
  }

  if (url.pathname === '/admin' || url.pathname === '/admin/') {
    if (!session) return Response.redirect(new URL('/login', url).toString(), 303)
    if (!session.admin) return html(notAllowedPage(), 403)
    return handleAdmin(request, env, session)
  }

  // Public: the landing page, the free version at /write, and the app's static files.
  if (url.pathname === '/' && !signedIn) return html(landingPage())
  if (url.pathname === '/home' || url.pathname === '/home/') return html(landingPage(signedIn))
  if (url.pathname === '/write/') return Response.redirect(new URL('/write', url).toString(), 301)
  const isPublic = url.pathname === '/write' || url.pathname.startsWith('/assets/') || ['/favicon.ico', '/favicon.svg', '/apple-touch-icon.png'].includes(url.pathname)

  if (isPublic) {
    const assetReq = url.pathname === '/write' ? new Request(new URL('/', url), request) : request
    const res = await env.ASSETS.fetch(assetReq)
    const out = new Response(res.body, res)
    out.headers.set('cache-control', url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache')
    return out
  }

  if (!signedIn) return Response.redirect(new URL('/login', url).toString(), 303)

  const res = await env.ASSETS.fetch(request)
  const out = new Response(res.body, res)
  out.headers.set('cache-control', 'private, no-cache')
  return out
}

/** The password (and code, if on) are right: hand out the session. rec is null for the admin. */
async function finishSignIn(env: Env, rec: UserRecord | null, mfa: boolean): Promise<Response> {
  if (!rec) {
    const name = env.AUTH_USER!
    return new Response(null, { status: 303, headers: signInHeaders(await makeSession(env, name, await adminVer(env), mfa), { name, admin: true }) })
  }
  rec.lastLogin = Date.now()
  await env.USERS!.put(`user:${rec.name}`, JSON.stringify(rec))
  return new Response(null, { status: 303, headers: signInHeaders(await makeSession(env, rec.name, rec.ver, mfa), { name: rec.name, admin: false }, rec.formerNames) })
}

const toVerify = (token: string) => new Response(null, { status: 303, headers: { location: '/verify', 'set-cookie': pendingCookie(token) } })

/** The password was right: email a code, or ask for an address first if the account has none. */
async function startCodeStep(env: Env, who: { name: string; ver: string; email?: string }): Promise<Response> {
  const token = await startChallenge(env, { user: who.name, ver: who.ver, purpose: who.email ? 'login' : 'enroll' })
  if (who.email) {
    const c = (await getChallenge(env, token))!
    const error = await sendCode(env, c, who.email)
    if (error) return html(verifyPage({ ...c, email: who.email }, { error }), 502, { 'set-cookie': pendingCookie(token) })
  }
  return toVerify(token)
}

/** Step two at /verify. */
async function handleVerify(request: Request, env: Env): Promise<Response> {
  const cookies = request.headers.get('cookie')
  const token = readCookie(cookies, PENDING_COOKIE)
  const c = await getChallenge(env, token)
  if (!c || !emailCodesOn(env)) {
    return html(loginPage(request.method === 'POST' ? 'That took too long, so the code no longer works. Sign in again.' : '', emailCodesOn(env)), request.method === 'POST' ? 400 : 200, { 'set-cookie': pendingCookie('', 0) })
  }
  if (request.method !== 'POST') return html(verifyPage(c))
  if (fromElsewhere(request)) return html('Forbidden', 403)
  const form = await request.formData()
  const action = String(form.get('action') ?? '')

  if (action === 'change' && c.purpose === 'enroll') return html(verifyPage(c, { askEmail: true }))
  if (action === 'address' && c.purpose === 'enroll') {
    const email = cleanEmail(form.get('email'))
    if (!email) return html(verifyPage(c, { askEmail: true, error: "That doesn't look like an email address.", typed: String(form.get('email') ?? '') }), 400)
    const error = await sendCode(env, c, email)
    return error ? html(verifyPage(c, { askEmail: true, error, typed: email }), 502) : toVerify(token!)
  }
  if (action === 'resend' && c.email) {
    const error = await sendCode(env, c, c.email)
    return html(verifyPage(c, error ? { error } : { notice: 'A new code is on its way. Older codes no longer work.' }), error ? 502 : 200)
  }
  if (action !== 'code') return html(verifyPage(c, { error: 'Something went wrong. Try again.' }), 400)

  const done = await redeemCode(env, token, String(form.get('code') ?? ''))
  if (!done?.email) {
    await slowDown()
    return html(verifyPage(c, { error: "That code isn't right, or it was tried too many times. Check the newest email, or send a new code." }), 401)
  }
  if (done.ver.startsWith(ADMIN_VER)) {
    // Still the same admin password as when this sign-in started?
    if (!(await safeEqual(done.ver, await adminVer(env)))) return Response.redirect(new URL('/login', request.url).toString(), 303)
    return finishSignIn(env, null, true)
  }
  let rec = env.USERS ? await getUser(env.USERS, done.user) : null
  if (!rec || rec.ver !== done.ver) return Response.redirect(new URL('/login', request.url).toString(), 303)
  if (done.purpose === 'email') {
    // Changing the address also needs the session that asked for it.
    const session = await getSession(env, cookies)
    if (!session || session.name !== rec.name) return Response.redirect(new URL('/login', request.url).toString(), 303)
    const old = rec.email
    await setEmail(env.USERS!, rec, done.email)
    if (old && old.toLowerCase() !== done.email.toLowerCase())
      await sendMail(env, old, 'Your WP Screenwriter email was changed', [`Sign-in codes for ${rec.name} now go to ${maskEmail(done.email)}.`, "If this wasn't you, contact the site's admin right away."])
    return new Response(null, { status: 303, headers: { location: '/account?done=email', 'set-cookie': pendingCookie('', 0) } })
  }
  if (done.purpose === 'enroll') rec = { ...rec, email: done.email } // saved by finishSignIn
  return finishSignIn(env, rec, true)
}

/**
 * Erases one person's files from this browser, after the app is closed so nothing saves them again.
 * Other people's files here, and the free version's, stay. Names match src/lib/storage.ts and snapshots.ts.
 */
function removeFilesPage(s: Session): string {
  const space = JSON.stringify(s.admin ? 'sw' : `swu~${s.name}`)
  return cardPage(
    'Signing out',
    `<h1>Signing out</h1><p id="msg" role="status">Removing your files from this browser…</p><a class="alt" href="/login">Sign in again</a>
<script>
(async function () {
  var msg = document.getElementById('msg')
  try {
    var mine = ${space} + ':', keep = {}, i, k, keys = []
    for (i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i))
    keys.forEach(function (k) {
      // The Drive setup is shared by everyone on this browser and isn't a file.
      if (k.indexOf(mine) === 0 && k !== 'sw:gclient') localStorage.removeItem(k)
      else if (/^(sw|swfree|swu~[^:]+):index$/.test(k)) JSON.parse(localStorage.getItem(k) || '[]').forEach(function (m) { keep[m.id] = 1 })
    })
    await new Promise(function (ok, fail) {
      var req = indexedDB.open('screenwriter', 1)
      req.onupgradeneeded = function () { req.result.createObjectStore('snapshots', { keyPath: 'id' }).createIndex('scriptId', 'scriptId') }
      req.onerror = function () { fail(req.error) }
      req.onsuccess = function () {
        var db = req.result, tx = db.transaction('snapshots', 'readwrite'), cur = tx.objectStore('snapshots').openCursor()
        cur.onsuccess = function () {
          var c = cur.result
          if (!c) return
          if (!keep[c.value.scriptId]) c.delete()
          c.continue()
        }
        tx.oncomplete = function () { db.close(); ok() }
        tx.onerror = tx.onabort = function () { fail(tx.error) }
      }
    })
    msg.textContent = "You're signed out, and your files are removed from this browser."
  } catch (e) {
    msg.textContent = "You're signed out, but some files could not be removed. Clear this site's data in your browser settings."
  }
})()
</script>`,
  )
}


async function handleAdmin(request: Request, env: Env, session: Session): Promise<Response> {
  const kv = env.USERS
  let notice: { kind: 'ok' | 'err'; html: string } | undefined
  let status = 200
  let confirmDelete: string | undefined
  let deleted: string | undefined

  if (request.method === 'POST' && kv) {
    // Only accept forms posted from this site.
    const origin = request.headers.get('origin')
    if (origin && origin !== new URL(request.url).origin) return html('Forbidden', 403)
    const form = await request.formData()
    const action = String(form.get('action') ?? '')
    const name = String(form.get('username') ?? '').trim().toLowerCase()
    const password = String(form.get('password') ?? '')
    const existing = USERNAME_RE.test(name) ? await getUser(kv, name) : null

    if (!USERNAME_RE.test(name)) {
      notice = { kind: 'err', html: 'Usernames are 2 to 32 characters: lowercase letters, numbers, dot, dash or underscore.' }
    } else if (action === 'create') {
      if (name === env.AUTH_USER!.toLowerCase()) notice = { kind: 'err', html: 'That username is yours. Pick another one.' }
      else if (existing) notice = { kind: 'err', html: `There's already an account called <b>${esc(name)}</b>.` }
      else if (await kv.get(`former:${name}`)) notice = { kind: 'err', html: `<b>${esc(name)}</b> is an old username of <b>${esc((await kv.get(`former:${name}`))!)}</b>. Pick another one.` }
      else if (password.length < 8) notice = { kind: 'err', html: 'Passwords need at least 8 characters.' }
      else {
        await setPassword(kv, name, password)
        notice = { kind: 'ok', html: `Created <b>${esc(name)}</b>. Send them: username <code>${esc(name)}</code>, password <code>${esc(password)}</code>, at <a href="/login">${esc(new URL('/login', request.url).toString())}</a>` }
      }
    } else if (action === 'reset') {
      if (!existing) notice = { kind: 'err', html: `No account called <b>${esc(name)}</b>.` }
      else if (password.length < 8) notice = { kind: 'err', html: 'Passwords need at least 8 characters.' }
      else {
        await setPassword(kv, name, password, existing)
        notice = { kind: 'ok', html: `New password for <b>${esc(name)}</b>: <code>${esc(password)}</code>. They've been signed out everywhere.` }
      }
    } else if (action === 'clear-email') {
      if (!existing) notice = { kind: 'err', html: `No account called <b>${esc(name)}</b>.` }
      else {
        await setEmail(kv, existing, undefined)
        notice = { kind: 'ok', html: `Removed the email for <b>${esc(name)}</b>. They've been signed out, and will add and verify a new one at their next sign-in.` }
      }
    } else if (action === 'confirm-delete') {
      // Step 1: show what will be deleted and ask the admin to type the username.
      if (!existing) notice = { kind: 'err', html: `No account called <b>${esc(name)}</b>. It may already be deleted.` }
      else confirmDelete = name
    } else if (action === 'delete') {
      // Step 2: only delete when the typed username matches.
      const typed = String(form.get('confirm') ?? '').trim().toLowerCase()
      if (!existing) notice = { kind: 'err', html: `No account called <b>${esc(name)}</b>. It may already be deleted.` }
      else if (typed !== name) {
        confirmDelete = name
        notice = { kind: 'err', html: `The username you typed doesn't match <b>${esc(name)}</b>. Nothing was deleted.` }
      } else {
        // Scripts first, so a failure leaves the account in place and the admin can retry.
        if (env.CLOUD) await Promise.all([deleteUserScripts(env.CLOUD, name), deleteUserDictionary(env.CLOUD, name)])
        await deleteUser(kv, existing)
        deleted = name
        notice = { kind: 'ok', html: `Deleted <b>${esc(name)}</b>${env.CLOUD ? ' and their cloud scripts' : ''}. They've been signed out.` }
      }
    } else notice = { kind: 'err', html: 'Unknown action.' }
    if (notice?.kind === 'err') status = 400
  }

  // KV listings can lag a few seconds behind a delete, so leave out the account just deleted.
  const users = kv ? (await listUsers(kv)).filter((u) => u.name !== deleted) : []
  const usage = env.CLOUD ? await usageByUser(env.CLOUD).catch(() => undefined) : undefined
  return html(adminPage({ admin: session.name, users, usage, suggested: suggestPassword(), notice, kvMissing: !kv, confirmDelete, codesMissing: missingForCodes(env), adminEmail: env.ADMIN_EMAIL }), status)
}

const ACCOUNT_DONE: Record<string, string> = {
  rename: 'Your username is changed. Use it the next time you sign in.',
  password: 'Your password is changed. You stay signed in here; other computers and browsers need the new password.',
  email: 'Your new email is verified. Sign-in codes go there from now on.',
}

async function handleAccount(request: Request, env: Env, session: Session): Promise<Response> {
  const kv = env.USERS
  const url = new URL(request.url)
  const view: AccountView = { name: session.name, admin: session.admin, kvMissing: !kv, codesOn: emailCodesOn(env), email: session.admin ? env.ADMIN_EMAIL : undefined }
  const done = url.searchParams.get('done') ?? ''
  if (ACCOUNT_DONE[done]) {
    view.notice = { kind: 'ok', html: ACCOUNT_DONE[done] }
    view.form = done as AccountView['form']
  }
  if (session.admin || !kv) return html(accountPage(view))
  const rec = await getUser(kv, session.name)
  if (!rec) return Response.redirect(new URL('/login', url).toString(), 303)
  view.email = rec.email
  if (request.method !== 'POST') return html(accountPage(view))

  // Only accept forms posted from this site.
  const origin = request.headers.get('origin')
  if (origin && origin !== url.origin) return html('Forbidden', 403)
  const form = await request.formData()
  const action = String(form.get('action') ?? '')
  const current = String(form.get('current') ?? '')
  const fail = (form: AccountView['form'], msg: string, extra: Partial<AccountView> = {}) =>
    html(accountPage({ ...view, ...extra, form, notice: { kind: 'err', html: msg } }), 400)

  const signedIn = async (r: UserRecord, done: string) => {
    const s = { name: r.name, admin: false }
    return new Response(null, { status: 303, headers: signInHeaders(await makeSession(env, r.name, r.ver, session.mfa), s, r.formerNames, `/account?done=${done}`) })
  }

  // Every change here needs the current password, with the same limit on guesses as signing in.
  if (action !== 'rename' && action !== 'password' && action !== 'email') return fail('rename', 'Unknown action.')
  const attempt = await passwordTry(env, request, rec.name)
  const typed: Partial<AccountView> = { typedName: action === 'rename' ? String(form.get('username') ?? '') : undefined, typedEmail: action === 'email' ? String(form.get('email') ?? '') : undefined }
  if (attempt.waitMs) return fail(action, waitText(attempt.waitMs), typed)
  if (!(await checkPassword(rec, current))) {
    await slowDown()
    return fail(action, "That isn't your current password.", typed)
  }
  await attempt.ok()

  if (action === 'email') {
    if (!emailCodesOn(env)) return fail('email', "This site can't send email yet, so an address can't be verified.")
    const email = cleanEmail(form.get('email'))
    if (!email) return fail('email', "That doesn't look like an email address.", typed)
    const token = await startChallenge(env, { user: rec.name, ver: rec.ver, purpose: 'email' })
    const error = await sendCode(env, (await getChallenge(env, token))!, email)
    return error ? fail('email', error, typed) : toVerify(token)
  }

  if (action === 'rename') {
    const name = String(form.get('username') ?? '').trim().toLowerCase()
    if (name === rec.name) return fail('rename', `You're already called <b>${esc(name)}</b>.`, { typedName: name })
    // Taking back one of this account's own old names is fine.
    const own = rec.formerNames?.includes(name) && (await kv.get(`former:${name}`)) === rec.name
    const why = own && USERNAME_RE.test(name) ? null : await nameUnavailable(kv, name, env.AUTH_USER!)
    if (why) return fail('rename', why, { typedName: name })
    // Cloud scripts and dictionary first, so a failure leaves the account as it was.
    if (env.CLOUD) await Promise.all([renameUserScripts(env.CLOUD, rec.name, name), renameUserDictionary(env.CLOUD, rec.name, name)])
    return signedIn(await renameUser(kv, rec, name), 'rename')
  }

  const password = String(form.get('password') ?? '')
  if (password.length < 8) return fail('password', 'Passwords need at least 8 characters.')
  if (password !== String(form.get('confirm') ?? '')) return fail('password', 'The two new passwords are different.')
  // A new password gets a new "ver", which signs out every other session.
  return signedIn(await setPassword(kv, rec.name, password, rec), 'password')
}

function notAllowedPage(): string {
  return '<!doctype html><meta charset="utf-8"><link rel="icon" href="/favicon.ico" sizes="32x32"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><title>WP Screenwriter</title><body style="font:15px system-ui;padding:40px;max-width:520px">' +
    '<h2>Only the admin can open this page</h2><p><a href="/">Back to my scripts</a></p>'
}

const LANDING = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" href="/favicon.ico" sizes="32x32"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<title>WP Screenwriter · Write your screenplay in the browser</title>
<meta name="description" content="A free, fast screenwriting app in your browser. Industry-standard formatting, beat board, character colors, PDF, Fountain and Final Draft export. No sign-up needed.">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Courier+Prime:wght@400;700&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
:root{color-scheme:light dark;--bg:light-dark(#f4f2ee,#111214);--paper:light-dark(#fff,#1b1c20);--ink:light-dark(#17181b,#ecebe8);--muted:light-dark(#5f6168,#a1a3aa);--line:light-dark(#e2dfd8,#2a2c31);--accent:light-dark(#3e63dd,#7c98ff);--warn-bg:light-dark(#fff6dd,#2e2715);--warn:light-dark(#6b4e00,#f0cf7a)}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 Inter,ui-sans-serif,system-ui,sans-serif}
a{color:inherit}
header{display:flex;align-items:center;justify-content:space-between;max-width:1120px;margin:0 auto;padding:20px max(5vw,16px)}
.logo{font:700 18px "Courier Prime",monospace;letter-spacing:.04em}
.signin{font-size:14px;font-weight:500;text-decoration:none;padding:8px 14px;border-radius:9px;border:1px solid var(--line)}
.signin:hover{border-color:var(--accent);color:var(--accent)}
.hero{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.05fr);gap:48px;align-items:center;max-width:1120px;margin:0 auto;padding:32px max(5vw,16px) 56px}
h1{font:700 clamp(34px,5vw,52px)/1.05 Inter,sans-serif;letter-spacing:-.02em;margin:0 0 16px;text-wrap:balance}
.lede{font-size:17px;color:var(--muted);max-width:30em;margin:0 0 28px}
.cta{display:flex;flex-wrap:wrap;gap:12px;align-items:center}
.primary{display:inline-flex;align-items:center;height:50px;padding:0 24px;border-radius:11px;background:var(--accent);color:#fff;font-weight:600;text-decoration:none;font-size:16px}
.primary:hover{filter:brightness(1.08)}
.secondary{display:inline-flex;align-items:center;height:50px;padding:0 20px;border-radius:11px;border:1px solid var(--line);text-decoration:none;font-weight:500}
.note{margin-top:20px;background:var(--warn-bg);color:var(--warn);border-radius:10px;padding:12px 14px;font-size:14px;max-width:34em}
.page{background:var(--paper);border:1px solid var(--line);border-radius:6px;box-shadow:0 30px 60px -30px rgba(0,0,0,.35);padding:40px 34px 48px 52px;font:13px/1.25 "Courier Prime",monospace;transform:rotate(1deg)}
.page p{margin:0 0 13px}.sc{text-transform:uppercase}.ch{margin:0 0 0 38%!important}.pa{margin:0 0 0 28%!important}.dl{margin:0 18% 13px 18%!important}.tr{text-align:right}
.c1{color:#3e63dd}.c2{color:#f76b15;background:#fff1a6;border-radius:2px}
.features{max-width:1120px;margin:0 auto;padding:8px max(5vw,16px) 72px;display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:28px}
.features h3{font-size:15px;margin:0 0 4px}.features p{margin:0;color:var(--muted);font-size:14.5px}
footer{border-top:1px solid var(--line);color:var(--muted);font-size:13px;text-align:center;padding:24px}
@media(max-width:820px){.hero{grid-template-columns:1fr}.page{transform:none}}
</style></head><body>
<header><span class="logo">WP SCREENWRITER</span><a class="signin" href="/login">Sign in</a></header>
<section class="hero">
  <div>
    <h1>Write your screenplay. Right here, right now.</h1>
    <p class="lede">A fast, distraction-free screenwriting app with industry formatting, character colors, a beat board and one-click PDF, Fountain and Final Draft export. Free to use, no account needed.</p>
    <div class="cta"><a class="primary" href="/write">Start writing free</a><a class="secondary" href="/login">Sign in</a></div>
    <p class="note"><b>Heads up:</b> the free version saves your script only in this browser. Download it (PDF, Fountain or Final Draft) before you leave, and use Import to pick up where you left off.</p>
  </div>
  <div class="page" aria-hidden="true">
    <p class="tr">FADE IN:</p>
    <p class="sc">INT. LIGHTHOUSE KITCHEN - NIGHT</p>
    <p>Rain hammers the windows. <span class="c1">MAYA</span> (30s, soaked through) shoulders the door shut against the wind.</p>
    <p class="ch"><span class="c2">THEO</span></p>
    <p class="dl">You let the storm in.</p>
    <p class="ch"><span class="c1">MAYA</span></p>
    <p class="pa">(dripping)</p>
    <p class="dl">The storm let itself in. I just held the door.</p>
    <p class="tr">CUT TO:</p>
  </div>
</section>
<section class="features">
  <div><h3>Formatting that just works</h3><p>Enter and Tab move you through scene headings, action, characters and dialogue. Live page breaks, just like the printed page.</p></div>
  <div><h3>Color your cast</h3><p>Highlight any text, or give every character a color that follows their name through the script.</p></div>
  <div><h3>Outline visually</h3><p>A beat board of index cards by act, a stash for cut scenes, and notes for characters and locations.</p></div>
  <div><h3>Take it anywhere</h3><p>Export PDF, Fountain or Final Draft files. Import Final Draft and Fountain, or paste from other apps.</p></div>
</section>
<footer>WP Screenwriter · Your scripts stay in your browser unless you download or back them up.</footer>
</body></html>`
