import { GState, jsPDF } from 'jspdf'
import regularUrl from '../assets/fonts/CourierPrime-Regular.ttf?inline'
import boldUrl from '../assets/fonts/CourierPrime-Bold.ttf?inline'
import italicUrl from '../assets/fonts/CourierPrime-Italic.ttf?inline'
import boldItalicUrl from '../assets/fonts/CourierPrime-BoldItalic.ttf?inline'
import { paginate, type PageLine } from './layout'
import { coverHasContent, coverTextHtml, PAGE_H_IN, PAGE_W_IN, PX_PER_IN } from './cover'
import { ELEMENT_SPECS, PAGE, type Block, type CoverDesign, type TitlePage } from './types'

const PT = 72 // points per inch
const LINE = 12 // 12pt line height (6 lines per inch)
const CHAR = 7.2 // Courier 12pt advance width (10 chars per inch)
const FONT = 'CourierPrime'

function base64Of(dataUrl: string) {
  return dataUrl.slice(dataUrl.indexOf(',') + 1)
}

function registerFonts(doc: jsPDF) {
  const fonts: [string, string, string][] = [
    [regularUrl, 'normal', 'CourierPrime-Regular.ttf'],
    [boldUrl, 'bold', 'CourierPrime-Bold.ttf'],
    [italicUrl, 'italic', 'CourierPrime-Italic.ttf'],
    [boldItalicUrl, 'bolditalic', 'CourierPrime-BoldItalic.ttf'],
  ]
  for (const [url, style, file] of fonts) {
    doc.addFileToVFS(file, base64Of(url))
    doc.addFont(file, FONT, style)
  }
}

type Rgb = [number, number, number]

/**
 * Turn a stored color into RGB. Colors picked in the app are hex, but colors that come in
 * through copy and paste are stored the way the browser writes them, as rgb() or rgba().
 * Semi-transparent colors are blended over white paper. Returns null for anything unreadable.
 */
export function parseColor(value: string): Rgb | null {
  const v = value.trim().toLowerCase()
  let rgb: Rgb
  let alpha = 1
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(v)
  const fn = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(v)
  if (hex) {
    let h = hex[1]
    if (h.length <= 4) h = h.split('').map((c) => c + c).join('')
    rgb = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
    if (h.length === 8) alpha = parseInt(h.slice(6, 8), 16) / 255
  } else if (fn) {
    rgb = [Number(fn[1]), Number(fn[2]), Number(fn[3])]
    if (fn[4] !== undefined) alpha = fn[4].endsWith('%') ? parseFloat(fn[4]) / 100 : Number(fn[4])
  } else {
    return null
  }
  if (rgb.some((n) => !Number.isFinite(n)) || !Number.isFinite(alpha)) return null
  if (alpha <= 0) return null
  const a = Math.min(1, alpha)
  return rgb.map((n) => Math.round(Math.min(255, Math.max(0, n)) * a + 255 * (1 - a))) as Rgb
}

function drawTitlePage(doc: jsPDF, tp: TitlePage) {
  const cx = (PAGE.widthIn * PT) / 2
  let y = 3.5 * PT
  doc.setFont(FONT, 'normal')
  doc.setTextColor(0, 0, 0)
  const center = (t: string, yy: number, underline = false) => {
    doc.text(t, cx, yy, { align: 'center', baseline: 'top' })
    if (underline) {
      const w = t.length * CHAR
      doc.setLineWidth(0.6)
      doc.line(cx - w / 2, yy + 11, cx + w / 2, yy + 11)
    }
  }
  if (tp.title) {
    for (const l of tp.title.toUpperCase().split('\n')) {
      center(l, y, true)
      y += LINE
    }
    y += LINE * 3
  }
  if (tp.credit) {
    for (const l of tp.credit.split('\n')) {
      center(l, y)
      y += LINE
    }
    y += LINE
  }
  if (tp.author) {
    for (const l of tp.author.split('\n')) {
      center(l, y)
      y += LINE
    }
    y += LINE * 3
  }
  if (tp.source) {
    for (const l of tp.source.split('\n')) {
      center(l, y)
      y += LINE
    }
  }
  const bottom = (PAGE.heightIn - PAGE.bottomIn) * PT
  if (tp.contact) {
    const ls = tp.contact.split('\n')
    ls.forEach((l, k) => doc.text(l, PAGE.leftIn * PT, bottom - (ls.length - k) * LINE, { baseline: 'top' }))
  }
  if (tp.draftDate) {
    const ls = tp.draftDate.split('\n')
    const right = (PAGE.widthIn - PAGE.rightIn) * PT
    ls.forEach((l, k) => doc.text(l, right, bottom - (ls.length - k) * LINE, { baseline: 'top', align: 'right' }))
  }
}

/* ---------- Designed cover page ---------- */

const PX = PT / PX_PER_IN // points per CSS pixel

