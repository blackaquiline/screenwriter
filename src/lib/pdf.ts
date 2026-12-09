import { jsPDF } from 'jspdf'
import regularUrl from '../assets/fonts/CourierPrime-Regular.ttf?inline'
import boldUrl from '../assets/fonts/CourierPrime-Bold.ttf?inline'
import italicUrl from '../assets/fonts/CourierPrime-Italic.ttf?inline'
import boldItalicUrl from '../assets/fonts/CourierPrime-BoldItalic.ttf?inline'
import { paginate } from './layout'
import { ELEMENT_SPECS, PAGE, type Block, type TitlePage } from './types'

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

export interface PdfOptions {
  titlePage: TitlePage
  includeTitlePage: boolean
  sceneNumbers: boolean
  clean: boolean
}

/** Render blocks to a screenplay PDF and return it as a Blob. */
export function buildPdf(blocks: Block[], opts: PdfOptions): Blob {
  const doc = new jsPDF({ unit: 'pt', format: 'letter' })
  registerFonts(doc)
  doc.setFont(FONT, 'normal')
  doc.setFontSize(12)

  const hasTitle = opts.includeTitlePage && Object.values(opts.titlePage).some((v) => v && v.trim())
  if (hasTitle) {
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

    lines.forEach((line, li) => {
      const y = top + li * LINE
      const spec = ELEMENT_SPECS[line.type]
      const len = line.runs.reduce((n, r) => n + r.text.length, 0)
      let x = spec.align === 'right' ? rightEdge - len * CHAR : left + spec.indent * CHAR

      if (line.sceneNumber && opts.sceneNumbers) {
        doc.setFont(FONT, 'normal')
        doc.setTextColor(0, 0, 0)
        doc.text(`${line.sceneNumber}`, left - 0.5 * PT, y, { baseline: 'top', align: 'right' })
        doc.text(`${line.sceneNumber}`, rightEdge + 0.25 * PT, y, { baseline: 'top' })
      }

      for (const run of line.runs) {
        const w = run.text.length * CHAR
        const bg = !opts.clean && run.bg ? parseColor(run.bg) : null
        const color = !opts.clean && run.color ? parseColor(run.color) : null
        if (bg) {
          doc.setFillColor(...bg)
          doc.rect(x, y - 1, w, LINE, 'F')
        }
        const style = run.b && run.i ? 'bolditalic' : run.b ? 'bold' : run.i ? 'italic' : 'normal'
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
    })
  })

  return doc.output('blob')
}
