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
 * Changing either one signs everybody out.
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
import { USERNAME_RE, checkPassword, deleteUser, getUser, listUsers, nameUnavailable, renameUser, setPassword, suggestPassword, type KV, type UserRecord } from './users'

interface Env {
  ASSETS: { fetch: (req: Request) => Promise<Response> }
  AUTH_USER?: string
  AUTH_PASSWORD?: string
  USERS?: KV
  CLOUD?: D1
}

interface Session {
  name: string
  admin: boolean
}

const COOKIE = 'sw_session'
/**
 * Readable by the app (not HttpOnly): "<name>:a" for the admin, "<name>:u" for others, then
 * ":<old>+<old>" if the account was renamed. Used only to keep each person's scripts apart in
 * the browser, and to move them over after a rename.
 */
const ME_COOKIE = 'sw_me'
const SESSION_DAYS = 30
const ADMIN_VER = 'admin'
const enc = new TextEncoder()

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data))
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Compare two strings without leaking where they differ. */
async function safeEqual(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))])
  const x = new Uint8Array(ha)
  const y = new Uint8Array(hb)
  let diff = 0
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i]
  return diff === 0
}

/**
 * Set at build time by scripts/build-pages-worker.mjs to the branch Cloudflare Pages is building.
 * Undefined in other builds (wrangler deploy, local dev).
 */
declare const __PAGES_BRANCH__: string | undefined
const PAGES_BRANCH = typeof __PAGES_BRANCH__ === 'string' ? __PAGES_BRANCH__ : ''
/**
 * Preview builds (any Pages branch except main) get a made-up test login when the Preview
 * environment has no AUTH_USER/AUTH_PASSWORD secrets. These are not secret: they are shown on the
 * preview login page. Previews have no USERS or CLOUD bindings by default, so they hold no real data.
 * Production never uses this: it is built from main and has its own secrets.
 */
const PREVIEW_LOGIN = PAGES_BRANCH && PAGES_BRANCH !== 'main' ? { user: 'preview', password: 'draft-scene-42' } : null

function withPreviewLogin(env: Env): Env {
  if ((env.AUTH_USER && env.AUTH_PASSWORD) || !PREVIEW_LOGIN) return env
  return { ...env, AUTH_USER: PREVIEW_LOGIN.user, AUTH_PASSWORD: PREVIEW_LOGIN.password }
}

const secretOf = (env: Env) => `${env.AUTH_USER}\u0000${env.AUTH_PASSWORD}`

/** Cookie value "<name>.<exp>.<ver>.<sig>". ver is "admin" for the admin, or the account's current ver. */
async function makeSession(env: Env, name: string, ver: string): Promise<string> {
  const exp = String(Date.now() + SESSION_DAYS * 86_400_000)
  const body = `${name}.${exp}.${ver}`
  return `${body}.${await hmac(secretOf(env), body)}`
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
  if (parts.length < 4) return null
  const sig = parts.pop()!
  const ver = parts.pop()!
  const exp = parts.pop()!
  const name = parts.join('.')
  if (!name || Number(exp) < Date.now()) return null
  if (!(await safeEqual(sig, await hmac(secretOf(env), `${name}.${exp}.${ver}`)))) return null
  if (ver === ADMIN_VER) return name === env.AUTH_USER ? { name, admin: true } : null
  // Another account: it must still exist and not have had its password reset since.
  if (!env.USERS) return null
  const rec = await getUser(env.USERS, name)
  return rec && rec.ver === ver ? { name, admin: false } : null
}

function signInHeaders(sessionValue: string, s: Session, former: string[] = [], location = '/'): Headers {
  const h = new Headers({ location })
  const me = `${s.name}:${s.admin ? 'a' : 'u'}${former.length ? `:${former.join('+')}` : ''}`
  h.append('set-cookie', `${COOKIE}=${sessionValue}; Path=/; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`)
  h.append('set-cookie', `${ME_COOKIE}=${me}; Path=/; Max-Age=${SESSION_DAYS * 86400}; Secure; SameSite=Lax`)
  return h
}

const slowDown = () => new Promise((r) => setTimeout(r, 800)) // makes guessing passwords slow

