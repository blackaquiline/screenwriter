/** Word (.docx) export and import for documents. Loaded only when used. */
import { generateJSON } from '@tiptap/core'
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  LineRuleType,
  Packer,
  PageBreak,
  PageNumber,
  PageOrientation,
  Paragraph,
  ShadingType,
  Tab,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TabStopType,
  TextRun,
  UnderlineType,
  WidthType,
  type IParagraphOptions,
  type IRunOptions,
  type ParagraphChild,
} from 'docx'
import { documentSchema } from '../editor/document/extensions'
import { compressImage } from './cover'
import { closestFont } from './docFonts'
import { DOC_STYLES, geometryOf, headerFooter, hfInset, normalizeDocSettings, styleOf, toPoints, type DocNode, type Zones } from './document'
import { withoutComments } from './docPdf'
import { parseColor } from './pdf'
import type { DocSettings, Script } from './types'

const TWIP = 15 // per CSS pixel (1440 per inch)
const hex = (c?: string | null) => {
  const rgb = c ? parseColor(c) : null
  return rgb ? rgb.map((n) => n.toString(16).padStart(2, '0')).join('') : undefined
}
const firstFont = (css: string) => css.split(',')[0].trim().replace(/^["']|["']$/g, '')

const ALIGN: Record<string, (typeof AlignmentType)[keyof typeof AlignmentType]> = {
  left: AlignmentType.LEFT,
  center: AlignmentType.CENTER,
  right: AlignmentType.RIGHT,
  justify: AlignmentType.JUSTIFIED,
}

function imageBytes(src: string): { type: 'png' | 'jpg' | 'gif'; data: Uint8Array } | null {
  const m = /^data:image\/(png|jpe?g|gif);base64,(.+)$/.exec(src)
  if (!m) return null
  return { type: m[1] === 'png' ? 'png' : m[1] === 'gif' ? 'gif' : 'jpg', data: Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0)) }
}

class WordWriter {
  private d: DocSettings
  private geo
  private lists = 0
  /** One numbering per numbered list, so each starts from its own number. */
  private numbering: { reference: string; start: number; depth: number }[] = []
  missing = 0
  private script: Script
  constructor(script: Script) {
    this.script = script
    this.d = normalizeDocSettings(script.doc)
    this.geo = geometryOf(this.d)
  }

  private runs(node: DocNode): ParagraphChild[] {
    const style = styleOf(node.type ?? '', node.attrs)
    const out: ParagraphChild[] = []
    for (const c of node.content ?? []) {
      if (c.type === 'hardBreak') out.push(new TextRun({ break: 1 }))
      else if (c.type === 'image') {
        const img = imageBytes(String(c.attrs?.src ?? ''))
        if (!img) {
          this.missing++
          continue
        }
        let w = Number(c.attrs?.width) || 300
        let h = Number(c.attrs?.height) || w * 0.75
        const k = Math.min(1, this.geo.contentW / w, this.geo.contentH / h)
        w *= k
        h *= k
        out.push(new ImageRun({ type: img.type, data: img.data, transformation: { width: Math.round(w), height: Math.round(h) } }))
      } else if (c.type === 'text' && c.text) {
        const has = (t: string) => c.marks?.find((m) => m.type === t)
        const ts = has('textStyle')?.attrs ?? {}
        const link = has('link')?.attrs?.href as string | undefined
        const size = toPoints(ts.fontSize as string)
        const bg = hex(ts.backgroundColor as string)
        const opts: IRunOptions = {
          bold: has('bold') || node.attrs?.header ? true : undefined,
          italics: has('italic') ? true : undefined,
          strike: has('strike') ? true : undefined,
          underline: has('underline') || link ? { type: UnderlineType.SINGLE } : undefined,
          subScript: has('subscript') ? true : undefined,
          superScript: has('superscript') ? true : undefined,
          color: hex(ts.color as string) ?? (link ? '1155cc' : style.color?.slice(1)),
          font: ts.fontFamily ? firstFont(String(ts.fontFamily)) : undefined,
          size: size ? Math.round(size * 2) : undefined,
          shading: bg ? { type: ShadingType.CLEAR, color: 'auto', fill: bg } : undefined,
        }
        // A tab is its own element in Word.
        const run = new TextRun({ ...opts, children: c.text.split(/(\t)/).filter(Boolean).map((t) => (t === '\t' ? new Tab() : t)) })
        out.push(link ? new ExternalHyperlink({ link, children: [run] }) : run)
      }
    }
    return out
  }

