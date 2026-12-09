/**
 * Synonyms for the editor's right-click thesaurus, from the free Datamuse API
 * (https://www.datamuse.com/api/, word data from WordNet).
 *
 * The app calls /api/thesaurus?word=... instead of Datamuse directly so the
 * browser never talks to a third party, results are cached at Cloudflare's
 * edge, and the API key Datamuse says it will require from February 1, 2027
 * can be added here (as a Worker secret) without touching the app.
 *
 * WordHippo has no public API, so the app only links to it ("Look up on
 * WordHippo") and never fetches from it.
 */

/** A single word or short phrase: letters (any language), apostrophes, hyphens and spaces. */
const WORD_RE = /^[\p{L}][\p{L}'’ -]{0,39}$/u
const MAX = 14
const CACHE_SECONDS = 60 * 60 * 24 * 7

interface DatamuseWord {
  word: string
  score?: number
  tags?: string[]
}

export interface ThesaurusResult {
  word: string
  synonyms: string[]
  related: string[]
}

const json = (body: unknown, status = 200, cache = true) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': cache ? `public, max-age=${CACHE_SECONDS}` : 'no-store',
    },
  })

async function datamuse(params: string): Promise<DatamuseWord[]> {
  const url = `https://api.datamuse.com/words?${params}`
  const res = await fetch(url, { cf: { cacheTtl: CACHE_SECONDS, cacheEverything: true } } as RequestInit)
  if (!res.ok) throw new Error(`datamuse ${res.status}`)
  return (await res.json()) as DatamuseWord[]
}

export async function handleThesaurus(request: Request): Promise<Response> {
  if (request.method !== 'GET') return json({ error: 'method' }, 405, false)
  const raw = (new URL(request.url).searchParams.get('word') ?? '').trim().toLowerCase().replace(/’/g, "'")
  if (!WORD_RE.test(raw)) return json({ error: 'bad_word' }, 400, false)
  const q = encodeURIComponent(raw)
  try {
    // rel_syn: strict WordNet synonyms. ml ("means like"): broader, ranked by closeness; tagged "syn" when also a synonym.
    const [syn, ml] = await Promise.all([datamuse(`rel_syn=${q}&max=${MAX}`), datamuse(`ml=${q}&max=40`)])
    const seen = new Set([raw])
    const take = (w: string, into: string[]) => {
      if (seen.has(w) || into.length >= MAX) return
      seen.add(w)
      into.push(w)
    }
    const synonyms: string[] = []
    for (const w of syn) take(w.word, synonyms)
    for (const w of ml) if (w.tags?.includes('syn')) take(w.word, synonyms)
    // Only fill with looser matches when there are few real synonyms.
    const related: string[] = []
    if (synonyms.length < 6) for (const w of ml) if (related.length < MAX - synonyms.length) take(w.word, related)
    const out: ThesaurusResult = { word: raw, synonyms, related }
    return json(out)
  } catch {
    return json({ error: 'unavailable' }, 502, false)
  }
}
