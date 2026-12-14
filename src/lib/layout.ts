import { DUAL_RIGHT_COLUMN, DUAL_SPECS, ELEMENT_SPECS, PAGE, type Block, type ElementType, type Run } from './types'

/** One wrapped line of a block: [start, end) character offsets into the block's text. */
export interface WrappedLine {
  start: number
  end: number
}

export function blockText(block: Block): string {
  return block.runs.map((r) => r.text).join('')
}

/**
 * Greedy word wrap that mirrors how the browser wraps monospace text
 * (break at spaces, after hyphens, or mid-word when a word is too long).
 */
export function wrapText(text: string, width: number): WrappedLine[] {
  const lines: WrappedLine[] = []
  let paraStart = 0
  const paras = text.split('\n')
  for (const para of paras) {
    const base = paraStart
    paraStart += para.length + 1
    if (para.length === 0) {
      lines.push({ start: base, end: base })
      continue
    }
    let pos = 0
    while (pos < para.length) {
      if (para.length - pos <= width) {
        lines.push({ start: base + pos, end: base + para.length })
        break
      }
      let lineEnd = -1
      let next = -1
      for (let i = Math.min(pos + width, para.length - 1); i > pos; i--) {
        if (para[i] === ' ') {
          lineEnd = i
          next = i
          while (next < para.length && para[next] === ' ') next++
          break
        }
        if (para[i - 1] === '-' && i <= pos + width && i - 1 > pos) {
          lineEnd = i
          next = i
          break
        }
      }
      if (lineEnd === -1) {
        lineEnd = pos + width
        next = lineEnd
      }
      lines.push({ start: base + pos, end: base + lineEnd })
      pos = next
    }
  }
  return lines
}

/** Slice styled runs to the character range [start, end). */
export function sliceRuns(runs: Run[], start: number, end: number): Run[] {
  const out: Run[] = []
  let offset = 0
  for (const run of runs) {
    const rs = offset
    const re = offset + run.text.length
    offset = re
    const s = Math.max(start, rs)
    const e = Math.min(end, re)
    if (e > s) out.push({ ...run, text: run.text.slice(s - rs, e - rs).replace(/\n/g, '') })
  }
  return out.filter((r) => r.text.length > 0)
}

export type LineKind = 'text' | 'more' | 'contd'

export interface PageLine {
  kind: LineKind
  type: ElementType
  runs: Run[]
  blockIndex: number
  sceneNumber?: number
  /** Indent in characters from the left margin, when it differs from the element's usual one (dual dialogue). */
  indent?: number
  /** Dual dialogue: the right column's line printed on the same row. */
  pair?: PageLine
}

/** Two speeches printed side by side. Indexes are block indexes. */
export interface DualPair {
  /** Cue of the left speech. */
  left: number
  /** Cue of the right speech (the one marked dual). */
  right: number
  /** One past the last block of the right speech. */
  end: number
  /** Printed lines of each column (cue included, no blank line before). */
  leftLines: number
  rightLines: number
}

/** Where a page break falls, for drawing it inside the editor. */
export interface PageBreakInfo {
  blockIndex: number
  /** Character offset inside the block where the new page starts (0 = before the block). */
  offset: number
  /** The 1-based number of the page that starts here. */
  page: number
  /** Unused lines left at the bottom of the previous page. */
  remaining: number
  /** True when a "(MORE)" line closes the previous page. */
  more: boolean
  /** Character name for a "NAME (CONT'D)" line at the top of the new page. */
  contd?: string
}

export interface Pagination {
  pages: PageLine[][]
  breaks: PageBreakInfo[]
  /** 1-based page on which each block starts. */
  blockPages: number[]
  sceneNumbers: (number | undefined)[]
  linesOnLastPage: number
  /** Character cues that get an automatic "(CONT'D)" (see autoContd). */
  contdCues: boolean[]
  /** Dual dialogue pairs as laid out (see findDualPairs). */
  duals: DualPair[]
}