  private paragraph(node: DocNode, extra: Partial<IParagraphOptions> = {}): Paragraph {
    const a = node.attrs ?? {}
    const s = styleOf(node.type ?? '', a)
    const before = (a.before as number | null) ?? s.before
    const after = (a.after as number | null) ?? s.after
    const heading = { title: HeadingLevel.TITLE, h1: HeadingLevel.HEADING_1, h2: HeadingLevel.HEADING_2, h3: HeadingLevel.HEADING_3, h4: HeadingLevel.HEADING_4 }[s.id as string]
    return new Paragraph({
      ...(heading ? { heading, keepNext: true } : s.id === 'subtitle' ? { style: 'Subtitle' } : {}),
      alignment: ALIGN[a.textAlign as string],
      spacing: { before: before * 20, after: after * 20, line: Math.round(((a.lineHeight as number | null) ?? this.d.lineHeight) * 240), lineRule: LineRuleType.AUTO },
      ...(a.indent ? { indent: { left: Number(a.indent) * 720 } } : {}),
      ...extra,
      children: [...((extra.children as ParagraphChild[]) ?? []), ...this.runs(node)],
    })
  }

  private list(node: DocNode, level: number, width: number, depth = 0): (Paragraph | Table)[] {
    const out: (Paragraph | Table)[] = []
    let reference = 'bullets'
    if (node.type === 'orderedList') {
      reference = `numbers-${++this.lists}`
      this.numbering.push({ reference, start: Number(node.attrs?.start) || 1, depth })
    }
    for (const item of node.content ?? []) {
      ;(item.content ?? []).forEach((child, i) => {
        if (child.type?.endsWith('List')) out.push(...this.list(child, level + 1, width, depth + (node.type === 'orderedList' ? 1 : 0)))
        else if (child.type === 'paragraph' || child.type === 'heading') {
          const indent = { indent: { left: 720 * (level + 1), hanging: i === 0 ? 360 : 0 } }
          if (node.type === 'taskList') out.push(this.paragraph(child, { ...indent, ...(i === 0 && { children: [new TextRun({ text: item.attrs?.checked ? '☒' : '☐', font: 'Segoe UI Symbol' }), new TextRun('  ')] }) }))
          else out.push(this.paragraph(child, i === 0 ? { numbering: { reference, level: Math.min(level, 8) }, ...indent } : indent))
        } else out.push(...this.blocks([child], width))
      })
    }
    return out
  }

