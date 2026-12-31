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
 * Everyone also needs a code from an authenticator app (security.ts), which
 * they set up at their first sign-in. This needs no settings.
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
import { EMBED_HEAD } from './embed'
import { landingFooter } from './legal'
import { handleThesaurus } from './thesaurus'
import { handleWordHippo } from './wordhippo'
import {
  ADMIN_KEY, authenticatorUsers, backupCodesLeft, checkCode, checkNewCode, codesOn, copyAuthenticator, endStep, forgetDevices, getStep, hasAuthenticator, isTrusted, newBackupCodes, passwordTry,
  PENDING_SECONDS, removeAuthenticator, safeEqual, saveAuthenticator, sign, startStep, stepTry, TRUST_DAYS, trustDevice, trustedDevices, waitText, type Owner, type SecurityEnv, type Step,
} from './security'
import { qrSvg } from './qr'
import { USERNAME_RE, checkPassword, deleteUser, getUser, listUsers, nameUnavailable, renameUser, setPassword, signOutUser, suggestPassword, type KV, type UserRecord } from './users'

interface Env extends SecurityEnv {
  ASSETS: { fetch: (req: Request) => Promise<Response> }
  USERS?: KV
  CLOUD?: D1
}

interface Session {
  name: string
  admin: boolean
  /** Signed in with an authenticator code as well as the password. */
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
/** Holds the check between a correct password and the code. */
const PENDING_COOKIE = 'sw_pending'
/** Marks a browser someone chose to trust. Stays after signing out. */
const DEVICE_COOKIE = 'sw_device'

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
  // Sign-ins made without a code don't count where codes are on.
  if (mfa !== '1' && codesOn(env)) return null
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

const deviceCookie = (token: string) => `${DEVICE_COOKIE}=${token}; Path=/; Max-Age=${TRUST_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`

/** True for forms posted from another site. */
const fromElsewhere = (request: Request) => {
  const origin = request.headers.get('origin')
  return !!origin && origin !== new URL(request.url).origin
}

const slowDown = () => new Promise((r) => setTimeout(r, 800)) // makes guessing passwords slow

function landingPage(signedIn = false): string {
  // Signed-in visitors (who reach this from the app's Tools menu or the Home page's footer) get a link back to their scripts.
  const page = LANDING.replace('<!--footer-->', () => landingFooter())
  return signedIn ? page.replace(/href="\/login">Sign in</g, 'href="/">My scripts<') : page
}

/** SAMEORIGIN, not DENY: the app shows the account, admin and sign-in pages in its Account window. Other sites still can't frame them. */
const html = (body: string, status = 200, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'SAMEORIGIN', ...headers } })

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
#code{font:600 24px/1.2 "Courier Prime","Courier New",monospace;letter-spacing:.3em;text-align:center}.qr{display:block;width:200px;height:200px;margin:0 auto 14px;background:#fff;border-radius:10px;padding:10px}.qr svg{display:block;width:100%;height:100%}
.check{display:flex;gap:9px;align-items:flex-start;margin:16px 0 0;font-size:14px;font-weight:500;color:var(--ink);cursor:pointer}.check input{width:16px;height:16px;margin:3px 0 0;flex:none;accent-color:var(--accent)}.check small{display:block;font-size:12px;font-weight:400;color:var(--muted)}
.steps{margin:0 0 16px;padding-left:18px;font-size:13px;color:var(--muted)}.steps li{margin:4px 0}.key{font:14px/1.6 "Courier Prime","Courier New",monospace;color:var(--ink);overflow-wrap:anywhere;user-select:all}
details{font-size:13px;color:var(--muted);margin-bottom:6px}summary{cursor:pointer}.codes{display:grid;grid-template-columns:1fr 1fr;gap:6px 18px;margin:0;padding:14px 18px;border:1px solid var(--line);border-radius:9px;list-style:none;font:16px/1.4 "Courier Prime","Courier New",monospace;text-align:center}
a.go{display:grid;place-items:center;width:100%;margin-top:14px;height:44px;border-radius:9px;background:var(--accent);color:#fff;font-weight:600;text-decoration:none}button.plain{background:none;border:1px solid var(--line);color:var(--ink);margin-top:14px}
.note{text-align:center;margin-top:18px;padding-top:14px;border-top:1px solid var(--line);font-size:13px;color:var(--muted)}
.err{background:#e5484d1a;color:#e5484d;border-radius:8px;padding:8px 10px;font-size:13px;margin-bottom:6px}
</style>${EMBED_HEAD}</head><body>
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

const TRUST_BOX = `<label class="check"><input type="checkbox" name="trust" value="1"> <span>Trust this device for ${TRUST_DAYS} days<small>You'll only need your password here. Don't use this on a shared computer.</small></span></label>`

/** Step two of signing in: a code, or first adding an authenticator. */
function stepPage(c: Step, name: string, error = ''): string {
  const back = c.purpose === 'move' ? '<a class="alt" href="/account">← Back to account settings</a>' : '<a class="alt" href="/login">← Sign in as someone else</a>'
  if (c.purpose === 'login')
    return cardPage(
      'Enter your code',
      `<form method="post" action="/verify">
<h1>Enter your code</h1><p>Open your authenticator app and enter the 6-digit code for <b>WP Screenwriter</b>.</p>
${errorBox(error)}
<label for="code">Code</label><input id="code" name="code" autocomplete="one-time-code" autocapitalize="none" spellcheck="false" maxlength="12" autofocus required>
${TRUST_BOX}
<button type="submit">Continue</button>
<div class="note">Lost your phone? Enter one of your backup codes instead. No backup codes either? ${name === '' ? 'Change <code>AUTH_PASSWORD</code> in Cloudflare and redeploy, then set up a new app here.' : 'Ask the admin to reset your authenticator.'}</div>
${back}</form>`,
    )
  const label = encodeURIComponent(`WP Screenwriter:${name || 'admin'}`)
  const uri = `otpauth://totp/${label}?secret=${c.secret}&issuer=WP%20Screenwriter&algorithm=SHA1&digits=6&period=30`
  return cardPage(
    'Set up your authenticator',
    `<form method="post" action="/verify">
<h1>${c.purpose === 'move' ? 'Set up your new phone' : 'Add an authenticator'}</h1><p>${c.purpose === 'move' ? 'Your old one keeps working until you finish here.' : 'Signing in now takes your password and a code from an app on your phone. You set this up once.'}</p>
<ol class="steps"><li>On your phone, open an authenticator app, such as Google Authenticator, Microsoft Authenticator or your password manager.</li><li>Choose to add an account, and scan this.</li><li>Enter the 6-digit code it shows.</li></ol>
<div class="qr" role="img" aria-label="QR code to scan with your authenticator app">${qrSvg(uri)}</div>
<details><summary>Can't scan it?</summary><p style="margin:8px 0 0">On this phone, <a href="${esc(uri)}">open it in your app</a>. Or type this key into the app:<br><span class="key">${c.secret!.replace(/(.{4})(?=.)/g, '$1 ')}</span></p></details>
${errorBox(error)}
<label for="code">Code</label><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7" title="The 6 digits from the app" required>
${c.purpose === 'move' ? '' : TRUST_BOX}
<button type="submit">Continue</button>${back}</form>`,
  )
}

/** Shows new backup codes, the only time they can be seen. */
function backupPage(codes: string[], next: string): string {
  return cardPage(
    'Save your backup codes',
    `<h1>Save your backup codes</h1><p>If you lose your phone, each of these signs you in once in place of the app's code. Keep them somewhere safe, but not only on that phone. They won't be shown again.</p>
<ul class="codes" id="codes">${codes.map((c) => `<li>${c}</li>`).join('')}</ul>
<button class="plain" id="save" type="button">Download as a text file</button>
<a class="go" href="${next}">I saved them, continue</a>
<script>
document.getElementById('save').onclick = function () {
  var text = 'WP Screenwriter backup codes\\nEach one works once.\\n\\n' + Array.from(document.querySelectorAll('#codes li'), function (l) { return l.textContent }).join('\\n') + '\\n'
  var a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
  a.download = 'wp-screenwriter-backup-codes.txt'
  a.click()
}
</script>`,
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
      if (s && form.get('remove') === '1') {
        // For shared computers, so this one stops being trusted too.
        const device = readCookie(request.headers.get('cookie'), DEVICE_COOKIE)
        if (device && codesOn(env)) await forgetDevices(env, s.admin ? ADMIN_KEY : s.name, device)
        return new Response(removeFilesPage(s), { headers: h })
      }
    }
    h.set('location', '/login')
    return new Response(null, { status: 303, headers: h })
  }

  if (url.pathname === '/login') {
    const codes = codesOn(env)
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
        if (codes) return startSecondStep(request, env, admin ? null : rec)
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

/** Whose authenticator to use. rec is null for the admin. */
const ownerOf = async (env: Env, rec: UserRecord | null): Promise<Owner> => (rec ? { key: rec.name, bound: '' } : { key: ADMIN_KEY, bound: await adminVer(env) })

/** The password was right: let a trusted device in, ask for a code, or set up an authenticator if there isn't one. */
async function startSecondStep(request: Request, env: Env, rec: UserRecord | null): Promise<Response> {
  const owner = await ownerOf(env, rec)
  const ver = rec ? rec.ver : owner.bound
  const purpose = (await hasAuthenticator(env, owner)) ? 'login' : 'setup'
  if (purpose === 'login' && (await isTrusted(env, owner.key, ver, readCookie(request.headers.get('cookie'), DEVICE_COOKIE)))) return finishSignIn(env, rec, true)
  return toVerify(await startStep(env, { user: owner.key, ver, purpose }))
}

/** Step two at /verify. */
async function handleVerify(request: Request, env: Env): Promise<Response> {
  const cookies = request.headers.get('cookie')
  const c = await getStep(env, readCookie(cookies, PENDING_COOKIE))
  const startOver = (error: string, status = 400) => html(loginPage(error, codesOn(env)), status, { 'set-cookie': pendingCookie('', 0) })
  if (!c) return request.method === 'POST' ? startOver('That took too long. Sign in again.') : startOver('', 200)
  const admin = c.user === ADMIN_KEY
  const rec = admin ? null : env.USERS ? await getUser(env.USERS, c.user) : null
  // The password must still be the one this began with.
  if (admin ? !(await safeEqual(c.ver, await adminVer(env))) : rec?.ver !== c.ver) return startOver('Your account changed. Sign in again.')
  const page = (error = '', status = 200) => html(stepPage(c, admin ? '' : c.user, error), status)
  if (request.method !== 'POST') return page()
  if (fromElsewhere(request)) return html('Forbidden', 403)

  const owner = await ownerOf(env, rec)
  const form = await request.formData()
  const typed = String(form.get('code') ?? '').slice(0, 40)
  const signIn = async () => {
    const res = await finishSignIn(env, rec, true)
    if (form.get('trust') === '1') res.headers.append('set-cookie', deviceCookie(await trustDevice(env, c.user, c.ver, readCookie(cookies, DEVICE_COOKIE))))
    return res
  }
  if (c.purpose === 'move') {
    // Switching phones also needs the session that asked for it.
    const session = await getSession(env, cookies)
    if (!session || session.admin !== admin || (!admin && session.name !== c.user)) return startOver('Sign in again.')
  }
  if (c.purpose === 'login') {
    if (!(await stepTry(env, c))) return startOver('Too many wrong codes. Sign in again.')
    const { ok, waitMs } = await checkCode(env, owner, typed)
    if (waitMs) return page(waitText(waitMs), 429)
    if (!ok) {
      await slowDown()
      return page("That code isn't right, or it was already used. Wait for the app to show a new one, then try again.", 401)
    }
    return (await endStep(env, c)) ? signIn() : startOver('Sign in again.')
  }

  const step = await checkNewCode(c, typed)
  if (!step) return page("That code doesn't match. Check that you scanned this QR code and that your phone sets its time automatically, then enter the newest code.", 401)
  if (!(await endStep(env, c)) || !(await saveAuthenticator(env, owner, c, step))) return startOver('An authenticator is already set up for this account. Sign in again to use it.')
  const codes = await newBackupCodes(env, owner)
  if (c.purpose === 'move') {
    await forgetDevices(env, c.user)
    return html(backupPage(codes, '/account?done=move'), 200, { 'set-cookie': pendingCookie('', 0) })
  }
  const { headers } = await signIn()
  headers.delete('location')
  headers.set('content-type', 'text/html; charset=utf-8')
  headers.set('cache-control', 'no-store')
  headers.set('x-frame-options', 'DENY')
  return new Response(backupPage(codes, '/'), { headers })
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
    } else if (action === 'reset-authenticator') {
      if (!existing) notice = { kind: 'err', html: `No account called <b>${esc(name)}</b>.` }
      else if (env.CLOUD) {
        await removeAuthenticator(env.CLOUD, name)
        await signOutUser(kv, existing)
        notice = { kind: 'ok', html: `Reset the authenticator for <b>${esc(name)}</b>. They've been signed out, and will set up a new one at their next sign-in.` }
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
        if (env.CLOUD) await Promise.all([deleteUserScripts(env.CLOUD, name), deleteUserDictionary(env.CLOUD, name), removeAuthenticator(env.CLOUD, name)])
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
  return html(adminPage({ admin: session.name, users, usage, suggested: suggestPassword(), notice, kvMissing: !kv, confirmDelete, authenticators: env.CLOUD ? await authenticatorUsers(env.CLOUD) : undefined }), status)
}

const ACCOUNT_DONE: Record<string, string> = {
  rename: 'Your username is changed. Use it the next time you sign in.',
  password: 'Your password is changed. You stay signed in here; other computers and browsers need the new password.',
  move: 'Your new authenticator is set up. The old one no longer works, and no devices are trusted.',
  forget: 'No devices are trusted now. Each one needs a code at its next sign-in.',
}

async function handleAccount(request: Request, env: Env, session: Session): Promise<Response> {
  const kv = env.USERS
  const url = new URL(request.url)
  const view: AccountView = { name: session.name, admin: session.admin, kvMissing: !kv }
  const done = url.searchParams.get('done') ?? ''
  if (ACCOUNT_DONE[done]) {
    view.notice = { kind: 'ok', html: ACCOUNT_DONE[done] }
    view.form = (done === 'move' || done === 'forget' ? 'authenticator' : done) as AccountView['form']
  }
  const rec = session.admin || !kv ? null : await getUser(kv, session.name)
  if (!session.admin && kv && !rec) return Response.redirect(new URL('/login', url).toString(), 303)
  const owner = await ownerOf(env, rec)
  if (codesOn(env) && (session.admin || rec)) {
    view.backupsLeft = await backupCodesLeft(env, owner)
    view.trusted = await trustedDevices(env, owner.key, rec ? rec.ver : owner.bound)
  }
  if (request.method !== 'POST' || (!session.admin && !rec)) return html(accountPage(view))

  // Only accept forms posted from this site.
  if (fromElsewhere(request)) return html('Forbidden', 403)
  const form = await request.formData()
  const action = String(form.get('action') ?? '')
  const current = String(form.get('current') ?? '')
  const fail = (form: AccountView['form'], msg: string, extra: Partial<AccountView> = {}) =>
    html(accountPage({ ...view, ...extra, form, notice: { kind: 'err', html: msg } }), 400)

  // Only makes things safer, so it doesn't ask for the password.
  if (action === 'forget' && codesOn(env)) {
    await forgetDevices(env, owner.key)
    return new Response(null, { status: 303, headers: { location: '/account?done=forget' } })
  }

  const forCodes = (action === 'backup' || action === 'move') && codesOn(env)
  if (!forCodes && (!rec || (action !== 'rename' && action !== 'password'))) return fail('authenticator', 'Unknown action.')
  const section = forCodes ? 'authenticator' : (action as 'rename' | 'password')
  const typed: Partial<AccountView> = { typedName: action === 'rename' ? String(form.get('username') ?? '') : undefined }
  // Every change here needs the current password, with the same limit on guesses as signing in.
  const attempt = await passwordTry(env, request, session.name.toLowerCase())
  if (attempt.waitMs) return fail(section, waitText(attempt.waitMs), typed)
  if (!(rec ? await checkPassword(rec, current) : await safeEqual(current, env.AUTH_PASSWORD!))) {
    await slowDown()
    return fail(section, "That isn't your current password.", typed)
  }
  await attempt.ok()

  if (forCodes) {
    const { ok, waitMs } = await checkCode(env, owner, String(form.get('code') ?? '').slice(0, 40))
    if (waitMs) return fail(section, waitText(waitMs))
    if (!ok) {
      await slowDown()
      return fail(section, "That code isn't right, or it was already used. Wait for the app to show a new one, then try again.")
    }
    if (action === 'backup') return html(backupPage(await newBackupCodes(env, owner), '/account'))
    return toVerify(await startStep(env, { user: owner.key, ver: rec ? rec.ver : owner.bound, purpose: 'move' }))
  }
  if (!rec || !kv) return html(accountPage(view)) // only accounts get this far

  const signedIn = async (r: UserRecord, done: string) => {
    const s = { name: r.name, admin: false }
    return new Response(null, { status: 303, headers: signInHeaders(await makeSession(env, r.name, r.ver, session.mfa), s, r.formerNames, `/account?done=${done}`) })
  }

  if (action === 'rename') {
    const name = String(form.get('username') ?? '').trim().toLowerCase()
    if (name === rec.name) return fail('rename', `You're already called <b>${esc(name)}</b>.`, { typedName: name })
    // Taking back one of this account's own old names is fine.
    const own = rec.formerNames?.includes(name) && (await kv.get(`former:${name}`)) === rec.name
    const why = own && USERNAME_RE.test(name) ? null : await nameUnavailable(kv, name, env.AUTH_USER!)
    if (why) return fail('rename', why, { typedName: name })
    // Cloud scripts and dictionary first, so a failure leaves the account as it was.
    if (env.CLOUD) await Promise.all([renameUserScripts(env.CLOUD, rec.name, name), renameUserDictionary(env.CLOUD, rec.name, name), copyAuthenticator(env.CLOUD, rec.name, name)])
    const renamed = await renameUser(kv, rec, name)
    if (env.CLOUD) await removeAuthenticator(env.CLOUD, rec.name)
    return signedIn(renamed, 'rename')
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
<!--footer-->
</body></html>`
