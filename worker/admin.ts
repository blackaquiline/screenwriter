/** The admin page at /admin, only for the main account (AUTH_USER). */
import type { UsageRow } from './cloud'
import type { UserRecord } from './users'

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

const when = (t?: number) =>
  t ? `<time data-t="${t}">${new Date(t).toISOString().slice(0, 10)}</time>` : '<span class="muted">never</span>'

export interface AdminView {
  admin: string
  users: UserRecord[]
  usage?: Map<string, UsageRow>
  suggested: string
  notice?: { kind: 'ok' | 'err'; html: string }
  kvMissing?: boolean
  /** Set when the admin clicked Delete: show the confirmation step for this account. */
  confirmDelete?: string
  /** Settings still needed before emailed sign-in codes turn on. Empty when they are on. */
  codesMissing: string[]
  adminEmail?: string
}

export function adminPage(v: AdminView): string {
  const size = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`)
  const cloud = (name: string) => {
    const u = v.usage?.get(name)
    return u && u.scripts ? `${u.scripts} script${u.scripts === 1 ? '' : 's'}, ${size(u.bytes)}` : '<span class="muted">none</span>'
  }
  const mine = v.usage?.get(v.admin)
  const confirm = v.confirmDelete ? confirmDeleteCard(v.confirmDelete, v.usage?.get(v.confirmDelete), size) : ''
  const rows = v.users
    .map(
      (u) => `<tr>
  <td><b>${esc(u.name)}</b>${u.formerNames?.length ? `<div class="muted" style="font-size:12px">was ${u.formerNames.map(esc).join(', ')}</div>` : ''}</td>
  <td data-l="Created">${when(u.createdAt)}</td>
  <td data-l="Last sign-in">${when(u.lastLogin)}</td>
  <td data-l="Email" style="overflow-wrap:anywhere">${u.email ? esc(u.email) : '<span class="muted">not verified</span>'}</td>
  <td data-l="Cloud saves">${cloud(u.name)}</td>
  <td><div class="actions">
    <form method="post" class="inline">
      <input type="hidden" name="action" value="reset"><input type="hidden" name="username" value="${esc(u.name)}">
      <input name="password" placeholder="New password" minlength="8" required aria-label="New password for ${esc(u.name)}">
      <button class="ghost">Reset password</button>
    </form>
    ${
      u.email
        ? `<form method="post" class="inline"><input type="hidden" name="action" value="clear-email"><input type="hidden" name="username" value="${esc(u.name)}">
      <button class="ghost" title="For someone who lost access to their email. Signs them out; they verify a new address at their next sign-in.">Remove email</button></form>`
        : ''
    }
    <form method="post" class="inline">
      <input type="hidden" name="action" value="confirm-delete"><input type="hidden" name="username" value="${esc(u.name)}">
      <button class="danger" aria-label="Delete ${esc(u.name)}">Delete</button>
    </form>
  </div></td>
</tr>`,
    )
    .join('')

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" href="/favicon.ico" sizes="32x32"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<title>Accounts · WP Screenwriter</title>
<style>
:root{color-scheme:light dark;--bg:light-dark(#eef0f3,#121316);--card:light-dark(#fff,#1a1b1f);--ink:light-dark(#1d1f23,#e6e7ea);--muted:light-dark(#6b7079,#9b9fa8);--line:light-dark(#e3e5e8,#2b2d33);--accent:light-dark(#3e63dd,#7c98ff);--red:#e5484d;--green:#2f9e64}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
header{display:flex;align-items:center;gap:16px;padding:14px max(4vw,16px);border-bottom:1px solid var(--line);background:var(--card)}
.logo{font:700 18px "Courier Prime","Courier New",monospace;letter-spacing:.03em}header nav{margin-left:auto;display:flex;gap:16px;font-size:14px}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
main{max-width:1080px;margin:0 auto;padding:28px max(4vw,16px) 60px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:0 0 12px}.muted{color:var(--muted)}p.lede{margin:0 0 24px;color:var(--muted)}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:20px;margin-bottom:20px}
.grid{display:grid;grid-template-columns:1fr 1fr auto;gap:10px;align-items:end}@media(max-width:640px){.grid{grid-template-columns:1fr}}
label{display:block;font-size:12px;font-weight:600;color:var(--muted);margin-bottom:5px}
input{width:100%;font:15px/1.3 inherit;padding:9px 11px;border-radius:8px;border:1px solid var(--line);background:transparent;color:var(--ink);outline:none}input:focus{border-color:var(--accent)}
button{height:38px;padding:0 14px;border-radius:8px;border:0;background:var(--accent);color:#fff;font:600 14px inherit;cursor:pointer;white-space:nowrap}
button.ghost{background:transparent;color:var(--ink);border:1px solid var(--line)}button.danger{background:transparent;color:var(--red);border:1px solid color-mix(in srgb,var(--red) 40%,transparent)}
table{width:100%;border-collapse:collapse;font-size:14px}th{text-align:left;font-size:12px;color:var(--muted);font-weight:600;padding:0 8px 8px}td{padding:10px 8px;border-top:1px solid var(--line);vertical-align:middle}
.actions{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end}.card.danger-zone{border-color:color-mix(in srgb,var(--red) 50%,transparent)}.danger-zone ul{margin:0 0 14px;padding-left:20px}.danger-zone li{margin:2px 0}.danger-zone .row{display:flex;gap:10px;align-items:end;flex-wrap:wrap}.danger-zone .row>div{flex:1;min-width:200px}button.solid-danger{background:var(--red);color:#fff}a.cancel{display:inline-flex;align-items:center;height:38px;padding:0 6px}
@media(max-width:700px){table,tbody,tr,td{display:block}thead{display:none}tr{border-top:1px solid var(--line);padding:10px 0}td{border:0;padding:2px 0}td[data-l]::before{content:attr(data-l) ": ";color:var(--muted);font-size:13px}.actions{justify-content:flex-start;margin-top:8px}form.inline input{width:100%;min-width:0}form.inline{flex:1 1 220px}}form.inline{display:flex;gap:6px}form.inline input{width:170px;padding:7px 9px;font-size:14px}form.inline button{height:34px;font-size:13px}
.notice{border-radius:10px;padding:12px 14px;margin-bottom:20px;font-size:14px}.notice.ok{background:color-mix(in srgb,var(--green) 14%,transparent)}.notice.err{background:color-mix(in srgb,var(--red) 14%,transparent);color:var(--red)}
code{font:14px "Courier Prime","Courier New",monospace;background:color-mix(in srgb,var(--ink) 8%,transparent);padding:2px 6px;border-radius:5px}
.empty{color:var(--muted);padding:12px 0 0}
</style></head><body>
<header><span class="logo">WP SCREENWRITER</span><span class="muted">Accounts</span>
<nav><a href="/">Back to my scripts</a><a href="/logout">Sign out</a></nav></header>
<main>
<h1>Accounts</h1>
<p class="lede">Make accounts for other people. They can sign in and write, but they can't see this page or anyone else's scripts. You're signed in as <b>${esc(v.admin)}</b> (admin).</p>
${v.notice ? `<div class="notice ${v.notice.kind}">${v.notice.html}</div>` : ''}
<section class="card"><h2>Sign-in codes by email: ${v.codesMissing.length ? 'off' : 'on'}</h2>
<p class="muted" style="margin:0;font-size:14px">${
    v.codesMissing.length
      ? `Sign-in needs only a password until this is set up. Still missing in Cloudflare: ${v.codesMissing.map((m) => `<code>${m}</code>`).join(', ')}.`
      : `Everyone needs a verified email and a code to sign in. Yours go to <b>${esc(v.adminEmail ?? '')}</b>.`
  }</p></section>
${
  v.kvMissing
    ? `<div class="notice err">Account storage isn't connected yet. In Cloudflare, add a KV namespace binding named <code>USERS</code> to this Worker, then reload.</div>`
    : `${confirm}<section class="card"><h2>New account</h2>
<form method="post" class="grid" autocomplete="off">
  <input type="hidden" name="action" value="create">
  <div><label for="nu">Username</label><input id="nu" name="username" required pattern="[a-z0-9][a-z0-9._\\-]{1,31}" title="2 to 32 characters: lowercase letters, numbers, dot, dash or underscore" placeholder="e.g. sam"></div>
  <div><label for="np">Password</label><input id="np" name="password" required minlength="8" value="${esc(v.suggested)}"></div>
  <button>Create account</button>
</form></section>
<section class="card"><h2>People (${v.users.length})</h2>
${v.usage ? `<p class="muted" style="margin:-6px 0 12px;font-size:13px">Each person can keep up to 25 scripts (25 MB) on the site. Your own cloud saves: ${mine && mine.scripts ? `${mine.scripts} scripts, ${size(mine.bytes)}` : 'none yet'}.</p>` : ''}
${
  v.users.length
    ? `<table><thead><tr><th>Username</th><th>Created</th><th>Last sign-in</th><th>Email</th><th>Cloud saves</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
    : '<p class="empty">No accounts yet. Create one above.</p>'
}
</section>`
}
</main>
<script>document.querySelectorAll('time[data-t]').forEach(function(e){e.textContent=new Date(+e.dataset.t).toLocaleString([], {dateStyle:'medium',timeStyle:'short'})})</script>
</body></html>`
}

function confirmDeleteCard(name: string, usage: UsageRow | undefined, size: (b: number) => string): string {
  const n = esc(name)
  const scripts = usage && usage.scripts
    ? `Permanently deletes their <b>${usage.scripts} cloud script${usage.scripts === 1 ? '' : 's'}</b> (${size(usage.bytes)}). This can't be undone.`
    : 'They have no cloud scripts, so no scripts are deleted.'
  return `<section class="card danger-zone" id="confirm-delete"><h2>Delete the account ${n}?</h2>
<ul>
  <li>Removes the account and signs ${n} out everywhere. They won't be able to sign in again.</li>
  <li>${scripts}</li>
  <li>Scripts saved only in their own browser stay on their device.</li>
</ul>
<form method="post" class="row" autocomplete="off">
  <input type="hidden" name="action" value="delete"><input type="hidden" name="username" value="${n}">
  <div><label for="cd">Type <b>${n}</b> to confirm</label><input id="cd" name="confirm" required autofocus pattern="${n.replace(/\./g, '\\.')}" title="Type the username exactly"></div>
  <button class="solid-danger">Delete account</button><a class="cancel" href="/admin">Cancel</a>
</form></section>`
}

export { esc }