  private table(node: DocNode, width: number): Table {
    const rows = node.content ?? []
    const cols = Math.max(1, ...rows.slice(0, 1).map((r) => (r.content ?? []).reduce((n, c) => n + (Number(c.attrs?.colspan) || 1), 0)))
    const widths: number[] = Array(cols).fill(0)
    let col = 0
    for (const c of rows[0]?.content ?? []) {
      const span = Number(c.attrs?.colspan) || 1
      for (let k = 0; k < span; k++) widths[col + k] = Number((c.attrs?.colwidth as number[] | null)?.[k]) || 0
      col += span
    }
    // Columns without a set width share what's left.
    const free = widths.filter((w) => !w).length
    const used = widths.reduce((a, b) => a + b, 0)
    const share = free ? Math.max(40, (width - used) / free) : 0
    const px = widths.map((w) => w || share)
    // Cells that span rows need placeholders in the rows below, which the library adds itself.
    return new Table({
      layout: TableLayoutType.FIXED,
      width: { size: Math.round(px.reduce((a, b) => a + b, 0) * TWIP), type: WidthType.DXA },
      columnWidths: px.map((w) => Math.round(w * TWIP)),
      rows: rows.map(
        (r) =>
          new TableRow({
            cantSplit: true,
            children: (r.content ?? []).map((c) => {
              const header = c.type === 'tableHeader'
              const line = { style: BorderStyle.SINGLE, size: 6, color: 'A9ADB5' }
              const bold = (n: DocNode): DocNode => (n.type === 'paragraph' ? { ...n, attrs: { ...n.attrs, header: true } } : n)
              return new TableCell({
                columnSpan: Number(c.attrs?.colspan) || 1,
                rowSpan: Number(c.attrs?.rowspan) || 1,
                borders: { top: line, bottom: line, left: line, right: line },
                margins: { top: 75, bottom: 75, left: 105, right: 105 },
                ...(header && { shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F1F3F5' } }),
                children: this.blocks((c.content ?? []).map((n) => (header ? bold(n) : n)), 200),
              })
            }),
          }),
      ),
    })
  }

  private blocks(nodes: DocNode[], width: number): (Paragraph | Table)[] {
    const out: (Paragraph | Table)[] = []
    for (const [i, n] of nodes.entries()) {
      const isText = (x?: DocNode) => x?.type === 'paragraph' || x?.type === 'heading'
      // A break before text belongs to the text: on its own it would leave an empty line.
      if (n.type === 'pageBreak' && isText(nodes[i + 1])) continue
      if (isText(n)) out.push(this.paragraph(n, nodes[i - 1]?.type === 'pageBreak' ? { children: [new PageBreak()] } : {}))
      else if (n.type?.endsWith('List')) out.push(...this.list(n, 0, width))
      else if (n.type === 'table') out.push(this.table(n, width))
      else if (n.type === 'pageBreak') out.push(new Paragraph({ children: [new PageBreak()] }))
      else if (n.type === 'horizontalRule') out.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '9AA0A8', space: 1 } } }))
      else if (n.type === 'blockquote') {
        for (const c of n.content ?? []) {
          if (c.type === 'paragraph' || c.type === 'heading')
            out.push(this.paragraph(c, { indent: { left: 360 + Number(c.attrs?.indent ?? 0) * 720 }, border: { left: { style: BorderStyle.SINGLE, size: 18, color: 'C4C7CC', space: 12 } } }))
          else out.push(...this.blocks([c], width))
        }
      } else if (n.content) out.push(...this.blocks(n.content, width))
    }
    // Word needs a paragraph at the end of a cell and after a table.
    if (!out.length || out[out.length - 1] instanceof Table) out.push(new Paragraph({}))
    return out
  }

  /** Header or footer line: left, center and right with tab stops. Page numbers stay live. */
  private zoneLine(zones: Zones): Paragraph {
    const field = (text: string) =>
      text.split(/(\u0001|\u0002)/).map((t) => (t === '\u0001' ? PageNumber.CURRENT : t === '\u0002' ? PageNumber.TOTAL_PAGES : t))
    const w = this.geo.contentW * TWIP
    return new Paragraph({
      tabStops: [
        { type: TabStopType.CENTER, position: Math.round(w / 2) },
        { type: TabStopType.RIGHT, position: Math.round(w) },
      ],
      children: [new TextRun({ size: 18, color: '555555', children: [...field(zones.left), new Tab(), ...field(zones.center), new Tab(), ...field(zones.right)] })],
    })
  }

  build(): Document {
    const { d, geo } = this
    const doc = withoutComments(this.script.content as DocNode)
    const children = this.blocks(doc.content ?? [], geo.contentW)
    // Same text as on screen, with stand-ins that become Word's page number fields.
    const { header, footer } = headerFooter({ ...d, skipFirst: false, pageNumbers: 'none' }, 2, 2)
    if (d.pageNumbers !== 'none') {
      const n = d.numberOfTotal ? 'Page \u0001 of \u0002' : '\u0001'
      const zone = d.pageNumbers === 'top-right' ? header : footer
      const at = d.pageNumbers === 'bottom-center' ? 'center' : 'right'
      zone[at] = zone[at] ? `${zone[at]}   ${n}` : n
    }
    // Numbers go 1, a, i by how many numbered lists they are inside, as on screen.
    const levels = (bullet: boolean, start = 1, depth = 0) =>
      Array.from({ length: 9 }, (_, level) => ({
        level,
        format: bullet ? LevelFormat.BULLET : [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN][Math.min(depth, 2)],
        text: bullet ? ['●', '○', '■'][level % 3] : `%${level + 1}.`,
        alignment: AlignmentType.LEFT,
        start,
        style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
      }))
    const heading = (id: string) => {
      const s = DOC_STYLES.find((x) => x.id === id)!
      return { run: { font: d.font, size: (s.size ?? d.fontSize) * 2, bold: false, color: s.color?.slice(1) ?? '000000' }, paragraph: { spacing: { before: s.before * 20, after: s.after * 20 } } }
    }
    const blank = { default: new Header({ children: [new Paragraph({})] }) }
    return new Document({
      title: this.script.titlePage.title || 'Untitled',
      creator: this.script.titlePage.author || undefined,
      styles: {
        default: {
          document: { run: { font: d.font, size: Math.round(d.fontSize * 2) } },
          title: heading('title'),
          heading1: heading('h1'),
          heading2: heading('h2'),
          heading3: heading('h3'),
          heading4: heading('h4'),
        },
        paragraphStyles: [{ id: 'Subtitle', name: 'Subtitle', basedOn: 'Normal', next: 'Normal', quickFormat: true, ...heading('subtitle') }],
      },
      numbering: { config: [{ reference: 'bullets', levels: levels(true) }, ...this.numbering.map((n) => ({ reference: n.reference, levels: levels(false, n.start, n.depth) }))] },
      sections: [
        {
          properties: {
            titlePage: d.skipFirst,
            page: {
              // The library swaps the two sides itself for landscape pages.
              size: { width: Math.round(Math.min(geo.pageW, geo.pageH) * TWIP), height: Math.round(Math.max(geo.pageW, geo.pageH) * TWIP), orientation: d.landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT },
              margin: {
                top: Math.round(geo.top * TWIP),
                bottom: Math.round(geo.bottom * TWIP),
                left: Math.round(geo.left * TWIP),
                right: Math.round(geo.right * TWIP),
                header: Math.max(0, Math.round((hfInset(geo.top) - 8) * TWIP)),
                footer: Math.max(0, Math.round((hfInset(geo.bottom) - 8) * TWIP)),
              },
            },
          },
          headers: { default: new Header({ children: [this.zoneLine(header)] }), ...(d.skipFirst && { first: blank.default }) },
          footers: { default: new Footer({ children: [this.zoneLine(footer)] }), ...(d.skipFirst && { first: new Footer({ children: [new Paragraph({})] }) }) },
          children,
        },
      ],
    })
  }
}

