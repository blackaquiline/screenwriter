// Checks signing in, authenticator codes and guess limits against the real worker code,
// running locally with a throwaway database.
// Run with: npm run test:auth
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { build } from 'esbuild'
import { convertV4MiniflareOptions, Miniflare, Response } from 'miniflare'

const HOST = 'https://site.test'
const bundle = await build({ entryPoints: ['worker/index.ts'], bundle: true, format: 'esm', platform: 'browser', target: 'es2022', write: false })

const ADMIN = { AUTH_USER: 'Boss', AUTH_PASSWORD: 'correct-horse-battery' }
const options = (vars, storage = true) => convertV4MiniflareOptions({
  modules: true,
  script: bundle.outputFiles[0].text,
  compatibilityDate: '2025-06-01',
  bindings: vars,
  ...(storage && { kvNamespaces: ['USERS'], d1Databases: ['CLOUD'] }),
  serviceBindings: { ASSETS: () => new Response('<app>') },
  outboundService: () => assert.fail('signing in must not call other services'),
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


/** An authenticator app, written separately from the worker's own code. */
const app = (html) => {
  const secret = /otpauth:[^"]*secret=([A-Z2-7]+)/.exec(html)[1]
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('')
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))
  return (offset = 0) => {
    const msg = Buffer.alloc(8)
    msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + offset))
    const mac = createHmac('sha1', key).update(msg).digest()
    return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0')
  }
}
const backups = (html) => [...html.matchAll(/<li>([a-z0-9]{4}-[a-z0-9]{4})<\/li>/g)].map((m) => m[1])
/** Pretend 30-second steps have passed, so the next code from the app is fresh. */
const later = async () => (await mf.getD1Database('CLOUD')).prepare('UPDATE auth_totp SET last_step = 0').run()
const code = (b, c) => b.go('/verify', { code: c })

let count = 0
const test = async (name, fn) => {
  await fn()
  count++
  console.log('ok  ', name)
}

const mf = new Miniflare(options(ADMIN))
let boss = browser(mf)
let bossApp, bossBackups

await test('the admin sets up an authenticator at first sign-in', async () => {
  assert.equal((await boss.login('boss', ADMIN.AUTH_PASSWORD)).to, '/verify')
  assert.ok(!(await boss.signedIn()))
  const page = await boss.go('/verify')
  assert.match(page.text, /<svg/)
  bossApp = app(page.text)
  assert.equal((await code(boss, bossApp() === '000000' ? '000001' : '000000')).status, 401)
  assert.ok(!(await boss.signedIn()))
  // Loading the page again keeps the same code to scan.
  assert.equal(app((await boss.go('/verify')).text)(), bossApp())
  const done = await code(boss, bossApp())
  assert.equal(done.status, 200)
  bossBackups = backups(done.text)
  assert.equal(new Set(bossBackups).size, 10)
  assert.ok(await boss.signedIn())
  assert.equal((await boss.go('/admin', { action: 'create', username: 'sam', password: 'sams-password' })).status, 200)
})

let samApp, samBackups
const sam = browser(mf)
await test('so does everyone else', async () => {
  assert.equal((await sam.login('sam', 'sams-password')).to, '/verify')
  samApp = app((await sam.go('/verify')).text)
  samBackups = backups((await code(sam, samApp())).text)
  assert.ok(await sam.signedIn())
  assert.match((await boss.go('/admin')).text, /Reset authenticator/)
})

await test('only this site can show the account and admin pages in a frame, and only the admin gets /admin', async () => {
  for (const path of ['/account', '/admin']) assert.equal((await boss.go(path)).headers.get('x-frame-options'), 'SAMEORIGIN')
  assert.equal((await sam.go('/admin')).status, 403)
  assert.equal((await sam.go('/admin', { action: 'create', username: 'eve', password: 'eves-password' })).status, 403)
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
  const saved = { ...sam.jar }
  assert.equal((await sam.go('/logout', { remove: '1' }, { origin: 'https://evil.test' })).status, 403)
  assert.equal((await sam.go('/logout?remove=1')).to, '/login')
  Object.assign(sam.jar, saved)
  const r = await sam.go('/logout', { remove: '1' })
  assert.match(r.text, /swu~sam/)
  assert.ok(!sam.jar.sw_session)
  Object.assign(sam.jar, saved)
})