function pdfFontOf(family: string): string {
  if (/courier prime/i.test(family)) return FONT
  if (/helvetica|arial|sans-serif/i.test(family)) return 'helvetica'
  if (/times|serif/i.test(family)) return 'times'
  return FONT
}

let measureCtx: CanvasRenderingContext2D | null = null
/** Distance from the top of a line of text (as the browser lays it out) to its baseline, in px. */
function ascentOf(cs: CSSStyleDeclaration): number {
  const size = parseFloat(cs.fontSize) || 16
  measureCtx ??= document.createElement('canvas').getContext('2d')
  if (!measureCtx) return size * 0.8
  measureCtx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
  const m = measureCtx.measureText('Hg')
  return Number.isFinite(m.fontBoundingBoxAscent) ? m.fontBoundingBoxAscent : size * 0.8
}

function underlined(el: Element | null, stop: Element): boolean {
  for (let e = el; e && e !== stop; e = e.parentElement) {
    if (e.tagName === 'U' || getComputedStyle(e).textDecorationLine.includes('underline')) return true
  }
  return false
}

interface CoverRun {
  x: number
  baseline: number
  right: number
  text: string
  font: string
  style: string
  size: number
  color: Rgb
  underline: boolean
}

/**
 * Lay the cover's text out in the browser exactly as the designer shows it, then read back
 * where every line and word landed, so the PDF wraps and aligns text the same way.
 */
