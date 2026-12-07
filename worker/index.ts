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

function landingPage(signedIn = false): string {
  // Signed-in visitors (who reach this from the app's Tools menu) get a link back to their scripts.
  return signedIn ? LANDING.replace(/href="\/login">Sign in</g, 'href="/">My scripts<') : LANDING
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
.alt{display:block;text-align:center;margin-top:14px;font-size:13px;color:var(--muted);text-decoration:none}.alt:hover{color:var(--accent)}
.err{background:#e5484d1a;color:#e5484d;border-radius:8px;padding:8px 10px;font-size:13px;margin-bottom:6px}
</style></head><body>
<form method="post" action="/login">
<h1>SCREENWRITER</h1><p>Sign in to keep writing.</p>
${error ? `<div class="err">${error}</div>` : ''}
<label for="u">Username</label><input id="u" name="username" autocomplete="username" autofocus required>
<label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required>
<button type="submit">Sign in</button>
<a class="alt" href="/">← Back</a>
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

    const signedIn = await validSession(env, request.headers.get('cookie'))

    // Public: the landing page, the free version at /write, and the app's static files.
    if (url.pathname === '/' && !signedIn) return html(landingPage())
    if (url.pathname === '/home' || url.pathname === '/home/') return html(landingPage(signedIn))
    if (url.pathname === '/write/') return Response.redirect(new URL('/write', url).toString(), 301)
    const isPublic = url.pathname === '/write' || url.pathname.startsWith('/assets/') || url.pathname === '/favicon.ico'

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

const LANDING = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Screenwriter · Write your screenplay in the browser</title>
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
<header><span class="logo">SCREENWRITER</span><a class="signin" href="/login">Sign in</a></header>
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
<footer>Screenwriter · Your scripts stay in your browser unless you download or back them up.</footer>
</body></html>`
