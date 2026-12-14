import type { Node as PMNode } from '@tiptap/pm/model'
import { characterName } from './layout'
import type { Block, CastColor, ElementType, Run, RunStyle } from './types'

/** Read the editor document into plain blocks of styled runs. */
export function docToBlocks(doc: PMNode): { blocks: Block[]; positions: number[] } {
  const blocks: Block[] = []
  const positions: number[] = []
  doc.forEach((node, offset) => {
    const runs: Run[] = []
    node.forEach((child) => {
      if (child.isText) {
        const style: RunStyle = {}
        for (const m of child.marks) {
          if (m.type.name === 'bold') style.b = true
          else if (m.type.name === 'italic') style.i = true
          else if (m.type.name === 'underline') style.u = true
          else if (m.type.name === 'textStyle') {
            if (m.attrs.color) style.color = m.attrs.color
            if (m.attrs.backgroundColor) style.bg = m.attrs.backgroundColor
          }
        }
        runs.push({ text: child.text ?? '', ...style })
      } else if (child.type.name === 'hardBreak') {
        runs.push({ text: '\n' })
      }
    })
    const type = (node.attrs.type as ElementType) ?? 'action'
    blocks.push(type === 'character' && node.attrs.dual ? { type, runs, dual: true } : { type, runs })
    positions.push(offset)
  })
  return { blocks, positions }
}

type JSONNode = { type: string; attrs?: Record<string, unknown>; text?: string; marks?: { type: string; attrs?: Record<string, unknown> }[]; content?: JSONNode[] }

/** Build TipTap JSON from blocks (used by importers and the sample script). */
export function blocksToJSON(blocks: Block[]): JSONNode {
  return {
    type: 'doc',
    content: (blocks.length ? blocks : [{ type: 'scene' as ElementType, runs: [] }]).map((b) => {
      const content: JSONNode[] = []
      for (const r of b.runs) {
        const parts = r.text.split('\n')
        parts.forEach((part, idx) => {
          if (idx > 0) content.push({ type: 'hardBreak' })
          if (!part) return
          const marks: JSONNode['marks'] = []
          if (r.b) marks.push({ type: 'bold' })
          if (r.i) marks.push({ type: 'italic' })
          if (r.u) marks.push({ type: 'underline' })
          if (r.color || r.bg) marks.push({ type: 'textStyle', attrs: { color: r.color ?? null, backgroundColor: r.bg ?? null } })
          content.push(marks.length ? { type: 'text', text: part, marks } : { type: 'text', text: part })
        })
      }
      return { type: 'block', attrs: b.dual ? { type: b.type, dual: true } : { type: b.type }, content: content.length ? content : undefined }
    }),
  }
}

/** Plain helper for writing blocks by hand. */
export function plain(type: ElementType, text: string): Block {
  return { type, runs: text ? [{ text }] : [] }
}

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export interface NameMatch {
  from: number
  to: number
  name: string
}

/** Character offset of the cue name inside a character block's text. */
export function cueNameRange(text: string): NameMatch | null {
  const name = characterName(text)
  if (!name) return null
  const upper = text.toUpperCase()
  const from = upper.indexOf(name)
  if (from < 0) return null
  return { from, to: from + name.length, name }
}

/**
 * Find character names inside free text (action, dialogue). A match must be a whole
 * word and start with a capital letter, so "Max" and "MAX" count but "max" does not.
 */