export async function buildDocx(script: Script): Promise<{ blob: Blob; missing: number }> {
  const w = new WordWriter(script)
  return { blob: await Packer.toBlob(w.build()), missing: w.missing }
}

/* ---------- Import ---------- */

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** Shrink pictures and give them a size, so pages can be worked out before they load. */
async function preparePictures(root: HTMLElement) {
  for (const img of root.querySelectorAll('img')) {
    if (!img.src.startsWith('data:')) continue
    try {
      const { src, width, height } = await compressImage(await (await fetch(img.src)).blob())
      const k = Math.min(1, 624 / width)
      img.src = src
      img.setAttribute('width', String(Math.round(width * k)))
      img.setAttribute('height', String(Math.round(height * k)))
    } catch {
      img.remove()
    }
  }
}

interface WordElement {
  type: string
  children?: WordElement[]
  styleId?: string | null
  styleName?: string | null
  alignment?: string | null
  numbering?: unknown
  font?: string | null
  fontSize?: number | null
  highlight?: string | null
}

const WORD_ALIGN: Record<string, string> = { center: 'center', right: 'right', end: 'right', both: 'justify', distribute: 'justify' }

/**
 * Word file to HTML. The converter keeps structure but drops alignment, fonts and sizes, so
 * those travel as made-up style names ("look 3") that turn into classes.
 */
