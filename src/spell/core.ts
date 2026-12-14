/**
 * The spell checker's dictionary logic: whether a word is spelled right, and ranked
 * suggestions for one that isn't. Runs inside a Web Worker (spell.worker.ts) so loading
 * the dictionary and building suggestions never slows down typing.
 *
 * Words come from a Hunspell dictionary (SCOWL English, checked with nspell). Hunspell's
 * own suggestions are good at finding candidates but poor at ordering them ("teh" gives
 * "ten" before "the"), so candidates are re-ranked here by a typing-aware edit distance
 * (swapped letters, doubled letters, neighboring keys and a missing apostrophe cost less
 * than other typos) plus how common each word is in film and TV dialogue.
 */
import { COMMON_FIXES, EXTRA_WORDS, SCREENPLAY_WORDS, SPOKEN_WORDS } from './words'

export interface Dictionary {
  correct(word: string): boolean
  suggest(word: string): string[]
  add(word: string, model?: string): unknown
  remove(word: string): unknown
}

export const normalize = (w: string) => w.replace(/’/g, "'")

export class Speller {
  private rank = new Map<string, number>()
  private extra = new Set<string>()
  private dict: Dictionary

  /**
   * extra: more words for the dictionary (SCOWL's rarer words), one per line.
   * vocab: the lines of en-vocab.txt (brands, slang, jargon), "word" or "word/model" separated by spaces.
   */
  constructor(dict: Dictionary, freq: string[], extra: string[] = [], vocab: string[] = []) {
    this.dict = dict
    for (const w of extra) if (w) dict.add(w)
    for (const e of EXTRA_WORDS) this.addWord(e)
    for (const line of vocab) if (!line.startsWith('#')) for (const e of line.split(/\s+/)) if (e) this.addWord(e)
    freq.forEach((w, i) => this.rank.has(w) || this.rank.set(w, i))
  }

  /**
   * Add "word" or "word/model". A lowercase word is accepted in any case (glock, Glock, GLOCK);
   * a mixed-case one (iPhone) as written and in lowercase; an all-caps one (FBI) only in capitals.
   * A lowercase word whose capitalized form is in the dictionary (frisbee, Frisbee) takes that
   * form's endings (frisbees).
   */
  private addWord(entry: string) {
    const [word, given] = entry.split('/')
    if (!word) return
    const dict = this.dict
    const add = (w: string) => {
      const cap = w[0].toUpperCase() + w.slice(1)
      let model = given && dict.correct(given) ? given : undefined
      if (!model && w === w.toLowerCase() && cap !== w && !dict.correct(w) && dict.correct(cap)) model = cap
      if (model) dict.add(w, model)
      else dict.add(w)
    }
    add(word)
    const lower = word.toLowerCase()
    if (lower !== word && word !== word.toUpperCase()) add(lower)
  }

  /** Words the person added to their dictionary. */
  setExtra(words: Iterable<string>) {
    this.extra = new Set([...words].map((w) => normalize(w).toLowerCase()))
  }

  private known(w: string): boolean {
    if (!w) return false
    const lower = w.toLowerCase()
    return this.dict.correct(w) || this.extra.has(lower) || SPOKEN_WORDS.has(lower) || SCREENPLAY_WORDS.has(lower)
  }

