// Checks signing in, emailed codes and guess limits against the real worker code,
// running locally with a throwaway database and a stand-in for the email service.
// Run with: npm run test:auth
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { convertV4MiniflareOptions, Miniflare, Response } from 'miniflare'

const HOST = 'https://site.test'
const bundle = await build({ entryPoints: ['worker/index.ts'], bundle: true, format: 'esm', platform: 'browser', target: 'es2022', write: false })
let mail = []
let mailDown = false

const ADMIN = { AUTH_USER: 'Boss', AUTH_PASSWORD: 'correct-horse-battery' }
const CODES = { RESEND_API_KEY: 'test', ADMIN_EMAIL: 'boss@example.com' }
const options = (vars, storage = true) => convertV4MiniflareOptions({
  modules: true,
  script: bundle.outputFiles[0].text,
  compatibilityDate: '2025-06-01',
  bindings: vars,
  ...(storage && { kvNamespaces: ['USERS'], d1Databases: ['CLOUD'] }),
  serviceBindings: { ASSETS: () => new Response('<app>') },
  outboundService: async (req) => {
    assert.equal(new URL(req.url).hostname, 'api.resend.com')
    assert.ok(req.headers.get('user-agent'))
    if (mailDown) return new Response('down', { status: 500 })
    const m = await req.json()
    mail.push({ to: m.to[0], from: m.from, subject: m.subject, text: m.text, code: /^(\d{6}) /.exec(m.subject)?.[1] })
    return Response.json({ id: 'x' })
  },
})

