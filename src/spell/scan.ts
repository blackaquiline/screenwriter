/**
 * Finds the spelling and grammar issues in a script, the screenplay way:
 *   - character names are learned from cues ("SARAH (V.O.)") and from action intros
 *     ("SARAH CONNOR (30s)"), and accepted anywhere in any case, possessives included
 *   - scene heading prefixes (INT./EXT., I/E), cue extensions (V.O., O.S., CONT'D) and
 *     other screenplay terms are never flagged
 *   - numbers, single letters, web addresses and emails are skipped
 * Each paragraph's words are worked out once and reused until that paragraph changes,
 * so long scripts stay fast.
 */
import type { Node as PMNode } from '@tiptap/pm/model'
import { cueNameRange } from '../lib/docModel'
import type { ElementType } from '../lib/types'
import { spell } from './engine'
import { grammarIssues, type Fix, type GrammarIssue } from './grammar'

export interface Token {
  word: string
  from: number
  to: number
}

export interface Issue {
  kind: 'spelling' | 'grammar'
  /** Document positions. */
  from: number
  to: number
  word: string
  /** For grammar issues. */
  message?: string
  fixes?: Fix[]
  /** What "Ignore" remembers for this script. */
  ignoreKey: string
}

interface BlockInfo {
  type: ElementType
  tokens: Token[]
  /** Character names this paragraph introduces. */
  names: string[]
  prevType: ElementType | null
  grammar: GrammarIssue[]
  /** Misspelled tokens, valid while spell.version and the names are unchanged. */
  bad?: { version: number; names: string; tokens: Token[] }
}

const cache = new WeakMap<PMNode, BlockInfo>()

/** One character per leaf (hard break) so string offsets line up with document positions. */
export const blockText = (node: PMNode) => node.textBetween(0, node.content.size, undefined, '\n')