export function findNamesInText(text: string, names: string[], opts: { possessive?: boolean } = {}): NameMatch[] {
  if (!names.length || !text) return []
  const sorted = [...names].sort((a, b) => b.length - a.length)
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(${sorted.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}])`, 'giu')
  const out: NameMatch[] = []
  for (const m of text.matchAll(re)) {
    const first = m[0][0]
    if (first !== first.toUpperCase()) continue
    const from = m.index!
    let to = from + m[0].length
    if (opts.possessive) to += possessiveLength(text, to, m[0])
    out.push({ from, to, name: m[0].toUpperCase() })
  }
  return out
}

/**
 * Length of a possessive ending right after a name: 's or ’s (straight or curly,
 * any case), or a lone apostrophe after a name that ends in s (James’).
 */
export function possessiveLength(text: string, at: number, name: string): number {
  const m = /^['’]([sS])?(?![\p{L}\p{N}])/u.exec(text.slice(at, at + 3))
  if (!m) return 0
  if (m[1]) return 2
  return /s$/i.test(name) ? 1 : 0
}

/* ---------- Locations ---------- */

const HEADING_PREFIX = /^\.?((?:INT\.?\s*\/\s*EXT|EXT\.?\s*\/\s*INT|I\s*\/\s*E|INT|EXT|EST)\.?)(\s+|$)/i

export interface HeadingParts {
  /** "INT. " including the space after it, or "" when the heading has no prefix. */
  prefix: string
  location: string
  /** " - DAY" including the dash, or "". */
  time: string
}

/**
 * Split a scene heading into prefix, location and time of day. The time is the part
 * after the last " - ", so "INT. HOUSE - KITCHEN - NIGHT" has the location "HOUSE - KITCHEN".
 */
export function parseHeading(text: string): HeadingParts | null {
  const m = HEADING_PREFIX.exec(text)
  if (!m) return null
  const prefix = m[0]
  const rest = text.slice(prefix.length)
  const dash = rest.lastIndexOf(' - ')
  const location = (dash >= 0 ? rest.slice(0, dash) : rest).replace(/\s+$/, '')
  return { prefix, location, time: rest.slice(location.length) }
}

export interface LocationEntry {
  name: string
  /** Number of scenes set there. */
  scenes: number
  firstBlock: number
}

/** Locations found in scene headings, in order of first appearance. */
export function detectLocations(blocks: Block[]): LocationEntry[] {
  const map = new Map<string, LocationEntry>()
  blocks.forEach((b, i) => {
    if (b.type !== 'scene') return
    const name = parseHeading(b.runs.map((r) => r.text).join(''))
      ?.location.toUpperCase()
      .replace(/\s+/g, ' ')
    if (!name) return
    const e = map.get(name)
    if (e) e.scenes++
    else map.set(name, { name, scenes: 1, firstBlock: i })
  })
  return [...map.values()]
}

/** Apply a style to [from, to) of a run list, without overriding colors the writer set by hand. */
export function applyStyleToRange(runs: Run[], from: number, to: number, style: CastColor): Run[] {
  const out: Run[] = []
  let offset = 0
  for (const run of runs) {
    const rs = offset
    const re = offset + run.text.length
    offset = re
    if (re <= from || rs >= to) {
      out.push(run)
      continue
    }
    const s = Math.max(from, rs) - rs
    const e = Math.min(to, re) - rs
    if (s > 0) out.push({ ...run, text: run.text.slice(0, s) })
    out.push({
      ...run,
      text: run.text.slice(s, e),
      color: run.color ?? style.color,
      bg: run.bg ?? style.bg,
    })
    if (e < run.text.length) out.push({ ...run, text: run.text.slice(e) })
  }
  return out
}

export interface ColorOptions {
  cast: Record<string, CastColor>
  autoColor: boolean
  autoColorInText: boolean
}

/** Bake automatic character colors into blocks (for export). */
export function applyCastColors(blocks: Block[], opts: ColorOptions): Block[] {
  if (!opts.autoColor) return blocks
  const colored = Object.keys(opts.cast).filter((n) => opts.cast[n].color || opts.cast[n].bg)
  if (!colored.length) return blocks
  return blocks.map((b) => {
    const text = b.runs.map((r) => r.text).join('')
    let runs = b.runs
    if (b.type === 'character') {
      const m = cueNameRange(text)
      if (m && opts.cast[m.name]) runs = applyStyleToRange(runs, m.from, m.to, opts.cast[m.name])
    } else if (opts.autoColorInText && (b.type === 'action' || b.type === 'dialogue' || b.type === 'parenthetical')) {
      for (const m of findNamesInText(text, colored, { possessive: true })) runs = applyStyleToRange(runs, m.from, m.to, opts.cast[m.name])
    }
    return runs === b.runs ? b : { ...b, runs }
  })
}

export function stripColors(blocks: Block[]): Block[] {
  return blocks.map((b) => ({ ...b, runs: b.runs.map(({ color: _c, bg: _b, ...rest }) => rest) }))
}

export interface CastEntry {
  name: string
  cues: number
  firstBlock: number
}

export function detectCast(blocks: Block[]): CastEntry[] {
  const map = new Map<string, CastEntry>()
  blocks.forEach((b, i) => {
    if (b.type !== 'character') return
    const name = characterName(b.runs.map((r) => r.text).join(''))
    if (!name) return
    const e = map.get(name)
    if (e) e.cues++
    else map.set(name, { name, cues: 1, firstBlock: i })
  })
  return [...map.values()].sort((a, b) => b.cues - a.cues || a.firstBlock - b.firstBlock)
}
