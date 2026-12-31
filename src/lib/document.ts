import { DEFAULT_SETTINGS, type DocSettings, type HAlign, type Script } from './types'

/**
 * General documents (Script.kind === 'document'): page setup, the built-in paragraph
 * styles and small helpers. A document is stored like a script, so cloud save,
 * snapshots, comments and backups work the same way for both.
 */

export const PX = 96 // CSS pixels per inch
/** Gap drawn between two pages on screen, in px. */
export const PAGE_GAP = 28

export const PAPERS: { id: DocSettings['paper']; label: string; w: number; h: number }[] = [
  { id: 'letter', label: 'Letter (8.5 x 11 in)', w: 8.5, h: 11 },
  { id: 'legal', label: 'Legal (8.5 x 14 in)', w: 8.5, h: 14 },
  { id: 'a4', label: 'A4 (210 x 297 mm)', w: 8.268, h: 11.693 },
  { id: 'a5', label: 'A5 (148 x 210 mm)', w: 5.827, h: 8.268 },
  { id: 'tabloid', label: 'Tabloid (11 x 17 in)', w: 11, h: 17 },
]

/**
 * Line spacing is a multiple of the font's own line, as in Word and Google Docs, not of its size:
 * "single" in these fonts is about 1.15 times the size.
 */
export const cssLine = (multiple: number): string => String(Math.round(multiple * 1.15 * 1000) / 1000)

export const DEFAULT_DOC: DocSettings = {
  paper: 'letter',
  landscape: false,
  margins: { top: 1, bottom: 1, left: 1, right: 1 },
  font: 'Arial',
  fontSize: 11,
  lineHeight: 1.15,
  header: '',
  headerAlign: 'left',
  footer: '',
  footerAlign: 'left',
  pageNumbers: 'none',
  numberOfTotal: false,
  skipFirst: false,
}

export function normalizeDocSettings(d?: Partial<DocSettings>): DocSettings {
  return { ...DEFAULT_DOC, ...d, margins: { ...DEFAULT_DOC.margins, ...d?.margins } }
}

/** Page measurements in px. */
export interface Geometry {
  pageW: number
  pageH: number
  top: number
  bottom: number
  left: number
  right: number
  contentW: number
  contentH: number
}

export function geometryOf(d: DocSettings): Geometry {
  const p = PAPERS.find((x) => x.id === d.paper) ?? PAPERS[0]
  const pageW = (d.landscape ? p.h : p.w) * PX
  const pageH = (d.landscape ? p.w : p.h) * PX
  const m = d.margins
  const [top, bottom, left, right] = [m.top * PX, m.bottom * PX, m.left * PX, m.right * PX]
  return { pageW, pageH, top, bottom, left, right, contentW: pageW - left - right, contentH: pageH - top - bottom }
}

/** CSS variables the page stylesheet reads (see "Documents" in index.css). */
export function paperVars(d: DocSettings, lastFill = 0): Record<string, string> {
  const g = geometryOf(d)
  return {
    '--pw': `${g.pageW}px`,
    '--ph': `${g.pageH}px`,
    '--mt': `${g.top}px`,
    '--mb': `${g.bottom + lastFill}px`,
    '--ml': `${g.left}px`,
    '--mr': `${g.right}px`,
    '--content-h': `${g.contentH}px`,
    '--doc-font': `"${d.font}"`,
    '--doc-size': `${d.fontSize}pt`,
    '--doc-line': cssLine(d.lineHeight),
  }
}

/** Distance from the page's edge to the middle of the header or footer line, in px. */
export const hfInset = (margin: number) => Math.min(0.5 * PX, margin / 2)

export type Zones = Record<HAlign, string>

/** What the header and footer say on a page (1-based). */
export function headerFooter(d: DocSettings, page: number, total: number): { header: Zones; footer: Zones } {
  const header: Zones = { left: '', center: '', right: '' }
  const footer: Zones = { left: '', center: '', right: '' }
  if (page === 1 && d.skipFirst) return { header, footer }
  header[d.headerAlign] = d.header.trim()
  footer[d.footerAlign] = d.footer.trim()
  if (d.pageNumbers !== 'none') {
    const n = d.numberOfTotal ? `Page ${page} of ${total}` : String(page)
    const [zone, at] = d.pageNumbers === 'top-right' ? [header, 'right' as const] : [footer, d.pageNumbers === 'bottom-center' ? ('center' as const) : ('right' as const)]
    zone[at] = zone[at] ? `${zone[at]}   ${n}` : n
  }
  return { header, footer }
}

/* ---------- Paragraph styles ---------- */

export type DocStyleId = 'normal' | 'title' | 'subtitle' | 'h1' | 'h2' | 'h3' | 'h4'

export interface DocStyle {
  id: DocStyleId
  label: string
  /** Points. Undefined: the document's own text size. */
  size?: number
  color?: string
  before: number
  after: number
}

/** Sizes and spacing in points. index.css repeats these for the editor. */
export const DOC_STYLES: DocStyle[] = [
  { id: 'normal', label: 'Normal text', before: 0, after: 0 },
  { id: 'title', label: 'Title', size: 26, before: 0, after: 3 },
  { id: 'subtitle', label: 'Subtitle', size: 15, color: '#666666', before: 0, after: 16 },
  { id: 'h1', label: 'Heading 1', size: 20, before: 20, after: 6 },
  { id: 'h2', label: 'Heading 2', size: 16, before: 18, after: 6 },
  { id: 'h3', label: 'Heading 3', size: 14, color: '#434343', before: 16, after: 4 },
  { id: 'h4', label: 'Heading 4', size: 12, color: '#666666', before: 14, after: 4 },
]