const SCENE_PREFIX = /^\s*(?:\d+[A-Z]?\s+)?(?:INT\.?\s*\/\s*EXT\.?|EXT\.?\s*\/\s*INT\.?|I\s*\/\s*E\.?|INT\.?|EXT\.?|EST\.?)(?=\s|$)/i
const SKIP_SPANS = /(?:https?:\/\/|www\.)\S+|[\w.+-]+@[\w-]+\.[\w.-]+|\b[\w-]+\.(?:com|org|net|io|co|edu|gov)\b|#[\w.-]+#/giu
const WORD = /\p{L}[\p{L}\p{M}]*(?:[-'’]\p{L}[\p{L}\p{M}]*)*/gu
/** Character intros in action: SARAH CONNOR (30s), DR. MILES (60, rumpled). */
const INTRO = /(?<![\p{L}])(\p{Lu}[\p{Lu}'’.-]*(?:[ \t]+\p{Lu}[\p{Lu}'’.-]*){0,3})[ \t]*\((?:\d|early|mid|late|teen|twent|thirt|fort|fift|sixt|sevent|eight|nint|ageless|any age|older|younger)/gu

function tokenize(text: string, type: ElementType): { tokens: Token[]; names: string[] } {
  const names: string[] = []
  let start = 0
  if (type === 'scene') {
    const m = text.match(SCENE_PREFIX)
    if (m) start = m[0].length
  }
  if (type === 'character') {
    const m = cueNameRange(text)
    if (m) {
      names.push(m.name)
      // Check only what's outside the name: the extension, (V.O.) and so on.
      const rest = text.slice(0, m.from).replace(/\S/g, ' ') + ' '.repeat(m.to - m.from) + text.slice(m.to)
      text = rest
    }
  }
  if (type === 'action') {
    for (const m of text.matchAll(INTRO)) names.push(m[1].replace(/\.$/, ''))
  }
  const skip: [number, number][] = []
  for (const m of text.matchAll(SKIP_SPANS)) skip.push([m.index!, m.index! + m[0].length])
  const tokens: Token[] = []
  WORD.lastIndex = start
  for (let m = WORD.exec(text); m; m = WORD.exec(text)) {
    let from = m.index
    let to = from + m[0].length
    if (skip.some(([a, b]) => from < b && a < to)) continue
    const before = text[from - 1]
    const after = text[to]
    if (after && /\d/.test(after)) continue // 3rd, 10th, B12, 1990s
    if (before && /[\d_@/\\]/.test(before)) continue
    // Elisions: nothin', dogs', 'em, 'cause
    if ((after === "'" || after === '’') && /(?:in|s)$/i.test(m[0]) && !/\p{L}/u.test(text[to + 1] ?? '')) to++
    if ((before === "'" || before === '’') && !/\p{L}/u.test(text[from - 2] ?? '') && /^(em|til|bout|round|nuff|kay|sup|scuse|cause)$/i.test(m[0])) from--
    const word = text.slice(from, to)
    if (word.replace(/['’-]/g, '').length < 2) continue
    tokens.push({ word, from, to })
  }
  return { tokens, names }
}

/**
 * The paragraphs in one top-level block, with their offset inside it. A screenplay element is
 * its own paragraph (offset 0); a document's lists, quotes and tables hold several.
 */
function paragraphsIn(block: PMNode): { node: PMNode; offset: number; nested: boolean }[] {
  if (block.isTextblock) return [{ node: block, offset: 0, nested: false }]
  const out: { node: PMNode; offset: number; nested: boolean }[] = []
  block.descendants((node, pos) => {
    if (node.isTextblock) out.push({ node, offset: pos + 1, nested: true })
    return !node.isTextblock
  })
  return out
}

function analyze(node: PMNode, prevType: ElementType | null, nested = false): BlockInfo {
  let info = cache.get(node)
  // List items and table cells often start in lowercase, which only the rules for dialogue allow.
  const type = nested ? 'dialogue' : ((node.attrs.type as ElementType) ?? 'action')
  if (!info) {
    const text = blockText(node)
    const { tokens, names } = tokenize(text, type)
    info = { type, tokens, names, prevType, grammar: grammarIssues(text, type, prevType) }
    cache.set(node, info)
  } else if (info.prevType !== prevType) {
    info.prevType = prevType
    info.grammar = grammarIssues(blockText(node), type, prevType)
  }
  return info
}

/** "SARAH CONNOR" and "Mary-Kate" add sarah, connor, mary and kate. */
function nameWords(names: Iterable<string>): Set<string> {
  const out = new Set<string>()
  for (const n of names) for (const w of n.toLowerCase().replace(/’/g, "'").split(/[\s-]+/)) if (w.length > 1) out.add(w.replace(/[.']+$/, ''))
  return out
}

const isName = (names: Set<string>, word: string) => {
  const w = word.toLowerCase().replace(/’/g, "'")
  return names.has(w) || names.has(w.replace(/'s?$/, '')) || (w.includes('-') && w.split('-').every((p) => names.has(p) || p.length < 2))
}

export interface DocNames {
  words: Set<string>
  /** Changes whenever the set of names changes. */
  sig: string
}

/** Character names in the script (from cues, action intros and the cast list), split into words. */
export function scriptNames(doc: PMNode, cast: string[] = []): DocNames {
  const all = [...cast]
  let prevType: ElementType | null = null
  doc.forEach((block) => {
    for (const { node, nested } of paragraphsIn(block)) {
      const info = analyze(node, nested ? null : prevType, nested)
      prevType = nested ? null : info.type
      all.push(...info.names)
    }
  })
  const words = nameWords(all)
  return { words, sig: [...words].sort().join(' ') }
}

export interface CheckOptions {
  spelling: boolean
  grammar: boolean
}

/**
 * The issues in one paragraph: the index-th child of doc, which starts at document
 * position base. Words the dictionary hasn't answered for yet are left out, and asked about.
 */
export function blockIssues(doc: PMNode, index: number, base: number, names: DocNames, opts: CheckOptions): Issue[] {
  const prev = index > 0 ? doc.child(index - 1) : null
  const prevType = prev?.isTextblock ? ((prev.attrs.type as ElementType) ?? 'action') : null
  return paragraphsIn(doc.child(index)).flatMap(({ node, offset, nested }) => issuesOf(analyze(node, nested ? null : prevType, nested), base + offset, names, opts))
}

function issuesOf(info: BlockInfo, base: number, names: DocNames, opts: CheckOptions): Issue[] {
  const found: Issue[] = []
  if (opts.spelling) {
    let bad = info.bad && info.bad.version === spell.version && info.bad.names === names.sig ? info.bad.tokens : null
    if (!bad) {
      let pending = false
      bad = info.tokens.filter((t) => {
        if (isName(names.words, t.word)) return false
        const s = spell.status(t.word)
        if (s === 'pending') pending = true
        return s === 'bad'
      })
      // Don't keep an answer that's still waiting on the dictionary.
      info.bad = pending ? undefined : { version: spell.version, names: names.sig, tokens: bad }
    }
    for (const t of bad) found.push({ kind: 'spelling', from: base + t.from, to: base + t.to, word: t.word, ignoreKey: t.word })
  }
  if (opts.grammar) {
    for (const g of info.grammar) {
      const ignoreKey = `g:${g.key}`
      if (spell.ignored.has(ignoreKey)) continue
      if (found.some((f) => f.from < base + g.to && base + g.from < f.to)) continue
      found.push({
        kind: 'grammar',
        from: base + g.from,
        to: base + g.to,
        word: g.key.slice(g.rule.length + 1),
        message: g.message,
        fixes: g.fixes.map((f) => ({ ...f, from: base + f.from, to: base + f.to })),
        ignoreKey,
      })
    }
  }
  return found.sort((a, b) => a.from - b.from)
}

/**
 * Every issue in the document, in order. Words the dictionary hasn't answered for yet
 * are left out (and asked about); call again after spell.whenIdle() for the full list.
 */
export function collectIssues(doc: PMNode, opts: CheckOptions & { cast?: string[] }): Issue[] {
  const names = scriptNames(doc, opts.cast)
  const out: Issue[] = []
  let prevType: ElementType | null = null
  doc.forEach((block, at) => {
    for (const { node, offset, nested } of paragraphsIn(block)) {
      const info = analyze(node, nested ? null : prevType, nested)
      prevType = nested ? null : info.type
      out.push(...issuesOf(info, at + offset + 1, names, opts))
    }
  })
  return out
}