await test('password guesses are limited, even all at once', async () => {
  const bad = browser(mf, '9.9.9.9')
  const all = await Promise.all(Array.from({ length: 16 }, () => bad.login('sam', 'wrong')))
  assert.equal(all.filter((r) => r.status === 401).length, 10)
  assert.equal(all.filter((r) => r.status === 429).length, 6)
  assert.equal((await bad.login('sam', 'sams-password')).status, 429)
  assert.equal((await browser(mf, '1.2.3.4').login('sam', 'sams-password')).to, '/verify')
  // Same IPv6 network, different addresses.
  const six = await Promise.all(Array.from({ length: 12 }, (_, i) => browser(mf, `2001:db8::${i + 1}`).login('sam', 'wrong')))
  assert.equal(six.filter((r) => r.status === 429).length, 2)
})

await test('a password alone never replaces an authenticator', async () => {
  const thief = browser(mf, '2.2.2.2')
  await thief.login('sam', 'sams-password')
  const page = await thief.go('/verify')
  assert.match(page.text, /Enter your code/)
  assert.ok(!page.text.includes('otpauth'))
  assert.ok(!(await thief.signedIn()))
  // Two setups started at once: only the first to finish counts.
  await boss.go('/admin', { action: 'create', username: 'pat', password: 'pats-password' })
  const [one, two] = [browser(mf, '2.2.2.3'), browser(mf, '2.2.2.4')]
  await one.login('pat', 'pats-password')
  await two.login('pat', 'pats-password')
  const [a1, a2] = [app((await one.go('/verify')).text), app((await two.go('/verify')).text)]
  await code(one, a1())
  assert.equal((await code(two, a2())).status, 400)
  assert.ok(await one.signedIn())
  assert.ok(!(await two.signedIn()))
})

await test('a code works once, even all at once, and a little clock drift is fine', async () => {
  const bs = Array.from({ length: 4 }, (_, i) => browser(mf, `3.3.3.${i}`))
  await Promise.all(bs.map((b) => b.login('sam', 'sams-password')))
  await later()
  const c = samApp()
  const rs = await Promise.all(bs.map((b) => code(b, c)))
  assert.equal(rs.filter((r) => r.to === '/').length, 1)
  assert.equal(rs.filter((r) => r.status === 401).length, 3)
  const next = bs[rs.findIndex((r) => r.status === 401)]
  assert.equal((await code(next, samApp(1))).to, '/')
  await later()
  const old = browser(mf, '3.3.4.1')
  await old.login('sam', 'sams-password')
  assert.equal((await code(old, samApp(-4))).status, 401)
})

await test('backup codes work once', async () => {
  const b = browser(mf, '4.4.4.4')
  await b.login('sam', 'sams-password')
  assert.equal((await code(b, samBackups[0].toUpperCase().replace('-', ' '))).to, '/')
  await b.go('/logout')
  await b.login('sam', 'sams-password')
  assert.equal((await code(b, samBackups[0])).status, 401)
  assert.equal((await code(b, bossBackups[0])).status, 401)
  assert.match((await sam.go('/account')).text, /9 backup codes/)
})

