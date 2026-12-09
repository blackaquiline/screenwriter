/**
 * Full WordHippo thesaurus results for the Thesaurus tab in the right panel.
 *
 * WordHippo has no public API and browsers block cross-origin requests to it, so the
 * Worker fetches the public "another word for" page and turns it into JSON: every sense
 * (part of speech, meaning, example) with all of its words. Words WordHippo hides behind
 * "more" are kept too, flagged so the app can show them the same way.
 *
 * This reads WordHippo's page markup, which can change without notice. If it does, or
 * WordHippo refuses the request, the endpoint answers { error } and the app falls back to
 * the Datamuse synonyms from /api/thesaurus with a link to the WordHippo page.
 */

export interface HippoSense {
  /** Adjective, Noun, Verb... */
  pos: string
  /** The meaning WordHippo gives for this group, when it has one. */
  meaning: string
  /** Words shown straight away. */
  words: string[]
  /** Looser words WordHippo shows after "more". */
  more: string[]
  example: string
}

export interface HippoResult {
  word: string
  senses: HippoSense[]
  source: string
}

const WORD_RE = /^[\p{L}][\p{L}'’ -]{0,39}$/u
const CACHE_SECONDS = 60 * 60 * 24 * 7

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', mdash: '-', ndash: '-' }

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : m
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })
}

const text = (html: string) => decode(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim()

export const hippoUrl = (word: string) => `https://www.wordhippo.com/what-is/another-word-for/${encodeURIComponent(word.toLowerCase().replace(/ /g, '_'))}.html`

/** Pull every sense out of a WordHippo "another word for" page. Exported for testing. */
export function parseWordHippo(html: string): HippoSense[] {
  const senses: HippoSense[] = []
  const chunks = html.split(/<div class="wordtype"[^>]*>/).slice(1)
  for (const chunk of chunks) {
    const pos = text(chunk.slice(0, chunk.indexOf('<')))
    // The page ends with "Nearby Words" and other non-thesaurus lists.
    if (!pos || /nearby/i.test(pos)) continue
    const meaning = text(/<div class="tabdesc">([\s\S]*?)<\/div>/.exec(chunk)?.[1] ?? '')
    const exampleAt = chunk.indexOf('class="tabexample"')
    const body = exampleAt >= 0 ? chunk.slice(0, exampleAt) : chunk
    const example = exampleAt >= 0 ? text(/class="tabexample"[^>]*>([\s\S]*?)<\/div>/.exec(chunk.slice(exampleAt - 20))?.[1] ?? '') : ''
    const words: string[] = []
    const more: string[] = []
    const seen = new Set<string>()
    const re = /<div class="wb"([^>]*)>\s*<a [^>]*>([\s\S]*?)<\/a>/g
    for (let m = re.exec(body); m; m = re.exec(body)) {
      const w = text(m[2])
      if (!w || seen.has(w)) continue
      seen.add(w)
      ;(/\bid="wd-/.test(m[1]) ? more : words).push(w)
    }
    if (words.length || more.length) senses.push({ pos, meaning, words, more, example })
  }
  return senses
}

const json = (body: unknown, status = 200, cache = true) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': cache ? `public, max-age=${CACHE_SECONDS}` : 'no-store',
    },
  })

export async function handleWordHippo(request: Request): Promise<Response> {
  if (request.method !== 'GET') return json({ error: 'method' }, 405, false)
  const raw = (new URL(request.url).searchParams.get('word') ?? '').trim().toLowerCase().replace(/’/g, "'")
  if (!WORD_RE.test(raw)) return json({ error: 'bad_word' }, 400, false)
  const source = hippoUrl(raw)
  try {
    const res = await fetch(source, {
      headers: {
        'user-agent': 'Mozilla/5.0 (compatible; ScreenwriterThesaurus/1.0)',
        accept: 'text/html',
      },
      cf: { cacheTtl: CACHE_SECONDS, cacheEverything: true },
    } as RequestInit)
    if (res.status === 404) return json({ word: raw, senses: [], source } satisfies HippoResult)
    if (!res.ok) return json({ error: 'unavailable', status: res.status, source }, 502, false)
    const html = await res.text()
    const senses = parseWordHippo(html)
    // A real page always has its title; anything else (a block or challenge page) is an error.
    if (!senses.length && !/another word for/i.test(html)) return json({ error: 'unavailable', source }, 502, false)
    return json({ word: raw, senses, source } satisfies HippoResult)
  } catch {
    return json({ error: 'unavailable', source }, 502, false)
  }
}
