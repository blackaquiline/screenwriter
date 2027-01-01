// A small stand-in for the parts of the Google Drive API the app uses.
export function fakeDrive() {
  const files = new Map()
  const calls = []
  let n = 0
  let clock = 1_800_000_000_000
  const reply = (status, body) => ({ status, body: typeof body === 'string' ? body : JSON.stringify(body) })
  /** Trashing a folder trashes what is in it, like Drive. */
  const trashed = (f) => !!f && (f.trashed || trashed(files.get(f.parents?.[0])))
  const view = (f) => ({ ...f, trashed: trashed(f), content: undefined })
  const handle = (method, href, body = '') => {
    const url = new URL(href)
    const id = url.pathname.match(/\/files\/([^/]+)/)?.[1]
    calls.push({ method, id, upload: url.pathname.startsWith('/upload') })
    if (id && !files.has(id)) return reply(404, 'File not found')
    if (method === 'GET' && !id) return reply(200, { files: [...files.values()].filter((f) => !trashed(f)).map(view) })
    if (method === 'GET') return url.searchParams.get('alt') === 'media' ? reply(200, files.get(id).content) : reply(200, view(files.get(id)))
    let meta
    let content
    if (url.pathname.startsWith('/upload')) {
      const parts = body.split(/\r\n\r\n/)
      meta = JSON.parse(parts[1].split('\r\n--')[0])
      content = body.slice(body.indexOf('\r\n\r\n', body.indexOf(parts[1])) + 4).replace(/\r\n--sw\w+--$/, '')
    } else meta = JSON.parse(body)
    const f = id ? files.get(id) : { id: `d${++n}` }
    Object.assign(f, meta, content !== undefined && { content }, { modifiedTime: new Date((clock += 1000)).toISOString() })
    if (url.searchParams.has('addParents')) {
      if (url.searchParams.get('removeParents') !== f.parents[0]) return reply(400, 'Not in that folder')
      f.parents = [url.searchParams.get('addParents')]
    }
    files.set(f.id, f)
    return reply(200, view(f))
  }
  const pathOf = (f) => (f.parents?.[0] && files.has(f.parents[0]) ? `${pathOf(files.get(f.parents[0]))}/` : '') + f.name
  return { files, calls, handle, paths: () => [...files.values()].filter((f) => !trashed(f)).map(pathOf).sort(), find: (name) => [...files.values()].find((f) => f.name === name && !trashed(f)) }
}
