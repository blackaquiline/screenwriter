import { importFountain } from './fountain'
import type { Block, ElementType } from './types'

/**
 * Turn screenplay text copied from another app (Arc Studio, Final Draft, WriterDuet,
 * Celtx, Google Docs, a PDF, or Fountain) into typed blocks.
 *
 * Most apps copy one paragraph per line with no blank lines and no indentation, so
 * elements are recognised by their shape: sluglines, ALL-CAPS cues followed by speech,
 * (parentheticals), and transitions ending in "TO:". Text with blank lines between
 * paragraphs (Fountain, PDF copies) is read with the Fountain rules instead, with
 * wrapped lines joined back together.
 */

const SCENE_RE = /^(INT|EXT|EST|INT\.?\/EXT|I\/E)[. ]/i
const TRANSITION_RE = /^(?:[A-Z0-9 .'-]+ TO:|FADE (?:IN|OUT|TO BLACK)[.:]?|CUT TO BLACK[.:]?|THE END\.?)$/
const NOISE_RE = /^(?:\(MORE\)|\(?CONTINUED\)?:?|\d+\.?|CONTINUED:\s*\(\d+\))$/i

function isCue(line: string, next: string | undefined): boolean {
  const core = line.replace(/\(.*?\)/g, '').replace(/\^$/, '').trim()
  if (!core || core.length > 38) return false
  if (!/[A-Z]/.test(core) || /[a-z]/.test(core)) return false
  if (/[.!?:,;]$/.test(core) && !/\.$/.test(core.split(' ').pop()!)) return false
  if (SCENE_RE.test(line) || TRANSITION_RE.test(line)) return false
  return next !== undefined && next.trim() !== ''
}

function cleanScene(line: string): string {
  // Drop scene numbers on either side, e.g. "12 INT. HOUSE - DAY 12" or "INT. HOUSE - DAY #12#".
  return line
    .replace(/\s*#[^#]*#\s*$/, '')
    .replace(/^\d+[A-Z]?\s+(?=(INT|EXT|EST|I\/E))/i, '')
    .replace(/\s+\d+[A-Z]?$/, '')
    .trim()
}

const block = (type: ElementType, text: string): Block => ({ type, runs: text ? [{ text }] : [] })

export function looksLikeScreenplay(text: string): boolean {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (lines.length < 2) return false
  return lines.some((l, i) => SCENE_RE.test(l) || TRANSITION_RE.test(l) || isCue(l, lines[i + 1]))
}

export function parsePastedScreenplay(raw: string): Block[] {
  const text = raw.replace(/\r\n?/g, '\n').replace(/ /g, ' ').replace(/\t/g, '    ')
  const hasBlankLines = /\n[ \t]*\n/.test(text.trim())

  if (hasBlankLines) {
    // Join hard-wrapped lines inside a paragraph, but keep the lines of a speech apart.
    const paras = text.split(/\n[ \t]*\n/)
    const joined = paras
      .map((p) => {
        const lines = p.split('\n').map((l) => l.trim()).filter((l) => l && !NOISE_RE.test(l))
        if (!lines.length) return ''
        if (isCue(lines[0], lines[1])) {
          const out = [lines[0]]
          let speech = ''
          for (const l of lines.slice(1)) {
            if (l.startsWith('(')) {
              if (speech) out.push(speech)
              speech = ''
              out.push(l)
            } else speech = speech ? `${speech} ${l}` : l
          }
          if (speech) out.push(speech)
          return out.join('\n')
        }
        if (lines.length === 1 || SCENE_RE.test(lines[0])) return lines.join('\n')
        return lines.join(' ')
      })
      .filter(Boolean)
    const { blocks } = importFountain(joined.join('\n\n'))
    return blocks.map((b) => (b.type === 'scene' ? { ...b, runs: b.runs.map((r) => ({ ...r, text: cleanScene(r.text) })) } : b))
  }

  // One paragraph per line.
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l && !NOISE_RE.test(l))
  const out: Block[] = []
  let prev: ElementType | null = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const next = lines[i + 1]
    let type: ElementType
    if (SCENE_RE.test(line) || /^\.[A-Z]/.test(line)) type = 'scene'
    else if (TRANSITION_RE.test(line) || /^>[^<]*$/.test(line)) type = 'transition'
    else if (/^\(.*\)$/.test(line) && (prev === 'character' || prev === 'dialogue' || prev === 'parenthetical')) type = 'parenthetical'
    else if (prev === 'character' || prev === 'parenthetical') type = 'dialogue'
    else if (isCue(line, next) || line.startsWith('@')) type = 'character'
    else type = 'action'

    let t = line
    if (type === 'scene') t = cleanScene(line.replace(/^\./, ''))
    if (type === 'transition') t = line.replace(/^>\s*/, '')
    if (type === 'character') t = line.replace(/^@/, '')
    out.push(block(type, t))
    prev = type
  }
  return out
}