async function measureCoverText(cover: CoverDesign): Promise<Map<string, CoverRun[]>> {
  const out = new Map<string, CoverRun[]>()
  const texts = cover.items.filter((it) => it.kind === 'text')
  if (!texts.length) return out
  const host = document.createElement('div')
  host.className = 'cover-page'
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${PAGE_W_IN * PX_PER_IN}px;height:${PAGE_H_IN * PX_PER_IN}px;visibility:hidden;pointer-events:none;box-shadow:none`
  const boxes = new Map<string, HTMLElement>()
  for (const it of texts) {
    const box = document.createElement('div')
    box.className = 'cover-text-content'
    box.style.cssText = `position:absolute;left:${it.x * PX_PER_IN}px;top:${it.y * PX_PER_IN}px;width:${it.w * PX_PER_IN}px;${it.caps ? 'text-transform:uppercase;' : ''}`
    box.innerHTML = coverTextHtml(it)
    host.appendChild(box)
    boxes.set(it.id, box)
  }
  document.body.appendChild(host)
  try {
    if (document.fonts) {
      await Promise.all(
        ['12pt "Courier Prime"', 'bold 12pt "Courier Prime"', 'italic 12pt "Courier Prime"', 'italic bold 12pt "Courier Prime"'].map((f) => document.fonts.load(f).catch(() => [])),
      )
      await document.fonts.ready
    }
    const origin = host.getBoundingClientRect()
    const range = document.createRange()
    for (const [id, box] of boxes) {
      const runs: CoverRun[] = []
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
        const el = node.parentElement!
        const cs = getComputedStyle(el)
        const sizePx = parseFloat(cs.fontSize) || 16
        const bold = (parseInt(cs.fontWeight, 10) || 400) >= 600
        const italic = cs.fontStyle !== 'normal'
        const base = {
          font: pdfFontOf(cs.fontFamily),
          style: bold && italic ? 'bolditalic' : bold ? 'bold' : italic ? 'italic' : 'normal',
          size: sizePx * PX,
          color: parseColor(cs.color) ?? ([0, 0, 0] as Rgb),
          underline: underlined(el, box),
        }
        const caps = cs.textTransform === 'uppercase'
        const ascent = ascentOf(cs)
        const data = node.data
        let cur: { top: number; left: number; inkRight: number; text: string } | null = null
        const flush = () => {
          if (!cur) return
          const t = cur.text.replace(/\s+$/, '')
          if (t)
            runs.push({
              ...base,
              x: (cur.left - origin.left) * PX,
              baseline: (cur.top - origin.top + ascent) * PX,
              right: (cur.inkRight - origin.left) * PX,
              text: caps ? t.toUpperCase() : t,
            })
          cur = null
        }
        for (let i = 0; i < data.length; ) {
          const len = (data.codePointAt(i) ?? 0) > 0xffff ? 2 : 1
          const ch = data.slice(i, i + len)
          range.setStart(node, i)
          range.setEnd(node, i + len)
          const r = range.getClientRects()[0]
          i += len
          if (!r) continue
          if (!cur || Math.abs(r.top - cur.top) > 1) {
            flush()
            // A space that wrapped to the end of a line doesn't start the next one.
            if (/\s/.test(ch)) continue
            cur = { top: r.top, left: r.left, inkRight: r.right, text: '' }
          }
          cur.text += ch
          if (!/\s/.test(ch)) cur.inkRight = r.right
        }
        flush()
      }
      out.set(id, runs)
    }
  } finally {
    host.remove()
  }
  return out
}

async function drawCover(doc: jsPDF, cover: CoverDesign) {
  const measured = await measureCoverText(cover)
  const IN = PT
  for (const it of cover.items) {
    if (it.kind === 'image') {
      const fmt = it.src.startsWith('data:image/png') ? 'PNG' : 'JPEG'
      const faded = (it.opacity ?? 1) < 1
      if (faded) {
        doc.saveGraphicsState()
        doc.setGState(new GState({ opacity: it.opacity }))
      }
      try {
        doc.addImage(it.src, fmt, it.x * IN, it.y * IN, it.w * IN, it.h * IN, it.id, fmt === 'PNG' ? 'MEDIUM' : 'NONE')
      } catch (e) {
        console.warn('Skipped a cover picture that could not be added to the PDF', e)
      }
      if (faded) doc.restoreGraphicsState()
      continue
    }
    for (const r of measured.get(it.id) ?? []) {
      doc.setFont(r.font, r.style)
      doc.setFontSize(r.size)
      doc.setTextColor(...r.color)
      doc.text(r.text, r.x, r.baseline, { baseline: 'alphabetic' })
      if (r.underline) {
        doc.setDrawColor(...r.color)
        doc.setLineWidth(Math.max(0.5, r.size * 0.05))
        const y = r.baseline + r.size * 0.12
        doc.line(r.x, y, r.right, y)
      }
    }
  }
  doc.setFont(FONT, 'normal')
  doc.setFontSize(12)
  doc.setTextColor(0, 0, 0)
  doc.setDrawColor(0, 0, 0)
}

export interface PdfOptions {
  titlePage: TitlePage
  /** The designed cover. Without one the standard title page layout is drawn from titlePage. */
  cover?: CoverDesign
  includeTitlePage: boolean
  sceneNumbers: boolean
  clean: boolean
  /** Print every scene heading in bold. */
  boldSceneHeadings?: boolean
}

/** Render blocks to a screenplay PDF and return it as a Blob. */
export async function buildPdf(blocks: Block[], opts: PdfOptions): Promise<Blob> {
  const doc = new jsPDF({ unit: 'pt', format: 'letter' })
  registerFonts(doc)
  doc.setFont(FONT, 'normal')
  doc.setFontSize(12)

  if (opts.includeTitlePage && opts.cover) {
    if (coverHasContent(opts.cover)) {
      await drawCover(doc, opts.cover)
      doc.addPage()
    }
  } else if (opts.includeTitlePage && Object.values(opts.titlePage).some((v) => v && v.trim())) {
    drawTitlePage(doc, opts.titlePage)
    doc.addPage()
  }

  const { pages } = paginate(blocks)
  const left = PAGE.leftIn * PT
  const rightEdge = (PAGE.widthIn - PAGE.rightIn) * PT
  const top = PAGE.topIn * PT

  pages.forEach((lines, p) => {
    if (p > 0) doc.addPage()
    doc.setFont(FONT, 'normal')
    doc.setTextColor(0, 0, 0)
    if (p > 0) doc.text(`${p + 1}.`, rightEdge, 0.5 * PT, { align: 'right', baseline: 'top' })

    const drawLine = (line: PageLine, y: number) => {
      const spec = ELEMENT_SPECS[line.type]
      const len = line.runs.reduce((n, r) => n + r.text.length, 0)
      let x = spec.align === 'right' && line.indent === undefined ? rightEdge - len * CHAR : left + (line.indent ?? spec.indent) * CHAR

      for (const run of line.runs) {
        const w = run.text.length * CHAR
        const bg = !opts.clean && run.bg ? parseColor(run.bg) : null
        const color = !opts.clean && run.color ? parseColor(run.color) : null
        if (bg) {
          doc.setFillColor(...bg)
          doc.rect(x, y - 1, w, LINE, 'F')
        }
        const bold = run.b || (opts.boldSceneHeadings && line.type === 'scene')
        const style = bold && run.i ? 'bolditalic' : bold ? 'bold' : run.i ? 'italic' : 'normal'
        doc.setFont(FONT, style)
        if (color) doc.setTextColor(...color)
        else doc.setTextColor(0, 0, 0)
        doc.text(run.text, x, y + 0.5, { baseline: 'top' })
        if (run.u) {
          doc.setDrawColor(...(color ?? ([0, 0, 0] as Rgb)))
          doc.setLineWidth(0.6)
          doc.line(x, y + 10.5, x + w, y + 10.5)
        }
        x += w
      }
    }

    lines.forEach((line, li) => {
      const y = top + li * LINE
      if (line.sceneNumber && opts.sceneNumbers) {
        doc.setFont(FONT, 'normal')
        doc.setTextColor(0, 0, 0)
        doc.text(`${line.sceneNumber}`, left - 0.5 * PT, y, { baseline: 'top', align: 'right' })
        doc.text(`${line.sceneNumber}`, rightEdge + 0.25 * PT, y, { baseline: 'top' })
      }
      drawLine(line, y)
      if (line.pair) drawLine(line.pair, y)
    })
  })

  return doc.output('blob')
}
