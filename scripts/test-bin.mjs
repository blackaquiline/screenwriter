// Checks the recycle bin's rules, how project icons are kept, and the site's side of them against the real worker code with a throwaway database.
// Run with: npm run test:bin
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { convertV4MiniflareOptions, Miniflare } from 'miniflare'

const bundled = async (contents) => (await build({ stdin: { contents, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, format: 'esm', platform: 'browser', target: 'es2022', write: false })).outputFiles[0].text
const model = await import(`data:text/javascript;base64,${Buffer.from(await bundled("export * from './src/lib/libraryModel'")).toString('base64')}`)
const { BIN_DAYS, BIN_MAX, binOf, binOverdue, daysLeft, emptyLibrary, inBin, isDeleted, isGone, mergeLibraries, parseLibrary } = model

let count = 0
const test = async (name, fn) => {
  await fn()
  count++
  console.log('ok  ', name)
}
const DAY = 86_400_000
const T = 1_800_000_000_000
const lib = (bin) => ({ ...emptyLibrary(), bin })

await test('a file is deleted unless it was changed after that', () => {
  const l = lib({ a: { deletedAt: T, at: T } })
  assert.ok(inBin(l, { id: 'a', updatedAt: T }))
  assert.ok(!isDeleted(l, { id: 'a', updatedAt: T + 1 }))
  assert.ok(!isDeleted(l, { id: 'b', updatedAt: T }))
})
await test('the newest of a deletion and a restore wins, on either side', () => {
  const [deleted, restored, again] = [lib({ a: { deletedAt: T, at: T } }), lib({ a: { at: T + 5 } }), lib({ a: { deletedAt: T + 9, at: T + 9 } })]
  const f = { id: 'a', updatedAt: T - 1 }
  for (const m of [mergeLibraries(deleted, restored), mergeLibraries(restored, deleted)]) assert.ok(!isDeleted(m, f))
  for (const m of [mergeLibraries(again, restored), mergeLibraries(restored, again)]) assert.ok(inBin(m, f))
})
await test('emptying an overdue file never beats a restore made elsewhere', () => {
  const f = { id: 'a', updatedAt: T - 1 }
  const expired = lib({ a: { deletedAt: T, gone: true, at: T + 1 } })
  assert.ok(isGone(mergeLibraries(expired, lib({ a: { deletedAt: T, at: T } })), f))
  assert.ok(!isDeleted(mergeLibraries(expired, lib({ a: { at: T + 60_000 } })), f))
})
await test('files leave after 14 days, and the oldest past 100', () => {
  const files = Array.from({ length: BIN_MAX + 2 }, (_, i) => ({ id: `f${i}`, updatedAt: T }))
  const l = lib(Object.fromEntries(files.map((f, i) => [f.id, { deletedAt: T + i, at: T + i }])))
  assert.deepEqual(binOverdue(l, files, T + 1000).map((f) => f.id), ['f1', 'f0'])
  assert.equal(binOf(l, files)[0].id, `f${BIN_MAX + 1}`)
  const one = lib({ a: { deletedAt: T, at: T } })
  const a = [{ id: 'a', updatedAt: T }]
  assert.equal(binOverdue(one, a, T + BIN_DAYS * DAY - 1).length, 0)
  assert.equal(binOverdue(one, a, T + BIN_DAYS * DAY).length, 1)
  assert.deepEqual([daysLeft(T, T), daysLeft(T, T + 13.5 * DAY), daysLeft(T, T + 20 * DAY)], [14, 1, 0])
})
await test('marks survive being stored, and broken ones are left out', () => {
  const bin = { a: { deletedAt: T, gone: true, at: T }, b: { at: T }, c: { deletedAt: 'x' } }
  assert.deepEqual(parseLibrary(JSON.stringify({ bin })).bin, { a: bin.a, b: bin.b })
  assert.deepEqual(parseLibrary('{"containers":{}}').bin, {})
})

await test("a project's icon and color survive being stored, and the newest choice wins", () => {
  const p = { kind: 'project', name: 'Pilot', createdAt: T, at: T }
  const mine = { ...emptyLibrary(), containers: { p: { ...p, icon: 'film', color: '#2f9e64', at: T + 1 } } }
  const theirs = { ...emptyLibrary(), containers: { p: { ...p, icon: '\u{1F984}', at: T + 2 } } }
  assert.deepEqual(parseLibrary(JSON.stringify(mine)).containers, mine.containers)
  for (const m of [mergeLibraries(mine, theirs), mergeLibraries(theirs, mine)]) assert.deepEqual(m.containers.p, theirs.containers.p)
})

const mf = new Miniflare(
  convertV4MiniflareOptions({
    modules: true,
    script: await bundled("import { handleCloud } from './worker/cloud'\nexport default { fetch: (r, env) => handleCloud(r, env.CLOUD, 'ann', false) }"),
    compatibilityDate: '2025-06-01',
    d1Databases: ['CLOUD'],
  }),
)
const api = async (path, method = 'GET', body) => {
  const r = await mf.dispatchFetch(`https://site.test/api/cloud${path}`, { method, ...(body && { body: JSON.stringify(body) }) })
  return { status: r.status, ...(await r.json()) }
}
const id = (i) => `script${String(i).padStart(3, '0')}`
const save = (i, updatedAt = T) => api(`/scripts/${id(i)}?base=0`, 'PUT', { id: id(i), updatedAt, titlePage: { title: `S${i}` } })
let rev = 0
const saveBin = async (bin) => (rev = (await api(`/library?base=${rev}`, 'PUT', lib(bin))).rev)

try {
  await test('files in the bin leave room for new ones on the site', async () => {
    for (let i = 0; i < 25; i++) assert.equal((await save(i)).status, 200)
    assert.equal((await save(25)).status, 507)
    await saveBin({ [id(0)]: { deletedAt: T, at: T } })
    assert.equal((await save(25)).status, 200)
    assert.equal((await save(26)).status, 507)
    const { usage, scripts } = await api('')
    assert.deepEqual([usage.scripts, usage.binned, scripts.length], [25, 1, 26])
  })
  await test('a deleted file can still be saved for the first time, but there is a limit overall', async () => {
    const bin = Object.fromEntries(Array.from({ length: 140 }, (_, i) => [id(i + 100), { deletedAt: T, at: T }]))
    await saveBin({ [id(0)]: { deletedAt: T, at: T }, ...bin })
    for (let i = 100; i < 199; i++) assert.equal((await save(i)).status, 200)
    assert.equal((await save(199)).status, 507)
  })
  await test('emptying the bin keeps a version saved after the file was deleted', async () => {
    await api(`/scripts/${id(1)}?before=${T - 1}`, 'DELETE')
    assert.equal((await api(`/scripts/${id(1)}`)).status, 200)
    assert.equal((await api(`/scripts/${id(1)}?before=x`, 'DELETE')).status, 400)
    await api(`/scripts/${id(1)}?before=${T}`, 'DELETE')
    assert.equal((await api(`/scripts/${id(1)}`)).status, 404)
    await api(`/scripts/${id(2)}`, 'DELETE')
    assert.equal((await api(`/scripts/${id(2)}`)).status, 404)
  })
} finally {
  await mf.dispose()
}
console.log(`${count} checks passed`)
