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

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '')
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
  const n = parseInt(full, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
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
        if (!opts.clean && run.bg) {
          doc.setFillColor(...hexToRgb(run.bg))
          doc.rect(x, y - 1, w, LINE, 'F')
        }
        const style = run.b && run.i ? 'bolditalic' : run.b ? 'bold' : run.i ? 'italic' : 'normal'
        doc.setFont(FONT, style)
        if (!opts.clean && run.color) doc.setTextColor(...hexToRgb(run.color))
        else doc.setTextColor(0, 0, 0)
        doc.text(run.text, x, y + 0.5, { baseline: 'top' })
        if (run.u) {
          doc.setDrawColor(...(!opts.clean && run.color ? hexToRgb(run.color) : ([0, 0, 0] as [number, number, number])))
          doc.setLineWidth(0.6)
          doc.line(x, y + 10.5, x + w, y + 10.5)
        }
        x += w
      }
    })
  })

  return doc.output('blob')
}
