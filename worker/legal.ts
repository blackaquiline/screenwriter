/** The public homepage's footer: copyright, and privacy and terms in a window. The text is shared with the app (src/lib/legal.ts). */
import { esc } from './admin'
import { CONTACT_EMAIL, LEGAL, LEGAL_UPDATED, SITE_NAME, type LegalPage } from '../src/lib/legal'

const linked = (text: string) => esc(text).replaceAll(CONTACT_EMAIL, `<a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>`)

function dialog(page: LegalPage): string {
  const { title, intro, sections } = LEGAL[page]
  const body = sections
    .map((s) => `<h3>${esc(s.heading)}</h3>${s.body.map((b) => (typeof b === 'string' ? `<p>${linked(b)}</p>` : `<ul>${b.map((x) => `<li>${linked(x)}</li>`).join('')}</ul>`)).join('')}`)
    .join('')
  return `<dialog id="${page}" aria-labelledby="${page}-title"><form method="dialog"><h2 id="${page}-title">${title}</h2><button aria-label="Close">✕</button></form>
<div class="legal"><p class="updated">Last updated ${LEGAL_UPDATED}</p><p>${linked(intro)}</p>${body}</div></dialog>`
}

/** Called for each request, so the year is always the current one. */
export const landingFooter = () => `<footer><p>In the free version, your scripts stay in your browser unless you download or back them up.</p>
<p>© ${new Date().getFullYear()} ${SITE_NAME} <a href="#privacy">Privacy</a> <a href="#terms">Terms</a></p></footer>
<style>
footer p{margin:4px 0}footer a{margin-left:14px}footer a:hover,.legal a{color:var(--accent)}
dialog{width:min(640px,calc(100vw - 32px));max-height:88vh;padding:0;border:1px solid var(--line);border-radius:12px;background:var(--paper);color:var(--ink);box-shadow:0 30px 60px -20px rgba(0,0,0,.45)}dialog::backdrop{background:rgba(0,0,0,.4)}
dialog form{position:sticky;top:0;display:flex;align-items:center;justify-content:space-between;padding:12px 20px;background:var(--paper);border-bottom:1px solid var(--line)}dialog h2{font-size:16px;margin:0}
dialog button{width:32px;height:32px;border:0;border-radius:8px;background:none;color:inherit;font-size:15px;cursor:pointer}dialog button:hover{background:var(--line)}
.legal{padding:16px 20px 24px;font-size:14.5px}.legal h3{font-size:15px;margin:20px 0 6px}.legal p{margin:0 0 10px}.legal ul{margin:0 0 10px;padding-left:20px}.legal li{margin:4px 0}.updated{font-size:12.5px;color:var(--muted)}
</style>
${dialog('privacy')}${dialog('terms')}
<script>
document.querySelectorAll('dialog').forEach(function (d) {
  // A click on the dimmed page around the window lands on the dialog itself.
  d.addEventListener('mousedown', function (e) { if (e.target === d) d.close() })
})
document.querySelectorAll('footer a').forEach(function (a) {
  a.addEventListener('click', function (e) { e.preventDefault(); document.querySelector(a.hash).showModal() })
})
// Links from elsewhere, such as /home#privacy.
if (/^#(privacy|terms)$/.test(location.hash)) document.querySelector(location.hash).showModal()
</script>`