function landingPage(signedIn = false): string {
  // Signed-in visitors (who reach this from the app's Tools menu) get a link back to their scripts.
  return signedIn ? LANDING.replace(/href="\/login">Sign in</g, 'href="/">My scripts<') : LANDING
}

const html = (body: string, status = 200, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers } })

function loginPage(error = ''): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" href="/favicon.ico" sizes="32x32"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<title>Sign in · WP Screenwriter</title>
<style>
:root{color-scheme:light dark;--bg:light-dark(#eef0f3,#121316);--card:light-dark(#fff,#1a1b1f);--ink:light-dark(#1d1f23,#e6e7ea);--muted:light-dark(#6b7079,#9b9fa8);--line:light-dark(#e3e5e8,#2b2d33);--accent:light-dark(#3e63dd,#7c98ff)}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--ink);font:15px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:16px}
form{width:100%;max-width:360px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:32px 28px;box-shadow:0 10px 30px rgba(0,0,0,.08)}
h1{font:700 22px/1.2 "Courier Prime","Courier New",monospace;margin:0 0 4px;letter-spacing:.02em}p{margin:0 0 22px;color:var(--muted);font-size:13px}
label{display:block;font-size:12px;font-weight:600;color:var(--muted);margin:14px 0 6px}
input{width:100%;font:16px/1.3 inherit;padding:10px 12px;border-radius:9px;border:1px solid var(--line);background:transparent;color:var(--ink);outline:none}input:focus{border-color:var(--accent)}
button{width:100%;margin-top:22px;height:44px;border:0;border-radius:9px;background:var(--accent);color:#fff;font:600 15px inherit;cursor:pointer}
.alt{display:block;text-align:center;margin-top:14px;font-size:13px;color:var(--muted);text-decoration:none}.alt:hover{color:var(--accent)}
.note{text-align:center;margin-top:18px;padding-top:14px;border-top:1px solid var(--line);font-size:13px;color:var(--muted)}
.err{background:#e5484d1a;color:#e5484d;border-radius:8px;padding:8px 10px;font-size:13px;margin-bottom:6px}
</style></head><body>
<form method="post" action="/login">
<h1>WP SCREENWRITER</h1><p>Sign in to keep writing.</p>
${error ? `<div class="err">${error}</div>` : ''}
<label for="u">Username</label><input id="u" name="username" autocomplete="username" autofocus required>
<label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required>
<button type="submit">Sign in</button>
<div class="note">For a free account, contact the admin.</div>${
  PREVIEW_LOGIN ? `<div class="note">Preview site (${esc(PAGES_BRANCH)}). Test login: <b>${PREVIEW_LOGIN.user}</b> / <b>${PREVIEW_LOGIN.password}</b></div>` : ''
}
<a class="alt" href="/">← Back</a>
</form></body></html>`
}

export default {
  async fetch(request: Request, rawEnv: Env): Promise<Response> {
    const env = withPreviewLogin(rawEnv)
    const url = new URL(request.url)

    if (!env.AUTH_USER || !env.AUTH_PASSWORD) {
      return html(
        '<!doctype html><meta charset="utf-8"><link rel="icon" href="/favicon.ico" sizes="32x32"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><title>WP Screenwriter</title><body style="font:15px system-ui;padding:40px;max-width:520px">' +
          '<h2>Login is not set up yet</h2><p>Add the secrets <code>AUTH_USER</code> and <code>AUTH_PASSWORD</code> to this Worker in the Cloudflare dashboard ' +
          '(Settings &gt; Variables and Secrets), then reload.</p>',
        503,
      )
    }

    if (url.pathname === '/logout') {
      const h = new Headers({ location: '/login' })
      h.append('set-cookie', `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`)
      h.append('set-cookie', `${ME_COOKIE}=; Path=/; Max-Age=0; Secure; SameSite=Lax`)
      return new Response(null, { status: 303, headers: h })
    }

    if (url.pathname === '/login') {
      if (request.method === 'POST') {
        const form = await request.formData()
        const user = String(form.get('username') ?? '').trim().toLowerCase()
        const pass = String(form.get('password') ?? '')
        if ((await safeEqual(user, env.AUTH_USER.toLowerCase())) && (await safeEqual(pass, env.AUTH_PASSWORD))) {
          const s = { name: env.AUTH_USER, admin: true }
          return new Response(null, { status: 303, headers: signInHeaders(await makeSession(env, s.name, ADMIN_VER), s) })
        }
        const rec = env.USERS && USERNAME_RE.test(user) ? await getUser(env.USERS, user) : null
        if (rec && (await checkPassword(rec, pass))) {
          rec.lastLogin = Date.now()
          await env.USERS!.put(`user:${rec.name}`, JSON.stringify(rec))
          const s = { name: rec.name, admin: false }
          return new Response(null, { status: 303, headers: signInHeaders(await makeSession(env, s.name, rec.ver), s, rec.formerNames) })
        }
        await slowDown()
        return html(loginPage('That username and password do not match.'), 401)
      }
      if (await getSession(env, request.headers.get('cookie'))) return Response.redirect(new URL('/', url).toString(), 303)
      return html(loginPage())
    }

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
  },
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
  return html(adminPage({ admin: session.name, users, usage, suggested: suggestPassword(), notice, kvMissing: !kv, confirmDelete }), status)
}

const ACCOUNT_DONE: Record<string, string> = {
  rename: 'Your username is changed. Use it the next time you sign in.',
  password: 'Your password is changed. You stay signed in here; other computers and browsers need the new password.',
}

async function handleAccount(request: Request, env: Env, session: Session): Promise<Response> {
  const kv = env.USERS
  const url = new URL(request.url)
  const view: AccountView = { name: session.name, admin: session.admin, kvMissing: !kv }
  const done = url.searchParams.get('done') ?? ''
  if (ACCOUNT_DONE[done]) {
    view.notice = { kind: 'ok', html: ACCOUNT_DONE[done] }
    view.form = done as AccountView['form']
  }
  if (request.method !== 'POST' || session.admin || !kv) return html(accountPage(view))

  // Only accept forms posted from this site.
  const origin = request.headers.get('origin')
  if (origin && origin !== url.origin) return html('Forbidden', 403)
  const form = await request.formData()
  const action = String(form.get('action') ?? '')
  const current = String(form.get('current') ?? '')
  const fail = (form: AccountView['form'], msg: string, extra: Partial<AccountView> = {}) =>
    html(accountPage({ ...view, ...extra, form, notice: { kind: 'err', html: msg } }), 400)

  const rec = await getUser(kv, session.name)
  if (!rec) return Response.redirect(new URL('/login', url).toString(), 303)
  const signedIn = async (r: UserRecord, done: string) => {
    const s = { name: r.name, admin: false }
    return new Response(null, { status: 303, headers: signInHeaders(await makeSession(env, r.name, r.ver), s, r.formerNames, `/account?done=${done}`) })
  }

  if (action === 'rename') {
    const name = String(form.get('username') ?? '').trim().toLowerCase()
    if (!(await checkPassword(rec, current))) {
      await slowDown()
      return fail('rename', "That isn't your current password.", { typedName: name })
    }
    if (name === rec.name) return fail('rename', `You're already called <b>${esc(name)}</b>.`, { typedName: name })
    // Taking back one of this account's own old names is fine.
    const own = rec.formerNames?.includes(name) && (await kv.get(`former:${name}`)) === rec.name
    const why = own && USERNAME_RE.test(name) ? null : await nameUnavailable(kv, name, env.AUTH_USER!)
    if (why) return fail('rename', why, { typedName: name })
    // Cloud scripts and dictionary first, so a failure leaves the account as it was.
    if (env.CLOUD) await Promise.all([renameUserScripts(env.CLOUD, rec.name, name), renameUserDictionary(env.CLOUD, rec.name, name)])
    return signedIn(await renameUser(kv, rec, name), 'rename')
  }

  if (action === 'password') {
    const password = String(form.get('password') ?? '')
    if (!(await checkPassword(rec, current))) {
      await slowDown()
      return fail('password', "That isn't your current password.")
    }
    if (password.length < 8) return fail('password', 'Passwords need at least 8 characters.')
    if (password !== String(form.get('confirm') ?? '')) return fail('password', 'The two new passwords are different.')
    // A new password gets a new "ver", which signs out every other session.
    return signedIn(await setPassword(kv, rec.name, password, rec), 'password')
  }

  return fail('rename', 'Unknown action.')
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
