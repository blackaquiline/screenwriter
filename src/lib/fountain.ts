import { findDualPairs } from './layout'
import type { Block, ElementType, Run, TitlePage } from './types'

/* ---------------------------------- Export ---------------------------------- */

function runsToFountain(runs: Run[]): string {
  return runs
    .map((r) => {
      if (!r.text.trim()) return r.text
      // Keep surrounding whitespace outside the emphasis markers.
      const lead = r.text.match(/^\s*/)![0]
      const trail = r.text.match(/\s*$/)![0]
      let core = r.text.slice(lead.length, r.text.length - trail.length).replace(/([*_\\])/g, '\\$1')
      if (r.u) core = `_${core}_`
      if (r.b && r.i) core = `***${core}***`
      else if (r.b) core = `**${core}**`
      else if (r.i) core = `*${core}*`
      return lead + core + trail
    })
    .join('')
}

const SCENE_RE = /^(INT|EXT|EST|INT\.?\/EXT|I\/E)[. ]/i

export function exportFountain(blocks: Block[], title: TitlePage, sceneNumbers: boolean): string {
  const out: string[] = []
  const tp: [string, string][] = [
    ['Title', title.title],
    ['Credit', title.credit],
    ['Author', title.author],
    ['Source', title.source],
    ['Draft date', title.draftDate],
    ['Contact', title.contact],
  ]
  const tpLines: string[] = []
  for (const [k, v] of tp) {
    if (!v?.trim()) continue
    const parts = v.split('\n')
    if (parts.length === 1) tpLines.push(`${k}: ${v}`)
    else tpLines.push(`${k}:`, ...parts.map((p) => `    ${p}`))
  }
  if (tpLines.length) out.push(tpLines.join('\n'), '')

  let scene = 0
  const dualCues = new Set(findDualPairs(blocks).map((p) => p.right))
  blocks.forEach((b, idx) => {
    const raw = runsToFountain(b.runs)
    const plainText = b.runs.map((r) => r.text).join('')
    const prev = blocks[idx - 1]
    const tight = (b.type === 'dialogue' || b.type === 'parenthetical') && prev && ['character', 'dialogue', 'parenthetical'].includes(prev.type)
    if (out.length && !tight) out.push('')
    switch (b.type as ElementType) {
      case 'scene': {
        scene++
        let line = raw.toUpperCase()
        if (!SCENE_RE.test(plainText)) line = `.${line}`
        if (sceneNumbers) line += ` #${scene}#`
        out.push(line)
        break
      }
      case 'character': {
        let line = raw.toUpperCase().replace(/\s*\^\s*$/, '')
        if (!/[A-Z]/.test(line)) line = `@${line}`
        out.push(dualCues.has(idx) ? `${line} ^` : line)
        break
      }
      case 'parenthetical': {
        const t = raw.trim()
        out.push(t.startsWith('(') ? t : `(${t})`)
        break
      }
      case 'dialogue':
        out.push(raw || ' ')
        break
      case 'transition': {
        const line = raw.toUpperCase()
        out.push(/TO:$/.test(line.trim()) ? line : `> ${line}`)
        break
      }
      case 'shot':
        out.push(`!${raw.toUpperCase()}`)
        break
      default: {
        // Force action when the line would otherwise read as a cue, heading or transition.
        const isCaps = plainText === plainText.toUpperCase() && /[A-Z]/.test(plainText)
        const needsBang = isCaps || SCENE_RE.test(plainText) || /^[.@>~=#!]/.test(plainText)
        out.push(needsBang ? `!${raw}` : raw)
      }
    }
  })
  return out.join('\n') + '\n'
}

/* ---------------------------------- Import ---------------------------------- */

function parseEmphasis(text: string): Run[] {
  // Tokenize *** ** * _ markers, honoring backslash escapes.
  const runs: Run[] = []
  let b = false
  let i = false
  let u = false
  let buf = ''
  const flush = () => {
    if (buf) runs.push({ text: buf, ...(b && { b }), ...(i && { i }), ...(u && { u }) })
    buf = ''
  }
  const hasClose = (from: number, marker: string) => text.indexOf(marker, from) !== -1
  for (let k = 0; k < text.length; k++) {
    const c = text[k]
    if (c === '\\' && k + 1 < text.length) {
      buf += text[++k]
      continue
    }
    if (c === '*') {
      let n = 1
      while (text[k + n] === '*' && n < 3) n++
      const marker = '*'.repeat(n)
      const opening = (n === 3 && !(b && i)) || (n === 2 && !b) || (n === 1 && !i)
      if (opening && !hasClose(k + n, marker)) {
        buf += marker
        k += n - 1
        continue
      }
      flush()
      if (n === 3) {
        b = !b
        i = !i
      } else if (n === 2) b = !b
      else i = !i
      k += n - 1
      continue
    }
    if (c === '_') {
      if (!u && !hasClose(k + 1, '_')) {
        buf += c
        continue
      }
      flush()
      u = !u
      continue
    }
    buf += c
  }
  flush()
  return runs
}

const TITLE_KEYS: Record<string, keyof TitlePage> = {
  title: 'title',
  credit: 'credit',
  author: 'author',
  authors: 'author',
  source: 'source',
  'draft date': 'draftDate',
  contact: 'contact',
}

export interface FountainDoc {
  titlePage: Partial<TitlePage>
  blocks: Block[]
}

export function importFountain(src: string): FountainDoc {
  let text = src.replace(/\r\n?/g, '\n').replace(/^﻿/, '')
  // Strip boneyard and notes.
  text = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\[\[[\s\S]*?\]\]/g, '')
  let lines = text.split('\n')

  const titlePage: Partial<TitlePage> = {}
  if (/^\s*[A-Za-z][A-Za-z ]*:/.test(lines[0] ?? '')) {
    let k = 0
    let key: keyof TitlePage | null = null
    for (; k < lines.length; k++) {
      const line = lines[k]
      if (!line.trim()) break
      const m = line.match(/^([A-Za-z][A-Za-z ]*):\s*(.*)$/)
      if (m && !/^\s{2,}|\t/.test(line)) {
        key = TITLE_KEYS[m[1].trim().toLowerCase()] ?? null
        if (key) titlePage[key] = m[2].trim()
      } else if (key) {
        const prev = titlePage[key]
        titlePage[key] = prev ? `${prev}\n${line.trim()}` : line.trim()
      }
    }
    lines = lines.slice(k + 1)
  }

  const blocks: Block[] = []
  const isBlank = (s: string | undefined) => s === undefined || s.trim() === ''
  const add = (type: ElementType, t: string) => blocks.push({ type, runs: parseEmphasis(t) })

  for (let k = 0; k < lines.length; k++) {
    const raw = lines[k]
    const line = raw.trim()
    if (!line) continue
    const prevBlank = isBlank(lines[k - 1])
    const nextBlank = isBlank(lines[k + 1])

    if (/^={3,}$/.test(line)) continue // page break
    if (/^#/.test(line) || /^=(?!=)/.test(line)) continue // sections & synopses

    if (line.startsWith('!')) {
      add('action', raw.replace(/^\s*!/, ''))
      continue
    }
    if (/^\.[^.]/.test(line) || (prevBlank && SCENE_RE.test(line))) {
      add('scene', line.replace(/^\./, '').replace(/\s*#[^#]*#\s*$/, ''))
      continue
    }
    if (line.startsWith('>') && line.endsWith('<')) {
      add('action', line.slice(1, -1).trim())
      continue
    }
    if (line.startsWith('>')) {
      add('transition', line.slice(1).trim())
      continue
    }
    if (prevBlank && nextBlank && /^[A-Z0-9 .'\-]+TO:$/.test(line)) {
      add('transition', line)
      continue
    }
    const cueCandidate = line.replace(/\(.*?\)/g, '').replace(/\^$/, '').trim()
    const isCue =
      line.startsWith('@') ||
      (prevBlank && !nextBlank && /[A-Z]/.test(cueCandidate) && cueCandidate === cueCandidate.toUpperCase() && !/[a-z]/.test(cueCandidate))
    if (isCue) {
      add('character', line.replace(/^@/, '').replace(/\s*\^$/, ''))
      // "NAME ^" is the second speech of dual dialogue.
      if (/\^$/.test(line)) blocks[blocks.length - 1].dual = true
      while (!isBlank(lines[k + 1])) {
        k++
        const d = lines[k].trim()
        if (d.startsWith('(') && d.endsWith(')')) add('parenthetical', d)
        else add('dialogue', d)
      }
      continue
    }
    add('action', raw.replace(/^\s+/, (s) => (s.includes('\t') ? '' : s)).trimEnd())
  }

  return { titlePage, blocks }
}