async function readWord(arrayBuffer: ArrayBuffer): Promise<{ html: string; looks: string[] }> {
  const mammoth = await import('mammoth')
  const looks: string[] = []
  const rules = new Map<string, string>() // made-up style name to rule
  const visit = (el: WordElement) => {
    el.children?.forEach(visit)
    if (el.type !== 'paragraph' && el.type !== 'run') return
    const css =
      el.type === 'paragraph'
        ? !el.numbering && WORD_ALIGN[el.alignment ?? ''] ? `text-align: ${WORD_ALIGN[el.alignment!]}` : ''
        : [
            el.font && `font-family: "${closestFont(el.font).name}"`,
            el.fontSize && `font-size: ${el.fontSize}pt`,
            el.highlight && el.highlight !== 'none' && `background-color: ${el.highlight.toLowerCase()}`,
          ]
            .filter(Boolean)
            .join('; ')
    if (!css) return
    let i = looks.indexOf(css)
    if (i < 0) i = looks.push(css) - 1
    const h = /^heading ([1-6])$/i.exec(el.styleName ?? '')?.[1]
    const title = /^(title|subtitle)$/i.exec(el.styleName ?? '')?.[1].toLowerCase()
    const name = `look ${i} ${h ?? title ?? ''}`.trim()
    rules.set(name, el.type === 'run' ? `r[style-name='${name}'] => span.look-${i}` : `p[style-name='${name}'] => ${h ? `h${h}` : 'p'}${title ? `.doc-${title}` : ''}.look-${i}:fresh`)
    el.styleName = name
    el.styleId = name
  }
  const options = {
    styleMap: ["p[style-name='Title'] => p.doc-title:fresh", "p[style-name='Subtitle'] => p.doc-subtitle:fresh", 'u => u', 'strike => s', "br[type='page'] => hr.page-break"],
    transformDocument: (d: WordElement) => (visit(d), d),
  }
  // The rules have to be known up front, so the first pass only collects them.
  await mammoth.convertToHtml({ arrayBuffer }, options)
  const out = await mammoth.convertToHtml({ arrayBuffer }, { ...options, styleMap: [...rules.values(), ...options.styleMap] })
  // A rule can't sit inside a paragraph in HTML; a line break can.
  return { html: out.value.replace(/<hr class="page-break"\s*\/?>/g, '<br class="page-break">'), looks }
}

/** Word keeps a page break inside a paragraph. Here it stands between two. */
function splitAtPageBreak(br: Element) {
  const doc = br.ownerDocument
  const page = doc.createElement('div')
  page.dataset.pageBreak = ''
  const block = br.closest('p, h1, h2, h3, h4, h5, h6')
  if (!block || block.closest('li, td, th')) return br.remove()
  const range = doc.createRange()
  range.setStartBefore(block)
  range.setEndBefore(br)
  const before = range.extractContents()
  br.remove()
  const has = (n: ParentNode & Node) => !!n.textContent?.trim() || !!n.querySelector('img')
  if (has(before)) block.before(before)
  block.before(page)
  if (!has(block)) block.remove()
}

/** Read a .docx, .html or .txt file into document content. */
export async function readDocumentFile(file: File): Promise<object> {
  let html: string
  let looks: string[] = []
  if (/\.docx$/i.test(file.name)) {
    const out = await readWord(await file.arrayBuffer())
    looks = out.looks
    html = out.html
  } else {
    const text = await file.text()
    html = /\.html?$/i.test(file.name)
      ? text
      : text
          .replace(/\r\n?/g, '\n')
          .split('\n')
          .map((l) => `<p>${escapeHtml(l)}</p>`)
          .join('')
  }
  const dom = new DOMParser().parseFromString(html, 'text/html')
  dom.querySelectorAll('script, style').forEach((e) => e.remove())
  dom.querySelectorAll<HTMLElement>('.doc-title').forEach((e) => (e.dataset.variant = 'title'))
  dom.querySelectorAll<HTMLElement>('.doc-subtitle').forEach((e) => (e.dataset.variant = 'subtitle'))
  looks.forEach((css, i) => dom.querySelectorAll<HTMLElement>(`.look-${i}`).forEach((e) => (e.style.cssText = css)))
  dom.querySelectorAll('br.page-break').forEach((br) => splitAtPageBreak(br))
  dom.querySelectorAll('h5, h6').forEach((e) => {
    const h = dom.createElement('h4')
    h.append(...e.childNodes)
    e.replaceWith(h)
  })
  await preparePictures(dom.body)
  return generateJSON(dom.body.innerHTML, documentSchema())
}

