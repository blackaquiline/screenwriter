import { generateHTML, type Extensions, type JSONContent } from '@tiptap/core'
import Bold from '@tiptap/extension-bold'
import Document from '@tiptap/extension-document'
import HardBreak from '@tiptap/extension-hard-break'
import Italic from '@tiptap/extension-italic'
import Paragraph from '@tiptap/extension-paragraph'
import Text from '@tiptap/extension-text'
import TextAlign from '@tiptap/extension-text-align'
import { Color, FontFamily, FontSize, TextStyle } from '@tiptap/extension-text-style'
import Underline from '@tiptap/extension-underline'
import { uid, type CoverDesign, type CoverImageItem, type CoverItem, type CoverTextItem, type TitlePage } from './types'

/** The page is laid out at 96 CSS pixels per inch, in the designer and when it is measured for the PDF. */
export const PX_PER_IN = 96
export const PAGE_W_IN = 8.5
export const PAGE_H_IN = 11

/** Line height used by every cover text box (also in index.css). */
export const COVER_LINE_HEIGHT = 1.15

export const COVER_FONTS = [
  { id: 'courier', label: 'Courier Prime', css: "'Courier Prime', 'Courier New', monospace" },
  { id: 'sans', label: 'Sans (Helvetica)', css: 'Helvetica, Arial, sans-serif' },
  { id: 'serif', label: 'Serif (Times)', css: "'Times New Roman', Times, serif" },
] as const

export const COVER_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 42, 48, 60, 72]

/** Extensions for the cover's text boxes. The same list renders the HTML that the PDF export measures. */
export function coverExtensions(): Extensions {
  return [
    Document,
    Paragraph,
    Text,
    HardBreak,
    Bold,
    Italic,
    Underline,
    TextStyle,
    Color,
    FontFamily,
    FontSize,
    TextAlign.configure({ types: ['paragraph'], alignments: ['left', 'center', 'right'] }),
  ]
}

let staticExtensions: Extensions | null = null
export function coverTextHtml(item: CoverTextItem): string {
  staticExtensions ??= coverExtensions()
  return generateHTML(item.doc as JSONContent, staticExtensions)
}

/* ---------- Text helpers ---------- */

type Marks = JSONContent['marks']

function docFromLines(lines: string[], align: 'left' | 'center' | 'right', marks?: Marks): JSONContent {
  return {
    type: 'doc',
    content: lines.map((l) => ({
      type: 'paragraph',
      attrs: { textAlign: align },
      content: l ? [{ type: 'text', text: l, ...(marks && marks.length ? { marks } : {}) }] : undefined,
    })),
  }
}

/** Plain text of a text box: one line per paragraph or line break. */
export function coverPlainText(doc: unknown): string {
  const d = doc as JSONContent
  const paras = (d?.content ?? []).map((p) =>
    (p.content ?? []).map((n) => (n.type === 'hardBreak' ? '\n' : (n.text ?? ''))).join(''),
  )
  return paras.join('\n').replace(/\s+$/, '')
}

/** Replace a text box's words, keeping the style of its first line. */
function withText(item: CoverTextItem, text: string): CoverTextItem {
  const d = item.doc as JSONContent
  const firstPara = d?.content?.[0]
  const align = (firstPara?.attrs?.textAlign as 'left' | 'center' | 'right') ?? 'left'
  const firstText = firstPara?.content?.find((n) => n.type === 'text')
  const lines = text ? text.split('\n') : ['']
  return { ...item, doc: docFromLines(lines, align, firstText?.marks) }
}

const FIELDS: (keyof TitlePage)[] = ['title', 'credit', 'author', 'source', 'draftDate', 'contact']

/**
 * Bring the cover's linked boxes in line with the title page fields. The title can change
 * outside the designer (renaming, copies, imports), and the cover should always show it.
 */
export function reconcileCover(cover: CoverDesign, tp: TitlePage): CoverDesign {
  let changed = false
  const items = cover.items.map((it) => {
    if (it.kind !== 'text' || !it.field) return it
    const want = (tp[it.field] ?? '').replace(/\s+$/, '')
    if (coverPlainText(it.doc) === want) return it
    changed = true
    return withText(it, want)
  })
  return changed ? { ...cover, items } : cover
}

/** Title page fields as they now read on the cover. Fields whose box was removed are cleared, except the title. */
export function titlePageFromCover(cover: CoverDesign, prev: TitlePage): TitlePage {
  const next: TitlePage = { ...prev }
  for (const f of FIELDS) {
    const box = cover.items.find((it): it is CoverTextItem => it.kind === 'text' && it.field === f)
    if (box) next[f] = coverPlainText(box.doc)
    else if (f !== 'title') next[f] = ''
  }
  return next
}

/** The cover to show for a script: its own design, or the standard layout built from its title page. */
export function coverFor(script: { cover?: CoverDesign; titlePage: TitlePage }): CoverDesign {
  return script.cover ? reconcileCover(script.cover, script.titlePage) : defaultCover(script.titlePage)
}

/** True when the cover has anything to print. */
export function coverHasContent(cover: CoverDesign): boolean {
  return cover.items.some((it) => (it.kind === 'image' ? true : coverPlainText(it.doc).trim() !== ''))
}

/* ---------- Standard layout ---------- */

const LINE_IN = (12 * COVER_LINE_HEIGHT) / 72

/**
 * The standard screenplay title page: title centered a third of the way down, then the credit,
 * author and source; contact details bottom left and the draft date bottom right.
 */