await test('new backup codes and a new phone need the password and a code', async () => {
  assert.equal((await sam.go('/account', { action: 'move', current: 'wrong', code: samBackups[1] })).status, 400)
  assert.equal((await sam.go('/account', { action: 'move', current: 'sams-password', code: 'aaaa-aaaa' })).status, 400)
  const fresh = backups((await sam.go('/account', { action: 'backup', current: 'sams-password', code: samBackups[1] })).text)
  assert.equal(fresh.length, 10)
  assert.equal((await sam.go('/account', { action: 'backup', current: 'sams-password', code: samBackups[2] })).status, 400)
  assert.equal((await sam.go('/account', { action: 'move', current: 'sams-password', code: fresh[0] })).to, '/verify')
  const newApp = app((await sam.go('/verify')).text)
  // Without sam's session, the half-finished switch is useless.
  const other = browser(mf)
  other.jar.sw_pending = sam.jar.sw_pending
  assert.equal((await code(other, newApp())).status, 400)
  samBackups = backups((await code(sam, newApp())).text)
  assert.equal(samBackups.length, 10)
  await later()
  const b = browser(mf, '4.4.4.5')
  await b.login('sam', 'sams-password')
  if (samApp() !== newApp()) assert.equal((await code(b, samApp())).status, 401)
  assert.equal((await code(b, newApp())).to, '/')
  samApp = newApp
})

await test('password change and rename keep the authenticator', async () => {
  assert.equal((await sam.go('/account', { action: 'password', current: 'sams-password', password: 'another-one', confirm: 'another-one' })).to, '/account?done=password')
  assert.equal((await sam.go('/account', { action: 'rename', current: 'another-one', username: 'sammy' })).to, '/account?done=rename')
  assert.ok(await sam.signedIn())
  const b = browser(mf, '4.4.4.6')
  await b.login('sammy', 'another-one')
  await later()
  assert.equal((await code(b, samApp())).to, '/')
  await b.go('/logout')
  await b.login('sammy', 'another-one')
  assert.equal((await code(b, samBackups[3])).to, '/')
})

await test('the admin can reset a lost authenticator, which signs the person out', async () => {
  assert.equal((await boss.go('/admin', { action: 'reset-authenticator', username: 'sammy' })).status, 200)
  assert.ok(!(await sam.signedIn()))
  await sam.login('sammy', 'another-one')
  assert.match((await sam.go('/verify')).text, /otpauth/)
})

await test('a trusted device skips the code, but never the password', async () => {
  await boss.go('/admin', { action: 'create', username: 'kim', password: 'kims-password' })
  const kim = browser(mf, '6.6.6.6')
  const login = (b = kim, pw = 'kims-password') => b.login('kim', pw)
  await login()
  const kimApp = app((await kim.go('/verify')).text)
  const kimBackups = backups((await kim.go('/verify', { code: kimApp(), trust: '1' })).text)
  await kim.go('/logout')
  assert.ok(kim.jar.sw_device)
  assert.equal((await login(kim, 'wrong')).status, 401)
  assert.equal((await login()).to, '/')
  assert.ok(await kim.signedIn())
  assert.match((await kim.go('/account')).text, /<b>1<\/b> device signs/)
  // Another browser, another account in the same browser, and an unticked box all still need codes.
  const other = browser(mf, '6.6.6.7')
  assert.equal((await login(other)).to, '/verify')
  assert.equal((await code(other, kimBackups[0])).to, '/')
  await other.go('/logout')
  assert.equal((await login(other)).to, '/verify')
  const shared = browser(mf, '6.6.6.8')
  shared.jar.sw_device = kim.jar.sw_device
  assert.equal((await shared.login('pat', 'pats-password')).to, '/verify')
  // Renaming keeps it. Forgetting, removing files, a new password and running out of time end it.
  const db = await mf.getD1Database('CLOUD')
  await kim.go('/api/cloud')
  await db.prepare("INSERT INTO library (user, rev, data) VALUES ('kim', 3, '{}')").run()
  await kim.go('/account', { action: 'rename', current: 'kims-password', username: 'kimmy' })
  assert.deepEqual(JSON.parse((await kim.go('/api/cloud/library')).text), { rev: 3, data: '{}' })
  const again = async (pw = 'kims-password') => (await kim.go('/logout'), (await kim.login('kimmy', pw)).to)
  const trustAgain = (n) => kim.go('/verify', { code: kimBackups[n], trust: '1' })
  assert.equal(await again(), '/')
  assert.equal((await kim.go('/account', { action: 'forget' })).to, '/account?done=forget')
  assert.equal(await again(), '/verify')
  await trustAgain(1)
  assert.equal(await again(), '/')
  await kim.go('/logout', { remove: '1' })
  assert.equal(await again(), '/verify')
  await trustAgain(2)
  await kim.go('/account', { action: 'password', current: 'kims-password', password: 'kims-new-one', confirm: 'kims-new-one' })
  assert.equal(await again('kims-new-one'), '/verify')
  await trustAgain(3)
  assert.equal(await again('kims-new-one'), '/')
  await (await mf.getD1Database('CLOUD')).prepare('UPDATE auth_devices SET expires_at = 1').run()
  assert.equal(await again('kims-new-one'), '/verify')
})

