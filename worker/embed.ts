/**
 * Goes in the <head> of the account, admin and sign-in pages. The app shows those same pages inside its
 * Account window (src/components/AccountModal.tsx). There, this hides the parts the window already has,
 * uses the app's current theme, and makes links that leave these pages open in the whole tab.
 * Opened on their own, the pages are unchanged.
 */
export const EMBED_HEAD = `<style>.embed header,.embed main>h1{display:none}.embed main{padding-top:20px}</style>
<script>
if (self !== top) (function () {
  var root = document.documentElement
  root.classList.add('embed')
  try {
    var app = getComputedStyle(parent.document.documentElement)
    root.style.colorScheme = app.colorScheme
    var vars = { app: 'bg', panel: 'card', text: 'ink', muted: 'muted', border: 'line', accent: 'accent' }
    for (var k in vars) if (app.getPropertyValue('--' + k)) root.style.setProperty('--' + vars[k], app.getPropertyValue('--' + k))
  } catch (e) {}
  var leaves = function (url) { return ['/', '/home', '/login', '/logout'].indexOf(new URL(url, location.href).pathname) >= 0 }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]')
    if (a && leaves(a.href)) a.target = '_top'
  }, true)
  document.addEventListener('submit', function (e) {
    if (leaves(e.target.getAttribute('action') || location.href)) e.target.target = '_top'
  }, true)
})()
</script>`
