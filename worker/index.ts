/**
 * Login gate for the Screenwriter app on Cloudflare Workers.
 *
 * Every request passes through here first. Without a valid session cookie the
 * visitor gets the login page; with one, the static app is served from ASSETS.
 *
 * Credentials live in Cloudflare secrets, never in this repo:
 *   AUTH_USER      the username
 *   AUTH_PASSWORD  the password
 * Changing either one signs everybody out.
 */

interface Env {
  ASSETS: { fetch: (req: Request) => Promise<Response> }
  AUTH_USER?: string
  AUTH_PASSWORD?: string
}

const COOKIE = 'sw_session'
const SESSION_DAYS = 30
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

const secretOf = (env: Env) => `${env.AUTH_USER}\u0000${env.AUTH_PASSWORD}`

async function makeSession(env: Env): Promise<string> {
  const exp = String(Date.now() + SESSION_DAYS * 86_400_000)
  return `${exp}.${await hmac(secretOf(env), exp)}`
}

async function validSession(env: Env, cookieHeader: string | null): Promise<boolean> {
  const value = cookieHeader
    ?.split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1)
  if (!value) return false
  const [exp, sig] = value.split('.')
  if (!exp || !sig || Number(exp) < Date.now()) return false
  return safeEqual(sig, await hmac(secretOf(env), exp))
}

const html = (body: string, status = 200, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers } })

function loginPage(error = ''): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sign in · Screenwriter</title>
<style>
:root{color-scheme:light dark;--bg:light-dark(#eef0f3,#121316);--card:light-dark(#fff,#1a1b1f);--ink:light-dark(#1d1f23,#e6e7ea);--muted:light-dark(#6b7079,#9b9fa8);--line:light-dark(#e3e5e8,#2b2d33);--accent:light-dark(#3e63dd,#7c98ff)}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--ink);font:15px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:16px}
form{width:100%;max-width:360px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:32px 28px;box-shadow:0 10px 30px rgba(0,0,0,.08)}
h1{font:700 22px/1.2 "Courier Prime","Courier New",monospace;margin:0 0 4px;letter-spacing:.02em}p{margin:0 0 22px;color:var(--muted);font-size:13px}
label{display:block;font-size:12px;font-weight:600;color:var(--muted);margin:14px 0 6px}
input{width:100%;font:16px/1.3 inherit;padding:10px 12px;border-radius:9px;border:1px solid var(--line);background:transparent;color:var(--ink);outline:none}input:focus{border-color:var(--accent)}
button{width:100%;margin-top:22px;height:44px;border:0;border-radius:9px;background:var(--accent);color:#fff;font:600 15px inherit;cursor:pointer}
.err{background:#e5484d1a;color:#e5484d;border-radius:8px;padding:8px 10px;font-size:13px;margin-bottom:6px}
</style></head><body>
<form method="post" action="/login">
<h1>SCREENWRITER</h1><p>Sign in to keep writing.</p>
${error ? `<div class="err">${error}</div>` : ''}
<label for="u">Username</label><input id="u" name="username" autocomplete="username" autofocus required>
<label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required>
<button type="submit">Sign in</button>
</form></body></html>`
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)

    if (!env.AUTH_USER || !env.AUTH_PASSWORD) {
      return html(
        '<!doctype html><meta charset="utf-8"><title>Screenwriter</title><body style="font:15px system-ui;padding:40px;max-width:520px">' +
          '<h2>Login is not set up yet</h2><p>Add the secrets <code>AUTH_USER</code> and <code>AUTH_PASSWORD</code> to this Worker in the Cloudflare dashboard ' +
          '(Settings &gt; Variables and Secrets), then reload.</p>',
        503,
      )
    }

    if (url.pathname === '/logout') {
      return new Response(null, { status: 303, headers: { location: '/login', 'set-cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` } })
    }

    if (url.pathname === '/login') {
      if (request.method === 'POST') {
        const form = await request.formData()
        const user = String(form.get('username') ?? '')
        const pass = String(form.get('password') ?? '')
        const ok = (await safeEqual(user, env.AUTH_USER)) && (await safeEqual(pass, env.AUTH_PASSWORD))
        if (!ok) {
          await new Promise((r) => setTimeout(r, 800)) // slow down guessing
          return html(loginPage('That username and password do not match.'), 401)
        }
        return new Response(null, {
          status: 303,
          headers: {
            location: '/',
            'set-cookie': `${COOKIE}=${await makeSession(env)}; Path=/; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`,
          },
        })
      }
      if (await validSession(env, request.headers.get('cookie'))) return Response.redirect(new URL('/', url).toString(), 303)
      return html(loginPage())
    }

    if (!(await validSession(env, request.headers.get('cookie')))) {
      return Response.redirect(new URL('/login', url).toString(), 303)
    }

    const res = await env.ASSETS.fetch(request)
    const out = new Response(res.body, res)
    out.headers.set('cache-control', 'private, no-cache')
    return out
  },
}
