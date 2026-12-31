/** The account page at /account, where signed-in people change their own username and password. */
import { esc } from './admin'

export interface AccountView {
  name: string
  admin: boolean
  notice?: { kind: 'ok' | 'err'; html: string }
  /** Which form the notice belongs to, so an error shows next to the right one. */
  form?: 'rename' | 'password' | 'email'
  /** What the person typed as their new username, kept after an error. */
  typedName?: string
  typedEmail?: string
  kvMissing?: boolean
  /** Sign-in codes by email are on. */
  codesOn?: boolean
  /** The verified address (for the admin, the one set in Cloudflare). */
  email?: string
}

export function accountPage(v: AccountView): string {
  const notice = (form: AccountView['form']) => (v.notice && v.form === form ? `<div class="notice ${v.notice.kind}" role="status">${v.notice.html}</div>` : '')
  const n = esc(v.name)

  const body = v.admin
    ? `<section class="card"><h2>Your sign-in</h2>
<p>You're the admin, <b>${n}</b>. The admin username and password are kept in Cloudflare, not on this site, so they can't be changed here.</p>
<p class="muted">To change them, open this site's Worker in the Cloudflare dashboard, go to Settings &gt; Variables and Secrets, and edit <code>AUTH_USER</code> or <code>AUTH_PASSWORD</code>. Changing either one signs you out everywhere.</p>
<p class="muted">${v.codesOn ? `Sign-in codes go to <b>${esc(v.email ?? '')}</b>. To change that, edit <code>ADMIN_EMAIL</code> in the same place.` : 'Sign-in codes by email are off. <a href="/admin">Manage accounts</a> shows what is missing.'}</p>
</section>`
    : v.kvMissing
      ? `<div class="notice err">Account storage isn't connected yet, so accounts can't be changed. Ask the admin to add the <code>USERS</code> KV binding.</div>`
      : `<section class="card" id="username"><h2>Username</h2>
<p class="muted">You sign in as <b>${n}</b>. Your scripts, cloud saves and dictionary move to the new name. Your other computers and browsers will need to sign in again with it.</p>
${notice('rename')}
<form method="post" autocomplete="off">
  <input type="hidden" name="action" value="rename">
  <label for="nu">New username</label>
  <input id="nu" name="username" required autocapitalize="none" spellcheck="false" pattern="[a-z0-9][a-z0-9._\\-]{1,31}" title="2 to 32 characters: lowercase letters, numbers, dot, dash or underscore" value="${esc(v.typedName ?? '')}" placeholder="${n}">
  <p class="hint">2 to 32 characters: lowercase letters, numbers, dot, dash or underscore.</p>
  <label for="rp">Current password</label>
  <input id="rp" name="current" type="password" autocomplete="current-password" required>
  <button>Change username</button>
</form></section>
<section class="card" id="email"><h2>Email</h2>
${
  v.codesOn
    ? `<p class="muted">Sign-in codes go to <b>${esc(v.email ?? '')}</b>. A new address is used once you enter the code sent to it.</p>
${notice('email')}
<form method="post" autocomplete="off">
  <input type="hidden" name="action" value="email">
  <label for="ne">New email address</label>
  <input id="ne" name="email" type="email" autocomplete="email" required value="${esc(v.typedEmail ?? '')}">
  <label for="ep">Current password</label>
  <input id="ep" name="current" type="password" autocomplete="current-password" required>
  <button>Send a code to it</button>
</form>`
    : '<p class="muted">Sign-in codes by email are not turned on for this site yet.</p>'
}</section>
<section class="card" id="password"><h2>Password</h2>
<p class="muted">Changing your password signs you out on your other computers and browsers.</p>
${notice('password')}
<form method="post">
  <input type="hidden" name="action" value="password">
  <input type="text" name="username" value="${n}" autocomplete="username" hidden>
  <label for="cp">Current password</label>
  <input id="cp" name="current" type="password" autocomplete="current-password" required>
  <label for="pw">New password</label>
  <input id="pw" name="password" type="password" autocomplete="new-password" minlength="8" required>
  <p class="hint">At least 8 characters.</p>
  <label for="pw2">New password again</label>
  <input id="pw2" name="confirm" type="password" autocomplete="new-password" minlength="8" required>
  <button>Change password</button>
</form></section>`

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" href="/favicon.ico" sizes="32x32"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<title>Account · WP Screenwriter</title>
<style>
:root{color-scheme:light dark;--bg:light-dark(#eef0f3,#121316);--card:light-dark(#fff,#1a1b1f);--ink:light-dark(#1d1f23,#e6e7ea);--muted:light-dark(#6b7079,#9b9fa8);--line:light-dark(#e3e5e8,#2b2d33);--accent:light-dark(#3e63dd,#7c98ff);--red:#e5484d;--green:#2f9e64}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
header{display:flex;align-items:center;gap:16px;padding:14px max(4vw,16px);border-bottom:1px solid var(--line);background:var(--card)}
.logo{font:700 18px "Courier Prime","Courier New",monospace;letter-spacing:.03em}header nav{margin-left:auto;display:flex;gap:16px;font-size:14px}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
main{max-width:520px;margin:0 auto;padding:28px max(4vw,16px) 60px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:0 0 8px}.muted{color:var(--muted)}p{margin:0 0 14px}p.lede{margin:0 0 24px;color:var(--muted)}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:20px;margin-bottom:20px}
label{display:block;font-size:12px;font-weight:600;color:var(--muted);margin:12px 0 5px}
input{width:100%;font:15px/1.3 inherit;padding:9px 11px;border-radius:8px;border:1px solid var(--line);background:transparent;color:var(--ink);outline:none}input:focus{border-color:var(--accent)}
.hint{font-size:12px;color:var(--muted);margin:5px 0 0}
button{margin-top:18px;height:38px;padding:0 16px;border-radius:8px;border:0;background:var(--accent);color:#fff;font:600 14px inherit;cursor:pointer;white-space:nowrap}
.notice{border-radius:10px;padding:10px 12px;margin:4px 0 8px;font-size:14px}.notice.ok{background:color-mix(in srgb,var(--green) 14%,transparent)}.notice.err{background:color-mix(in srgb,var(--red) 14%,transparent);color:var(--red)}
code{font:14px "Courier Prime","Courier New",monospace;background:color-mix(in srgb,var(--ink) 8%,transparent);padding:2px 6px;border-radius:5px}
</style></head><body>
<header><span class="logo">WP SCREENWRITER</span><span class="muted">Account</span>
<nav><a href="/">Back to my scripts</a><a href="/logout">Sign out</a></nav></header>
<main>
<h1>Account</h1>
<p class="lede">Signed in as <b>${n}</b>.</p>
${body}
</main>
<script>
var a=document.getElementById('pw'),b=document.getElementById('pw2');
if(a&&b){var f=function(){b.setCustomValidity(b.value&&a.value!==b.value?'The two new passwords are different.':'')};a.oninput=f;b.oninput=f}
</script>
</body></html>`
}