interface UnitLine {
  blockIndex: number
  start: number
  type: ElementType
  runs: Run[]
}

export function characterName(text: string): string {
  return text
    .toUpperCase()
    .replace(/^@/, '')
    .replace(/\^\s*$/, '')
    .replace(/\(.*?\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export const CONTD_SUFFIX = " (CONT'D)"

const isSpeech = (b: Block | undefined) => !!b && (b.type === 'dialogue' || b.type === 'parenthetical')

/** One past the last block of the speech whose cue is at `cue`. */
export function speechEnd(blocks: Block[], cue: number): number {
  let j = cue + 1
  while (j < blocks.length && isSpeech(blocks[j])) j++
  return j
}

/** The cue of the speech that block `i` belongs to, or -1 when it isn't part of one. */
export function speechCue(blocks: Block[], i: number): number {
  for (let k = i; k >= 0; k--) {
    if (blocks[k].type === 'character') return k
    if (!isSpeech(blocks[k])) return -1
  }
  return -1
}

/** A cue marked as the second half of dual dialogue. */
export function isDualCue(b: Block): boolean {
  return b.type === 'character' && !!b.dual
}

/**
 * Dual dialogue pairs: a cue marked dual sits beside the speech right before it.
 * The mark is ignored when no speech comes right before (action in between, say),
 * or when that speech is already the right half of another pair.
 */
export function findDualPairs(blocks: Block[]): { left: number; right: number; end: number }[] {
  const out: { left: number; right: number; end: number }[] = []
  let lastRight = -1
  blocks.forEach((b, i) => {
    if (!isDualCue(b) || i === 0) return
    const prev = blocks[i - 1]
    if (prev.type !== 'character' && !isSpeech(prev)) return
    const left = speechCue(blocks, i - 1)
    if (left < 0 || left === lastRight) return
    out.push({ left, right: i, end: speechEnd(blocks, i) })
    lastRight = i
  })
  return out
}

/**
 * Which character cues get an automatic "(CONT'D)": the same character spoke the
 * previous speech and only other elements (action, a shot, a transition) sit in
 * between. Names are compared without extensions, so "LEO (V.O.)" continues "LEO".
 * A scene heading starts fresh, cues that already say CONT'D are left alone, and
 * the right half of dual dialogue never gets one (the left half follows the usual rule).
 */
export function autoContd(blocks: Block[]): boolean[] {
  const out: boolean[] = new Array(blocks.length).fill(false)
  const rights = new Set(findDualPairs(blocks).map((p) => p.right))
  let last = ''
  let gap = false
  blocks.forEach((b, i) => {
    if (b.type === 'scene') {
      last = ''
      gap = false
      return
    }
    if (b.type === 'character') {
      const text = blockText(b)
      const name = characterName(text)
      if (!name) return
      const dual = rights.has(i) || /\^\s*$/.test(text)
      const typed = /\(\s*CONT['’]?D\.?\s*\)/i.test(text)
      if (name === last && gap && !dual && !typed) out[i] = true
      last = dual ? '' : name
      gap = false
      return
    }
    if (b.type === 'dialogue' || b.type === 'parenthetical') return
    if (blockText(b).trim()) gap = true
  })
  return out
}

export function paginate(source: Block[]): Pagination {
  const contdCues = autoContd(source)
  const blocks = source.map((b, i) => (contdCues[i] ? { ...b, runs: [...b.runs, { text: CONTD_SUFFIX }] } : b))
  const L = PAGE.linesPerPage
  const pages: PageLine[][] = []
  const breaks: PageBreakInfo[] = []
  const blockPages: number[] = new Array(blocks.length).fill(1)
  const sceneNumbers: (number | undefined)[] = new Array(blocks.length).fill(undefined)
  let cur: PageLine[] = []
  let sceneCount = 0
  const duals: DualPair[] = []
  const pairByLeft = new Map(findDualPairs(source).map((p) => [p.left, p]))

  const wrapped = blocks.map((b) => {
    const spec = ELEMENT_SPECS[b.type]
    const text = blockText(b)
    return wrapText(spec.upper ? text.toUpperCase() : text, spec.width)
  })

  blocks.forEach((b, i) => {
    if (b.type === 'scene') sceneNumbers[i] = ++sceneCount
  })

  const newPage = (blockIndex: number, offset: number, more = false, contd?: string) => {
    breaks.push({
      blockIndex,
      offset,
      page: pages.length + 2,
      remaining: L - cur.length,
      more,
      contd,
    })
    pages.push(cur)
    cur = []
  }

  const pushLine = (l: UnitLine, kind: LineKind = 'text') => {
    cur.push({
      kind,
      type: l.type,
      runs: l.runs,
      blockIndex: l.blockIndex,
      sceneNumber: l.start === 0 && kind === 'text' ? sceneNumbers[l.blockIndex] : undefined,
    })
  }

  const pushBlank = (blockIndex: number, type: ElementType) => {
    cur.push({ kind: 'text', type, runs: [], blockIndex })
  }

  const unitLinesFor = (bi: number): UnitLine[] =>
    wrapped[bi].map((w) => {
      const b = blocks[bi]
      const runs = sliceRuns(b.runs, w.start, w.end)
      const spec = ELEMENT_SPECS[b.type]
      return {
        blockIndex: bi,
        start: w.start,
        type: b.type,
        runs: spec.upper ? runs.map((r) => ({ ...r, text: r.text.toUpperCase() })) : runs,
      }
    })

  /** Lines of a speech laid out in one column of dual dialogue. */
  const columnLines = (from: number, to: number, column: number): PageLine[] => {
    const out: PageLine[] = []
    for (let k = from; k < to; k++) {
      const b = blocks[k]
      const dspec = DUAL_SPECS[b.type] ?? { indent: 0, width: 28 }
      const upper = ELEMENT_SPECS[b.type].upper
      for (const w of wrapText(upper ? blockText(b).toUpperCase() : blockText(b), dspec.width)) {
        const runs = sliceRuns(b.runs, w.start, w.end)
        out.push({
          kind: 'text',
          type: b.type,
          runs: upper ? runs.map((r) => ({ ...r, text: r.text.toUpperCase() })) : runs,
          blockIndex: k,
          indent: column + dspec.indent,
        })
      }
    }
    return out
  }

  let i = 0
  while (i < blocks.length) {
    const b = blocks[i]
    const spec = ELEMENT_SPECS[b.type]

    const pair = b.type === 'character' ? pairByLeft.get(i) : undefined
    if (pair) {
      // Dual dialogue: both speeches side by side, kept together on one page.
      const leftCol = columnLines(pair.left, pair.right, 0)
      const rightCol = columnLines(pair.right, pair.end, DUAL_RIGHT_COLUMN)
      const rows = Math.max(leftCol.length, rightCol.length)
      // A pair taller than a page can't be kept together; it prints one speech after the other.
      if (spec.spaceBefore + rows <= L) {
        if (cur.length > 0 && cur.length + spec.spaceBefore + rows > L) newPage(i, 0)
        for (let k = pair.left; k < pair.end; k++) blockPages[k] = pages.length + 1
        if (cur.length > 0) pushBlank(i, b.type)
        for (let r = 0; r < rows; r++) {
          const l = leftCol[r] ?? { kind: 'text' as const, type: 'dialogue' as const, runs: [], blockIndex: pair.right - 1, indent: 0 }
          cur.push({ ...l, pair: rightCol[r] })
        }
        duals.push({ ...pair, leftLines: leftCol.length, rightLines: rightCol.length })
        i = pair.end
        continue
      }
    }

    if (b.type === 'character') {
      // A dialogue unit: character cue plus its parentheticals and dialogue.
      let j = i + 1
      while (j < blocks.length && (blocks[j].type === 'parenthetical' || blocks[j].type === 'dialogue')) j++
      const name = characterName(blockText(b))
      const cueLines = unitLinesFor(i)
      let rest: UnitLine[] = []
      for (let k = i + 1; k < j; k++) rest.push(...unitLinesFor(k))
      for (let k = i; k < j; k++) blockPages[k] = pages.length + 1

      const sb = cur.length === 0 ? 0 : spec.spaceBefore
      const total = sb + cueLines.length + rest.length
      if (cur.length + total <= L) {
        if (sb) pushBlank(i, b.type)
        cueLines.forEach((l) => pushLine(l))
        rest.forEach((l) => pushLine(l))
      } else {
        // Try to split the speech with (MORE) / (CONT'D).
        const avail = L - cur.length - sb
        const k = avail - cueLines.length - 1 // dialogue lines that fit, leaving room for (MORE)
        if (cur.length > 0 && k >= 2 && rest.length - k >= 2) {
          if (sb) pushBlank(i, b.type)
          cueLines.forEach((l) => pushLine(l))
          rest.slice(0, k).forEach((l) => pushLine(l))
          pushLine({ blockIndex: i, start: -1, type: 'character', runs: [{ text: '(MORE)' }] }, 'more')
          rest = rest.slice(k)
          newPage(rest[0].blockIndex, rest[0].start, true, name)
          // Continue on following pages, splitting again if a speech is longer than a page.
          for (;;) {
            pushLine({ blockIndex: i, start: -1, type: 'character', runs: [{ text: `${name} (CONT'D)` }] }, 'contd')
            const room = L - cur.length
            if (rest.length <= room) {
              rest.forEach((l) => pushLine(l))
              break
            }
            const take = room - 1
            rest.slice(0, take).forEach((l) => pushLine(l))
            pushLine({ blockIndex: i, start: -1, type: 'character', runs: [{ text: '(MORE)' }] }, 'more')
            rest = rest.slice(take)
            newPage(rest[0].blockIndex, rest[0].start, true, name)
          }
          rest.forEach((l) => (blockPages[l.blockIndex] = Math.min(blockPages[l.blockIndex], pages.length + 1)))
        } else {
          if (cur.length > 0) newPage(i, 0)
          for (let kk = i; kk < j; kk++) blockPages[kk] = pages.length + 1
          const all = [...cueLines, ...rest]
          all.forEach((l, idx) => {
            if (cur.length >= L) {
              pushLine({ blockIndex: i, start: -1, type: 'character', runs: [{ text: '(MORE)' }] }, 'more')
              newPage(l.blockIndex, l.start, true, name)
              pushLine({ blockIndex: i, start: -1, type: 'character', runs: [{ text: `${name} (CONT'D)` }] }, 'contd')
            }
            void idx
            pushLine(l)
          })
        }
      }
      i = j
      continue
    }

    const lines = unitLinesFor(i)
    let sb = cur.length === 0 ? 0 : spec.spaceBefore

    if (b.type === 'scene' || b.type === 'shot') {
      // Keep headings with at least two lines of what follows.
      const nextLines = i + 1 < blocks.length ? Math.min(2, wrapped[i + 1].length) + ELEMENT_SPECS[blocks[i + 1].type].spaceBefore : 0
      if (cur.length > 0 && cur.length + sb + lines.length + nextLines > L) {
        newPage(i, 0)
        sb = 0
      }
    } else if (cur.length > 0 && cur.length + sb + lines.length > L) {
      const avail = L - cur.length - sb
      const splittable = b.type === 'action' && avail >= 2 && lines.length - avail >= 2
      if (!splittable) {
        newPage(i, 0)
        sb = 0
      }
    }

    blockPages[i] = pages.length + 1
    if (sb) pushBlank(i, b.type)
    for (const l of lines) {
      if (cur.length >= L) newPage(i, l.start)
      pushLine(l)
    }
    i++
  }

  pages.push(cur)
  return { pages, breaks, blockPages, sceneNumbers, linesOnLastPage: cur.length, contdCues, duals }
}
