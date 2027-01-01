// Checks Google Drive backups (src/lib/backup.ts, gdrive.ts) against a stand-in for Drive.
// Run with: npm run test:drive
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fakeDrive } from './fake-drive.mjs'

const store = new Map()
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, String(v)), removeItem: (k) => void store.delete(k), key: (i) => [...store.keys()][i] ?? null, get length() { return store.size } }
globalThis.window = { addEventListener() {}, google: { accounts: { oauth2: { revoke() {}, initTokenClient: (c) => ({ requestAccessToken: () => c.callback({ access_token: 't', expires_in: 3600 }) }) } } } }
let drive = fakeDrive()
let refuse = () => false
globalThis.fetch = async (url, init = {}) => {
  const body = init.body instanceof Blob ? await init.body.text() : init.body
  const r = refuse(body ?? '') ? { status: 500, body: 'try later' } : drive.handle(init.method ?? 'GET', url, body)
  return new Response(r.body, { status: r.status })
}
// Making a Word file needs a browser. What matters here is where it goes.
const noWord = { name: 'no-word', setup: (b) => b.onLoad({ filter: /docWord\.ts$/ }, () => ({ contents: "export const buildDocx = async () => ({ blob: new Blob(['word']) })" })) }
const contents = "export * from './src/lib/backup'; export * as g from './src/lib/gdrive'; export * as lib from './src/lib/library'; export * as st from './src/lib/storage'"
const out = await build({ stdin: { contents, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, format: 'esm', platform: 'browser', target: 'es2022', write: false, define: { 'import.meta.env': '{}' }, loader: { '.ttf': 'empty', '.txt': 'text' }, external: ['*?url', '*?worker', '*?raw'], plugins: [noWord] })
const { backUpEverything, backUpFile, backupSummary, fileFromBackup, saveIds, autoBackup, attachEditor, g, lib, st } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`)

let count = 0
const test = async (name, fn) => {
  await fn()
  count++
  console.log('ok  ', name)
}
const all = (o = {}) => backUpEverything(o)
const add = (title, kind) => {
  const s = kind === 'document' ? st.createDocument() : st.createScript('blank')
  s.titlePage.title = title
  st.saveOtherScript({ ...s, updatedAt: Date.now() - 1000 })
  return s.id
}
const ROOT = 'Screenwriter Backups'

g.setClientId('x.apps.googleusercontent.com')
const project = lib.createContainer('project', 'Film')
const folder = lib.createContainer('folder', 'Drafts', project)
lib.createContainer('project', 'Empty')
const [a, b, c] = [add('Loose'), add('Pilot'), add('Bible', 'document')]
lib.placeFiles([{ id: b, in: folder }, { id: c, in: project }])

await test('a saved client ID alone is not proof of access or of a backup', () => {
  assert.equal(g.wasGranted(), false)
  assert.equal(backupSummary().last, undefined)
})
await g.connect()
await test('everything lands in folders that match the projects and folders', async () => {
  assert.deepEqual(await all(), { saved: 3, unchanged: 0, failed: [] })
  assert.deepEqual(drive.paths(), [ROOT, `${ROOT}/Empty`, `${ROOT}/Film`, `${ROOT}/Film/Bible.docx`, `${ROOT}/Film/Bible.screenwriter.json`, `${ROOT}/Film/Drafts`, `${ROOT}/Film/Drafts/Pilot.fountain`, `${ROOT}/Film/Drafts/Pilot.screenwriter.json`, `${ROOT}/Loose.fountain`, `${ROOT}/Loose.screenwriter.json`].sort())
  assert.ok(g.wasGranted())
  const d = st.loadScript(b).drive
  assert.equal(d.path, `${ROOT} / Film / Drafts`)
  assert.equal(d.folderId, drive.find('Drafts').id)
  assert.equal(backupSummary().backedUp, 3)
  assert.equal(backupSummary().rootId, drive.find(ROOT).id)
})
await test('a second run sends nothing', async () => {
  const before = drive.calls.length
  assert.deepEqual(await all(), { saved: 0, unchanged: 3, failed: [] })
  assert.ok(drive.calls.slice(before).every((x) => x.method === 'GET'))
})
await test('renames and moves in the app are followed without second copies', async () => {
  const size = drive.files.size
  lib.renameContainer(project, 'Feature')
  lib.moveFolder(folder, undefined)
  lib.placeFiles([{ id: a, in: project }])
  await all()
  assert.equal(drive.files.size, size)
  for (const p of ['Drafts/Pilot.fountain', 'Feature/Loose.fountain', 'Feature/Loose.screenwriter.json', 'Feature/Bible.docx']) assert.ok(drive.paths().includes(`${ROOT}/${p}`), p)
})
await test('a file the person moved elsewhere on Drive stays there', async () => {
  const f = drive.find('Loose.screenwriter.json')
  f.parents = ['their-own-folder']
  const s = { ...st.loadScript(a), updatedAt: Date.now() + 5 }
  await backUpFile(s)
  assert.deepEqual(f.parents, ['their-own-folder'])
  assert.equal(st.loadScript(a).drive.path, undefined)
})
await test('files deleted or in the trash on Drive are made again', async () => {
  drive.find('Pilot.screenwriter.json').trashed = true
  drive.files.delete(drive.find('Pilot.fountain').id)
  drive.find('Feature').trashed = true
  const r = await all()
  assert.equal(r.failed.length, 0)
  for (const p of ['Drafts/Pilot.fountain', 'Drafts/Pilot.screenwriter.json', 'Feature/Bible.docx']) assert.ok(drive.paths().includes(`${ROOT}/${p}`), p)
})
await test('one failed file is reported and the rest are saved', async () => {
  for (const id of [a, b]) st.saveOtherScript({ ...st.loadScript(id), stash: [{ id: 'new' }], updatedAt: Date.now() + 50 })
  refuse = (body) => body.includes('"name":"Pilot.')
  const r = await all()
  refuse = () => false
  assert.deepEqual([r.saved, r.failed], [1, ['Pilot']])
  assert.match(r.error, /500/)
})
await test('backups made before this keep their files, moved into place', async () => {
  drive = fakeDrive()
  g.disconnect()
  await g.connect()
  const at = { modifiedTime: new Date().toISOString() }
  drive.files.set('r', { id: 'r', name: ROOT, mimeType: 'application/vnd.google-apps.folder', ...at })
  drive.files.set('j', { id: 'j', name: 'Pilot.screenwriter.json', mimeType: 'application/json', parents: ['r'], ...at })
  drive.files.set('f', { id: 'f', name: 'Pilot.fountain', mimeType: 'text/plain', parents: ['r'], ...at })
  saveIds(b, { jsonId: 'j', fountainId: 'f', lastBackup: Date.now() + 1000 })
  await backUpFile(st.loadScript(b))
  assert.equal(drive.files.size, 4)
  assert.ok(drive.paths().includes(`${ROOT}/Drafts/Pilot.screenwriter.json`))
  assert.equal((await g.listBackups())[0].path, `${ROOT} / Drafts`)
})
await test('a restored copy brings back a missing project, but not a deleted one', async () => {
  await all()
  const raw = await g.download(drive.find('Bible.screenwriter.json').id)
  lib.editLibrary((l) => void delete l.containers[project])
  const s = fileFromBackup(raw)
  assert.equal(s.titlePage.title, 'Bible (from Drive)')
  assert.equal(s.drive, undefined)
  assert.equal(lib.placeOfFile(s.id), project)
  lib.setContainerDeleted(project, true)
  assert.equal(lib.placeOfFile(fileFromBackup(raw).id), undefined)
  assert.ok(fileFromBackup(JSON.stringify({ script: st.loadScript(a), place: 'nope' }))) // older backup
})
await test('the client ID follows the account, and removing it does too', () => {
  const mine = lib.readLibrary()
  assert.equal(mine.google.clientId, 'x.apps.googleusercontent.com')
  localStorage.removeItem('sw:gclient')
  assert.equal(g.getClientId(), 'x.apps.googleusercontent.com')
  lib.mergeFromSite(JSON.stringify({ google: { clientId: '', at: mine.google.at + 1 } }), 1)
  assert.equal(g.getClientId(), '')
  lib.mergeFromSite(JSON.stringify({ google: { clientId: 'y', at: mine.google.at + 2 } }), 2)
  assert.equal(g.getClientId(), 'y')
  // A browser from before this, with an ID the account doesn't have.
  lib.editLibrary((l) => void delete l.google)
  localStorage.setItem('sw:gclient', 'old')
  g.shareClientId()
  assert.equal(lib.readLibrary().google.clientId, 'old')
})
await test('automatic backup sends only what changed, and never asks Google', async () => {
  await autoBackup()
  const writes = () => drive.calls.filter((x) => x.upload).length
  const [calls, sent] = [drive.calls.length, writes()]
  await autoBackup()
  assert.equal(drive.calls.length, calls)
  // The open file: keeping the ids moves its time, which must not count as a change.
  let open = st.loadScript(a)
  const detach = attachEditor({ getCurrent: () => open, save: (ids) => st.saveOtherScript((open = { ...open, drive: ids, updatedAt: Date.now() + 99_999 })) })
  open = { ...open, titlePage: { ...open.titlePage, title: 'Loose 2' }, updatedAt: Date.now() + 9_999 }
  st.saveOtherScript(open)
  await autoBackup()
  assert.equal(writes(), sent + 2)
  assert.deepEqual([(await all()).saved, writes()], [0, sent + 2])
  detach()
  g.disconnect()
  st.saveOtherScript({ ...open, updatedAt: Date.now() + 999_999 })
  const before = drive.calls.length
  await autoBackup()
  assert.equal(drive.calls.length, before)
})
console.log(`\n${count} checks passed`)