export function styleOf(type: string, attrs: Record<string, unknown> = {}): DocStyle {
  const id = type === 'heading' ? `h${Math.min(4, Number(attrs.level) || 1)}` : ((attrs.variant as string) ?? 'normal')
  return DOC_STYLES.find((s) => s.id === id) ?? DOC_STYLES[0]
}

export const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72, 96]

/** "14px", "10.5pt" or "14" as points. */
export function toPoints(size: string | null | undefined): number | null {
  const m = /^\s*([\d.]+)\s*(pt|px)?\s*$/.exec(size ?? '')
  if (!m) return null
  const n = Number(m[1]) * (m[2] === 'px' ? 0.75 : 1)
  return Number.isFinite(n) && n > 0 ? Math.round(n * 10) / 10 : null
}

/* ---------- Content helpers ---------- */

export interface DocNode {
  type?: string
  text?: string
  attrs?: Record<string, unknown>
  marks?: { type: string; attrs?: Record<string, unknown> }[]
  content?: DocNode[]
}

/** Comments, markers and alts are for the writer and never leave the app. */
export function withoutComments(n: DocNode): DocNode {
  return {
    ...n,
    ...(n.marks && { marks: n.marks.filter((m) => m.type !== 'commentAnchor') }),
    ...(n.attrs && { attrs: { ...n.attrs, alts: null, marker: null, leftOff: false } }),
    ...(n.content && { content: n.content.map(withoutComments) }),
  }
}

const TEXTBLOCKS = new Set(['paragraph', 'heading', 'block'])

/** Plain text: one line per paragraph, list markers and tabs between table cells included. */
export function documentText(doc: unknown): string {
  const out: string[] = []
  const inline = (n: DocNode) => (n.content ?? []).map((c) => (c.type === 'hardBreak' ? '\n' : (c.text ?? ''))).join('')
  const walk = (n: DocNode, prefix: string) => {
    if (TEXTBLOCKS.has(n.type ?? '')) {
      out.push(prefix + inline(n))
      return
    }
    if (n.type === 'horizontalRule') out.push('----------')
    if (n.type === 'tableRow') {
      out.push((n.content ?? []).map((c) => (c.content ?? []).map(inline).join(' ')).join('\t'))
      return
    }
    const pad = ' '.repeat(prefix.length)
    ;(n.content ?? []).forEach((c, i) => {
      if (c.type === 'listItem') walk(c, `${pad}${n.type === 'orderedList' ? `${(Number(n.attrs?.start) || 1) + i}.` : '-'} `)
      else if (c.type === 'taskItem') walk(c, `${pad}[${c.attrs?.checked ? 'x' : ' '}] `)
      else walk(c, i === 0 ? prefix : pad)
    })
  }
  walk(doc as DocNode, '')
  return out.join('\n')
}

/* ---------- Naming a new document after its first line ---------- */

const TITLE_MAX = 60

/** The first two lines with words in them. Blank lines, rules and pictures don't count. */
function firstLines(doc: DocNode): string[] {
  const found: string[] = []
  const walk = (n: DocNode) => {
    if (found.length > 1) return
    if (!TEXTBLOCKS.has(n.type ?? '')) return (n.content ?? []).forEach(walk)
    const text = (n.content ?? []).map((c) => (c.type === 'hardBreak' ? '\n' : (c.text ?? ''))).join('')
    for (const line of text.split('\n')) if (/[\p{L}\p{N}]/u.test(line)) found.push(line.trim().replace(/\s+/g, ' '))
  }
  walk(doc)
  return found
}

/** A long line is cut after a whole word. */
function clipTitle(line: string): string {
  const chars = [...line]
  if (chars.length <= TITLE_MAX) return line
  const cut = chars.slice(0, TITLE_MAX + 1).join('')
  const space = cut.lastIndexOf(' ')
  return space > 0 ? cut.slice(0, space).replace(/[\s,;:.-]+$/, '') : chars.slice(0, TITLE_MAX).join('')
}

/**
 * While a new document has autoTitle, its title is its first line of text. Once there is
 * text after that line the name is settled, and later edits don't change it.
 */
export function autoTitled(s: Script): Script {
  if (!s.autoTitle) return s
  const [first, next] = firstLines(s.content as DocNode)
  const title = first ? clipTitle(first) : UNTITLED_DOCUMENT
  return { ...s, titlePage: { ...s.titlePage, title }, autoTitle: next ? undefined : true }
}

/** Give a file a chosen title, which stops it from following the first line. */
export const withTitle = (s: Script, title: string): Script => ({ ...s, titlePage: { ...s.titlePage, title }, autoTitle: undefined })

export const countWords = (text: string) => text.match(/\S*[\p{L}\p{N}]\S*/gu)?.length ?? 0

const UNTITLED_DOCUMENT = 'Untitled Document'

export function blankDocument(id: string): Script {
  const now = Date.now()
  return {
    kind: 'document',
    doc: normalizeDocSettings(),
    pages: 1,
    id,
    autoTitle: true,
    titlePage: { title: UNTITLED_DOCUMENT, credit: '', author: '', source: '', draftDate: '', contact: '' },
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
    settings: { ...DEFAULT_SETTINGS },
    cast: {},
    createdAt: now,
    updatedAt: now,
  }
}