/** A browser: keeps cookies, doesn't follow redirects. */
const browser = (mf, ip = '1.1.1.1') => {
  const jar = {}
  const go = async (path, form, headers = {}) => {
    const res = await mf.dispatchFetch(HOST + path, {
      redirect: 'manual',
      method: form ? 'POST' : 'GET',
      headers: { cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '), 'cf-connecting-ip': ip, ...(form && { origin: HOST, 'content-type': 'application/x-www-form-urlencoded' }), ...headers },
      body: form && new URLSearchParams(form).toString(),
    })
    for (const c of res.headers.getSetCookie()) {
      const [, k, v] = /^([^=]+)=([^;]*)/.exec(c)
      if (/Max-Age=0/.test(c)) delete jar[k]
      else jar[k] = v
    }
    return { status: res.status, to: res.headers.get('location'), headers: res.headers, text: await res.text() }
  }
  return { jar, go, login: (username, password) => go('/login', { username, password }), signedIn: async () => (await go('/api/cloud')).status === 200 }
}

let count = 0
const test = async (name, fn) => {
  await fn()
  count++
  console.log('ok  ', name)
}

const mf = new Miniflare(options(ADMIN))
let boss = browser(mf)

await test('without email settings, a password is enough', async () => {
  const r = await boss.login('boss', ADMIN.AUTH_PASSWORD)
  assert.equal(r.to, '/')
  assert.ok(await boss.signedIn())
  const page = await boss.go('/admin')
  assert.match(page.text, /Sign-in codes by email: off/)
  assert.match(page.text, /RESEND_API_KEY/)
  assert.equal((await boss.go('/admin', { action: 'create', username: 'sam', password: 'sams-password' })).status, 200)
})

await test('always HTTPS', async () => {
  const r = await boss.go('/')
  assert.equal(r.headers.get('strict-transport-security'), 'max-age=31536000')
  const plain = await mf.dispatchFetch('http://site.test/login?a=1', { redirect: 'manual' })
  assert.equal(plain.status, 308)
  assert.equal(plain.headers.get('location'), 'https://site.test/login?a=1')
})

await test('cookies are signed with a random key, and tampering fails', async () => {
  const db = await mf.getD1Database('CLOUD')
  const { value } = await db.prepare("SELECT value FROM auth_settings WHERE name='signing_key'").first()
  assert.ok(value.length >= 43)
  const sam = browser(mf)
  await sam.login('sam', 'sams-password')
  assert.ok(await sam.signedIn())
  const parts = sam.jar.sw_session.split('.')
  const old = sam.jar.sw_session
  for (const i of [0, 1, 2, 3]) {
    sam.jar.sw_session = parts.map((p, j) => (i === j ? (i === 0 ? 'Boss' : `${p}1`) : p)).join('.')
    assert.ok(!(await sam.signedIn()))
  }
  sam.jar.sw_session = old
  assert.ok(await sam.signedIn())
})

await test('removing files needs a form from this site', async () => {
  const sam = browser(mf)
  await sam.login('sam', 'sams-password')
  const saved = { ...sam.jar }
  assert.equal((await sam.go('/logout', { remove: '1' }, { origin: 'https://evil.test' })).status, 403)
  assert.equal((await sam.go('/logout?remove=1')).to, '/login')
  Object.assign(sam.jar, saved)
  const r = await sam.go('/logout', { remove: '1' })
  assert.match(r.text, /swu~sam/)
  assert.ok(!sam.jar.sw_session)
})

await test('password guesses are limited, even all at once', async () => {
  const bad = browser(mf, '9.9.9.9')
  const all = await Promise.all(Array.from({ length: 16 }, () => bad.login('sam', 'wrong')))
  assert.equal(all.filter((r) => r.status === 401).length, 10)
  assert.equal(all.filter((r) => r.status === 429).length, 6)
  assert.equal((await bad.login('sam', 'sams-password')).status, 429)
  assert.equal((await browser(mf, '1.2.3.4').login('sam', 'sams-password')).to, '/')
  // Same IPv6 network, different addresses.
  const six = await Promise.all(Array.from({ length: 12 }, (_, i) => browser(mf, `2001:db8::${i + 1}`).login('sam', 'wrong')))
  assert.equal(six.filter((r) => r.status === 429).length, 2)
})

const before = browser(mf, '2.2.2.2')
await before.login('sam', 'sams-password')
assert.ok(await before.signedIn())
const bossBefore = { ...boss.jar }
await mf.setOptions(options({ ...ADMIN, ...CODES }))

await test('turning codes on ends sign-ins made without one', async () => {
  assert.ok(!(await before.signedIn()))
  assert.ok(!(await boss.signedIn()))
})

await test('the admin needs the emailed code', async () => {
  boss = browser(mf)
  mail = []
  assert.equal((await boss.login('boss', ADMIN.AUTH_PASSWORD)).to, '/verify')
  assert.equal(mail[0].to, 'boss@example.com')
  assert.ok(!(await boss.signedIn()))
  assert.match((await boss.go('/verify')).text, /b•••@example\.com/)
  assert.equal((await boss.go('/verify', { action: 'code', code: mail[0].code === '000000' ? '000001' : '000000' })).status, 401)
  const pending = boss.jar.sw_pending
  assert.equal((await boss.go('/verify', { action: 'code', code: mail[0].code })).to, '/')
  assert.ok(await boss.signedIn())
  // The code can't be used twice.
  const again = browser(mf)
  again.jar.sw_pending = pending
  assert.equal((await again.go('/verify', { action: 'code', code: mail[0].code })).status, 400)
})

let sam = browser(mf, '3.3.3.3')
await test('an account with no email must verify one first', async () => {
  mail = []
  assert.equal((await sam.login('sam', 'sams-password')).to, '/verify')
  assert.equal(mail.length, 0)
  assert.match((await sam.go('/verify')).text, /Add your email/)
  assert.equal((await sam.go('/verify', { action: 'address', email: 'nope' })).status, 400)
  assert.equal((await sam.go('/verify', { action: 'address', email: 'sam@example.com' })).to, '/verify')
  assert.ok(!(await sam.signedIn()))
  assert.equal((await sam.go('/verify', { action: 'code', code: mail[0].code })).to, '/')
  assert.ok(await sam.signedIn())
  // Next time the code goes straight there, and the address can't be swapped.
  const next = browser(mf, '3.3.3.4')
  await next.login('sam', 'sams-password')
  assert.equal(mail[1].to, 'sam@example.com')
  await next.go('/verify', { action: 'address', email: 'thief@example.com' })
  assert.ok(!mail.some((m) => m.to === 'thief@example.com'))
})

await test('five wrong codes use up a code, and a new one replaces the old', async () => {
  const b = browser(mf, '4.4.4.4')
  mail = []
  await b.login('sam', 'sams-password')
  const wrong = mail[0].code === '111111' ? '222222' : '111111'
  await Promise.all(Array.from({ length: 5 }, () => b.go('/verify', { action: 'code', code: wrong })))
  assert.equal((await b.go('/verify', { action: 'code', code: mail[0].code })).status, 401)
  await b.go('/verify', { action: 'resend' })
  if (mail[0].code !== mail[1].code) assert.equal((await b.go('/verify', { action: 'code', code: mail[0].code })).status, 401)
  assert.equal((await b.go('/verify', { action: 'code', code: mail[1].code })).to, '/')
})

await test('changing email needs the password and a code, and tells the old address', async () => {
  mail = []
  assert.equal((await sam.go('/account', { action: 'email', email: 'new@example.com', current: 'wrong' })).status, 400)
  assert.equal((await sam.go('/account', { action: 'email', email: 'new@example.com', current: 'sams-password' })).to, '/verify')
  assert.equal(mail[0].to, 'new@example.com')
  // The half-finished change can't be used as a sign-in elsewhere.
  const other = browser(mf)
  other.jar.sw_pending = sam.jar.sw_pending
  const code = mail[0].code
  assert.equal((await sam.go('/verify', { action: 'code', code })).to, '/account?done=email')
  assert.equal(mail[1].to, 'sam@example.com')
  assert.match((await sam.go('/account')).text, /new@example\.com/)
  assert.ok(!(await other.signedIn()))
})

await test('password change and rename keep the verified email', async () => {
  assert.equal((await sam.go('/account', { action: 'password', current: 'sams-password', password: 'another-one', confirm: 'another-one' })).to, '/account?done=password')
  assert.ok(await sam.signedIn())
  assert.equal((await sam.go('/account', { action: 'rename', current: 'another-one', username: 'sammy' })).to, '/account?done=rename')
  assert.ok(await sam.signedIn())
  assert.match((await sam.go('/account')).text, /new@example\.com/)
})

await test('the admin can remove a lost email, which signs the person out', async () => {
  assert.match((await boss.go('/admin')).text, /new@example\.com/)
  assert.equal((await boss.go('/admin', { action: 'clear-email', username: 'sammy' })).status, 200)
  assert.ok(!(await sam.signedIn()))
})

await test('if email is down, nobody gets in on a password alone', async () => {
  mailDown = true
  const b = browser(mf, '5.5.5.5')
  assert.equal((await b.login('boss', ADMIN.AUTH_PASSWORD)).status, 502)
  assert.ok(!(await b.signedIn()))
  mailDown = false
})

await test('changing the admin password signs the admin out', async () => {
  assert.ok(await boss.signedIn())
  await mf.setOptions(options({ ...ADMIN, ...CODES, AUTH_PASSWORD: 'something-else' }))
  assert.ok(!(await boss.signedIn()))
  Object.assign(boss.jar, bossBefore)
  assert.ok(!(await boss.signedIn()))
})

await test('previews with no database still work', async () => {
  await mf.setOptions(options({ AUTH_USER: 'preview', AUTH_PASSWORD: 'x' }, false))
  const b = browser(mf)
  assert.equal((await b.login('preview', 'x')).to, '/')
  assert.equal((await b.go('/login')).to, `${HOST}/`)
})

await mf.dispose()
console.log(`${count} checks passed`)