await test('projects and folders are saved per person, and never over a newer version', async () => {
  const put = async (base, body) => {
    const res = await mf.dispatchFetch(`${HOST}/api/cloud/library?base=${base}`, { method: 'PUT', body, headers: { cookie: Object.entries(boss.jar).map(([k, v]) => `${k}=${v}`).join('; '), origin: HOST } })
    return { status: res.status, ...(await res.json()) }
  }
  const lib = (name) => JSON.stringify({ containers: { a: { kind: 'project', name, createdAt: 1, at: 1 } }, places: {} })
  const get = async (b) => JSON.parse((await b.go('/api/cloud/library')).text)
  assert.deepEqual(await get(boss), { rev: 0, data: null })
  assert.equal((await put(0, lib('One'))).rev, 1)
  const late = await put(0, lib('Two'))
  assert.deepEqual([late.status, late.rev, late.data], [409, 1, lib('One')])
  assert.equal((await put(1, lib('Two'))).rev, 2)
  assert.equal((await put(1, lib('Three'))).status, 409)
  assert.equal((await put(2, 'nonsense')).status, 400)
  assert.equal(JSON.parse((await boss.go('/api/cloud')).text).library, 2)
})

await test('wrong codes are limited', async () => {
  const b = browser(mf, '5.5.5.5')
  await b.login('pat', 'pats-password')
  const rs = await Promise.all(Array.from({ length: 9 }, () => code(b, 'zzzz-zzzz')))
  assert.equal(rs.filter((r) => r.status === 401).length, 6)
  let last
  for (let i = 0; i < 3; i++) {
    await b.login('pat', 'pats-password')
    last = await Promise.all(Array.from({ length: 6 }, () => code(b, 'zzzz-zzzz')))
  }
  assert.ok(last.some((r) => r.status === 429))
})

await test('the admin account page works, and changing AUTH_PASSWORD is the way back in', async () => {
  assert.match((await boss.go('/account')).text, /10 backup codes/)
  assert.equal(backups((await boss.go('/account', { action: 'backup', current: ADMIN.AUTH_PASSWORD, code: bossBackups[0] })).text).length, 10)
  await mf.setOptions(options({ ...ADMIN, AUTH_PASSWORD: 'something-else' }))
  assert.ok(!(await boss.signedIn()))
  await boss.login('boss', 'something-else')
  const page = await boss.go('/verify')
  assert.equal((await code(boss, app(page.text)())).status, 200)
  assert.ok(await boss.signedIn())
})

await test('previews with no database still work', async () => {
  await mf.setOptions(options({ AUTH_USER: 'preview', AUTH_PASSWORD: 'x' }, false))
  const b = browser(mf)
  assert.equal((await b.login('preview', 'x')).to, '/')
  assert.equal((await b.go('/login')).to, `${HOST}/`)
  assert.equal((await b.go('/account')).status, 200)
})

await test('the public homepage shows signed in or not, with privacy and terms', async () => {
  const b = browser(mf)
  const out = (await b.go('/')).text
  await b.login('preview', 'x')
  const signedIn = (await b.go('/home')).text
  for (const page of [out, signedIn]) {
    assert.match(page, /Write your screenplay/)
    assert.ok(page.includes(`© ${new Date().getFullYear()} WP Screenwriter`))
    assert.match(page, /<dialog id="privacy"[\s\S]*<dialog id="terms"/)
    assert.ok(!page.includes('\u2014'))
  }
  assert.match(signedIn, /My scripts/)
})

await mf.dispose()
console.log(`${count} checks passed`)