  /** Is this word spelled right? Handles possessives, dropped g's, hyphens and stretched-out words. */
  correct(word: string): boolean {
    const w = normalize(word)
    if (this.known(w)) return true
    // Hunspell knows "John's" but not "dogs'" and not names added by the person.
    if (/'s$/i.test(w) && this.known(w.slice(0, -2))) return true
    if (/s'$/i.test(w) && this.known(w.slice(0, -1))) return true
    // Dialogue: nothin', somethin', goin'
    if (/in'$/i.test(w) && this.known(w.slice(0, -1) + (w === w.toUpperCase() ? 'G' : 'g'))) return true
    if (/^'/.test(w) && w.length > 2 && this.known(w.slice(1))) return true
    if (w.endsWith("'") && this.known(w.slice(0, -1))) return true
    // Hyphenated words: each part must be a word (re-enter, forty-two, half-naked).
    if (w.includes('-')) {
      const parts = w.split('-')
      if (parts.every((p) => p && (this.known(p) || p.length === 1))) return true
    }
    // Stretched-out words: Nooooo, Ahhhh, Sooo.
    if (/(\p{L})\1\1/iu.test(w)) {
      const one = w.replace(/(\p{L})\1+/giu, '$1')
      const two = w.replace(/(\p{L})\1+/giu, '$1$1')
      if (this.known(one) || this.known(two) || this.correct(two)) return true
    }
    return false
  }

  /** Ranked suggestions, best first, in the case of the word that was typed. */
  suggest(word: string, max = 8): string[] {
    const w = normalize(word)
    const lower = w.toLowerCase()
    if (!/\p{L}/u.test(lower)) return []
    const cands = new Map<string, number>()
    const consider = (c: string, bonus = 0) => {
      if (!c || c.toLowerCase() === lower) return
      const key = c
      // Names and acronyms only when nothing ordinary fits: "aswell" is "as well", not "Aspell".
      const caps = c !== c.toLowerCase() && w === lower ? (c === c.toUpperCase() ? 1 : 0.6) : 0
      const score = editCost(lower, c.toLowerCase()) + this.freqCost(c) + caps - bonus
      const prev = cands.get(key)
      if (prev === undefined || score < prev) cands.set(key, score)
    }

    const fix = COMMON_FIXES[lower]
    if (fix) consider(fix, 10)

    // Hyphenated or stretched-out words: fix each part, or collapse the repeated letters.
    if (lower.includes('-')) {
      const parts = w.split('-')
      const fixed = parts.map((p) => (this.correct(p) ? p : (this.suggest(p, 1)[0] ?? p)))
      if (fixed.some((p, i) => p !== parts[i])) consider(fixed.join('-').toLowerCase(), 0.5)
      consider(lower.replace(/-/g, ''))
      consider(lower.replace(/-/g, ' '))
    }

    // Hunspell's candidates (they include its replacement table and phonetic matches).
    for (const c of this.dict.suggest(lower)) consider(c)
    if (w !== lower) for (const c of this.dict.suggest(w)) consider(c)

    // Everything one typo away that is a real word, and two typos away that is a common one.
    const alphabet = "abcdefghijklmnopqrstuvwxyz'"
    const e1 = edits1(lower, alphabet)
    for (const c of e1) if (this.rank.has(c) || this.known(c)) consider(c)
    if (lower.length <= 11) {
      for (const a of e1) for (const c of edits1(a, alphabet)) if (this.rank.has(c) && (this.rank.get(c)! < 30000 || this.known(c))) consider(c)
    }

    // Two words run together: "infront", "whatif".
    for (let i = 2; i < lower.length - 1; i++) {
      const a = lower.slice(0, i)
      const b = lower.slice(i)
      const ra = this.rank.get(a)
      const rb = this.rank.get(b)
      if (ra !== undefined && rb !== undefined && ra < 10000 && rb < 10000 && okPart(a) && okPart(b) && this.known(a) && this.known(b)) {
        cands.set(`${a} ${b}`, 0.3 + Math.max(this.freqCost(a), this.freqCost(b)) + 0.8)
      }
    }

    const sorted = [...cands.entries()]
      .sort((x, y) => x[1] - y[1])
      .map(([c]) => c)
      .filter((c) => c === fix || (c.length > 1 ? c.length > 2 || (this.rank.get(c.toLowerCase()) ?? 1e9) < 500 : c === 'a' || c === 'I'))
      .filter((c) => c === fix || c.split(' ').every((p) => this.correct(p)))
    // "It" and "it": keep one, in the case of what was typed.
    const seen = new Set<string>()
    const out: string[] = []
    for (const c of sorted) {
      const k = c.toLowerCase()
      if (seen.has(k)) continue
      seen.add(k)
      out.push(matchCase(w, sorted.includes(k) && k !== 'i' ? k : c))
      if (out.length >= max) break
    }
    return out
  }

  private freqCost(w: string): number {
    const r = this.rank.get(w.toLowerCase())
    return r === undefined ? 1.25 : 0.1 * Math.log(r + 2)
  }
}

/** Keep the case of what was typed: WALKD -> WALKED, Walkd -> Walked. Proper nouns keep their own capitals. */
export function matchCase(original: string, s: string): string {
  const upper = (x: string) => x === x.toUpperCase() && x !== x.toLowerCase()
  if (original.length > 1 && upper(original)) return s.toUpperCase()
  if (s !== s.toLowerCase()) return s
  if (upper(original[0] ?? '')) return s[0].toUpperCase() + s.slice(1)
  return s
}

const SHORT_WORDS = new Set('in on at of to up as be by do go he if is it me my no or so us we an am'.split(' '))
const okPart = (p: string) => p.length > 2 || SHORT_WORDS.has(p)

function edits1(w: string, alphabet: string): Set<string> {
  const out = new Set<string>()
  for (let i = 0; i <= w.length; i++) {
    const a = w.slice(0, i)
    const b = w.slice(i)
    if (b) out.add(a + b.slice(1))
    if (b.length > 1) out.add(a + b[1] + b[0] + b.slice(2))
    for (const ch of alphabet) {
      if (b) out.add(a + ch + b.slice(1))
      out.add(a + ch + b)
    }
  }
  out.delete(w)
  return out
}

/* ---------- Typing-aware edit distance ---------- */

const ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm']
const KEY_POS = new Map<string, [number, number]>()
ROWS.forEach((row, r) => [...row].forEach((ch, c) => KEY_POS.set(ch, [r, c + r * 0.5])))
const VOWELS = new Set('aeiouy')

function subCost(a: string, b: string): number {
  if (a === b) return 0
  if (VOWELS.has(a) && VOWELS.has(b)) return 0.65
  const pa = KEY_POS.get(a)
  const pb = KEY_POS.get(b)
  if (pa && pb && Math.abs(pa[0] - pb[0]) <= 1 && Math.abs(pa[1] - pb[1]) <= 1) return 0.7
  // Sound-alike letters: c/k/s, f/v, g/j, m/n.
  const pair = a < b ? a + b : b + a
  if (['ck', 'cs', 'ks', 'fv', 'gj', 'mn', 'sz', 'dt'].includes(pair)) return 0.75
  return 1
}

/** Cost of adding or dropping ch between prev and next: doubled letters and apostrophes are cheap. */
function indelCost(ch: string, prev: string | undefined, next: string | undefined): number {
  if (ch === "'" || ch === ' ' || ch === '-') return 0.3
  if (ch === prev || ch === next) return 0.45
  if (VOWELS.has(ch)) return 0.85
  return 1
}

/** Weighted Damerau-Levenshtein distance from what was typed (a) to a candidate (b). */
export function editCost(a: string, b: string): number {
  const n = a.length
  const m = b.length
  const d: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = 1; i <= n; i++) d[i][0] = d[i - 1][0] + indelCost(a[i - 1], a[i - 2], a[i])
  for (let j = 1; j <= m; j++) d[0][j] = d[0][j - 1] + indelCost(b[j - 1], b[j - 2], b[j])
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      let v = Math.min(
        d[i - 1][j] + indelCost(a[i - 1], a[i - 2], a[i]), // typed an extra letter
        d[i][j - 1] + indelCost(b[j - 1], b[j - 2], b[j]), // missed a letter
        d[i - 1][j - 1] + subCost(a[i - 1], b[j - 1]),
      )
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] && a[i - 1] !== a[i - 2]) v = Math.min(v, d[i - 2][j - 2] + 0.55)
      d[i][j] = v
    }
  }
  // A wrong first letter is a rarer typo than one in the middle.
  return d[n][m] + (a[0] !== b[0] ? 0.25 : 0)
}