export function defaultCover(tp: TitlePage): CoverDesign {
  const lines = (s: string) => Math.max(1, (s || '').split('\n').length)
  const centered = (field: keyof TitlePage, y: number, extra: Partial<CoverTextItem> = {}, marks?: Marks): CoverTextItem => ({
    id: uid(),
    kind: 'text',
    field,
    x: 1,
    y,
    w: 6.5,
    doc: docFromLines((tp[field] || '').split('\n'), 'center', marks),
    ...extra,
  })
  let y = 3.5
  const title = centered('title', y, { caps: true }, [{ type: 'underline' }])
  y += (lines(tp.title) + 3) * LINE_IN
  const credit = centered('credit', y)
  y += (lines(tp.credit) + 1) * LINE_IN
  const author = centered('author', y)
  y += (lines(tp.author) + 3) * LINE_IN
  const source = centered('source', y)
  const bottom = 10
  const contact: CoverTextItem = {
    id: uid(),
    kind: 'text',
    field: 'contact',
    x: 1.5,
    y: bottom - lines(tp.contact) * LINE_IN,
    w: 3.25,
    doc: docFromLines((tp.contact || '').split('\n'), 'left'),
  }
  const date: CoverTextItem = {
    id: uid(),
    kind: 'text',
    field: 'draftDate',
    x: 4.75,
    y: bottom - lines(tp.draftDate) * LINE_IN,
    w: 2.75,
    doc: docFromLines((tp.draftDate || '').split('\n'), 'right'),
  }
  return { v: 1, items: [title, credit, author, source, contact, date] }
}

export function newTextItem(x: number, y: number): CoverTextItem {
  return { id: uid(), kind: 'text', x, y, w: 3, doc: docFromLines(['Text'], 'center') }
}

export const FIELD_LABELS: Record<keyof TitlePage, string> = {
  title: 'Title',
  credit: 'Credit',
  author: 'Author(s)',
  source: 'Based on / source',
  draftDate: 'Draft date',
  contact: 'Contact',
}

/* ---------- Images ---------- */

/** Pictures on one cover may take up this much (as stored text), so scripts stay quick to save and sync. */
export const COVER_IMAGE_BUDGET = 1_500_000
const TARGET_JPEG = 300_000
const TARGET_PNG = 450_000
const MAX_DIM = 1600

export function coverImageBytes(items: CoverItem[]): number {
  return items.reduce((n, it) => n + (it.kind === 'image' ? it.src.length : 0), 0)
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error("That file couldn't be read as a picture."))
    img.src = src
  })
}

function hasTransparency(ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  const data = ctx.getImageData(0, 0, w, h).data
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return true
  return false
}

/**
 * Shrink a picture for the cover: at most 1600 pixels on its long side (about 190 dpi across
 * a full page), stored as JPEG, or as PNG when it has see-through parts (logos). Quality and
 * size step down until it fits a few hundred KB.
 */
export async function compressImage(file: Blob): Promise<{ src: string; width: number; height: number }> {
  const url = URL.createObjectURL(file)
  try {
    const img = await loadImage(url)
    let w = img.naturalWidth || 800
    let h = img.naturalHeight || 600
    const scale = Math.min(1, MAX_DIM / Math.max(w, h))
    w = Math.max(1, Math.round(w * scale))
    h = Math.max(1, Math.round(h * scale))
    const ratio = { width: w, height: h }
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error("This browser can't prepare pictures.")
    const draw = (cw: number, ch: number) => {
      canvas.width = cw
      canvas.height = ch
      ctx.clearRect(0, 0, cw, ch)
      ctx.drawImage(img, 0, 0, cw, ch)
    }
    draw(w, h)
    const transparent = hasTransparency(ctx, w, h)
    for (let attempt = 0; attempt < 8; attempt++) {
      if (transparent) {
        const src = canvas.toDataURL('image/png')
        if (src.length <= TARGET_PNG || w < 200) return { src, ...ratio }
      } else {
        // JPEG has no transparency: paint white paper behind the picture.
        ctx.globalCompositeOperation = 'destination-over'
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, w, h)
        ctx.globalCompositeOperation = 'source-over'
        for (const q of [0.85, 0.75, 0.65]) {
          const src = canvas.toDataURL('image/jpeg', q)
          if (src.length <= TARGET_JPEG || (q === 0.65 && w < 300)) return { src, ...ratio }
        }
      }
      w = Math.round(w * 0.8)
      h = Math.round(h * 0.8)
      draw(w, h)
    }
    return { src: canvas.toDataURL(transparent ? 'image/png' : 'image/jpeg', 0.6), ...ratio }
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function newImageItem(src: string, width: number, height: number, center?: { x: number; y: number }): CoverImageItem {
  const aspect = height / width
  let w = Math.min(4, PAGE_W_IN - 1)
  let h = w * aspect
  if (h > PAGE_H_IN - 2) {
    h = PAGE_H_IN - 2
    w = h / aspect
  }
  const cx = center?.x ?? PAGE_W_IN / 2
  const cy = center?.y ?? PAGE_H_IN / 2
  return { id: uid(), kind: 'image', x: cx - w / 2, y: cy - h / 2, w, h, src }
}

export function formatBytes(n: number): string {
  return n < 1000 ? `${n} B` : n < 1_000_000 ? `${Math.round(n / 1000)} KB` : `${(n / 1_000_000).toFixed(1)} MB`
}
