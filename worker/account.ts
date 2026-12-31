/** The account page at /account, where signed-in people change their own username and password. */
import { esc } from './admin'
import { EMBED_HEAD } from './embed'

export interface AccountView {
  name: string
  admin: boolean
  notice?: { kind: 'ok' | 'err'; html: string }
  /** Which form the notice belongs to, so an error shows next to the right one. */
  form?: 'rename' | 'password' | 'authenticator'
  /** What the person typed as their new username, kept after an error. */
  typedName?: string
  kvMissing?: boolean
  /** Unused backup codes. Not set where sign-in has no codes (previews). */
  backupsLeft?: number
  /** How many browsers skip the code. */
  trusted?: number
}

export function accountPage(v: AccountView): string {
  const notice = (form: AccountView['form']) => (v.notice && v.form === form ? `<div class="notice ${v.notice.kind}" role="status">${v.notice.html}</div>` : '')
  const n = esc(v.name)

  const left = v.backupsLeft
  const codes =
    left === undefined
      ? ''
      : `<section class="card" id="authenticator"><h2>Authenticator app</h2>
<p class="muted">Signing in takes a code from your authenticator app. You have <b>${left} backup code${left === 1 ? '' : 's'}</b> left for when you don't have your phone.${v.admin ? ' If you ever lose both, change <code>AUTH_PASSWORD</code> in Cloudflare and redeploy: your next sign-in sets up a new app.' : ' If you ever lose both, ask the admin to reset your authenticator.'}</p>
${notice('authenticator')}
<form method="post">
  <input type="text" name="username" value="${n}" autocomplete="username" hidden>
  <label for="ap">Current password</label>
  <input id="ap" name="current" type="password" autocomplete="current-password" required>
  <label for="ac">Code from your app, or a backup code</label>
  <input id="ac" name="code" autocomplete="one-time-code" autocapitalize="none" spellcheck="false" maxlength="12" required>
  <button name="action" value="move">Set up a new phone</button>
  <button name="action" value="backup" class="ghost">Get new backup codes</button>
  <p class="hint">New backup codes replace the old ones. A new phone also stops trusting your devices.</p>
</form>
<h2 style="margin-top:22px">Trusted devices</h2>
<p class="muted">${v.trusted ? `<b>${v.trusted}</b> device${v.trusted === 1 ? ' signs' : 's sign'} in with only your password. This ends after 90 days, or when your password changes.` : 'None. To skip the code on your own computer, tick "Trust this device" when you enter a code.'}</p>
${v.trusted ? '<form method="post"><input type="hidden" name="action" value="forget"><button class="ghost" style="margin:0">Stop trusting all devices</button></form>' : ''}</section>`

  const body = v.admin
    ? `<section class="card"><h2>Your sign-in</h2>
<p>You're the admin, <b>${n}</b>. The admin username and password are kept in Cloudflare, not on this site, so they can't be changed here.</p>
<p class="muted">To change them, open this site's Worker in the Cloudflare dashboard, go to Settings &gt; Variables and Secrets, and edit <code>AUTH_USER</code> or <code>AUTH_PASSWORD</code>. Changing either one signs you out everywhere.</p>
</section>
${codes}`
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
${codes}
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
button{margin-top:18px;height:38px;padding:0 16px;border-radius:8px;border:0;background:var(--accent);color:#fff;font:600 14px inherit;cursor:pointer;white-space:nowrap}button.ghost{background:transparent;color:var(--ink);border:1px solid var(--line);margin-left:6px}
.notice{border-radius:10px;padding:10px 12px;margin:4px 0 8px;font-size:14px}.notice.ok{background:color-mix(in srgb,var(--green) 14%,transparent)}.notice.err{background:color-mix(in srgb,var(--red) 14%,transparent);color:var(--red)}
code{font:14px "Courier Prime","Courier New",monospace;background:color-mix(in srgb,var(--ink) 8%,transparent);padding:2px 6px;border-radius:5px}
</style>${EMBED_HEAD}</head><body>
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
