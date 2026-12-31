import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { coverFor, coverHasContent, coverTextHtml, PAGE_H_IN, PAGE_W_IN, PX_PER_IN } from '../lib/cover'
import { geometryOf, headerFooter, hfInset, normalizeDocSettings, paperVars, type Zones } from '../lib/document'
import { applyCastColors } from '../lib/docModel'
import { jsonToBlocks } from '../lib/exportFiles'
import { paginate, type PageLine } from '../lib/layout'
import { ELEMENT_SPECS, PAGE, type CoverDesign, type Script } from '../lib/types'

/** A small picture of a file's title page, or of its first page, drawn from what is really in it. */

const BOX_W = 148
const BOX_H = 192
const LETTER = { w: PAGE_W_IN * PX_PER_IN, h: PAGE_H_IN * PX_PER_IN }

/** "load" is only called once the thumbnail is about to be seen. "version" changes when the file does. */
export function PageThumbnail({ id, version, load }: { id: string; version: number; load: (id: string) => Script | null }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    if (near) return
    const seen = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: '200px' })
    seen.observe(ref.current!)
    return () => seen.disconnect()
  }, [near])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const page = useMemo(() => (near ? pageOf(load(id)) : null), [near, id, version])
  return (
    // inert: links inside the page can't be clicked or tabbed to.
    <span ref={ref} inert aria-hidden="true" className="flex items-center justify-center" style={{ width: BOX_W, height: BOX_H }}>
      {page}
    </span>
  )
}

function pageOf(s: Script | null): ReactNode {
  if (!s) return null
  if (s.kind === 'document') return <DocumentPage script={s} />
  const cover = titlePageOf(s)
  return cover ? <CoverPage cover={cover} /> : <ScriptPage script={s} />
}

/** The script's title page, or null while it still has only what a new script starts with. */
function titlePageOf(s: Script): CoverDesign | null {
  const { title, author, source, contact } = s.titlePage
  const named = title.trim() && title.trim() !== 'Untitled Screenplay'
  if (!s.cover && !named && ![author, source, contact].some((v) => v?.trim())) return null
  const cover = coverFor(s)
  return coverHasContent(cover) ? cover : null
}

/** A full-size page, scaled down to fit the thumbnail. */
function Sheet({ w, h, white = false, children }: { w: number; h: number; white?: boolean; children?: ReactNode }) {
  const scale = Math.min(BOX_W / w, BOX_H / h)
  return (
    <span className="block flex-none overflow-hidden rounded-[2px] shadow-md ring-1 ring-black/10" style={{ width: w * scale, height: h * scale, background: white ? '#ffffff' : 'var(--paper)' }}>
      <span className="relative block origin-top-left text-left" style={{ width: w, height: h, transform: `scale(${scale})`, color: 'var(--paper-text)' }}>
        {children}
      </span>
    </span>
  )
}

function CoverPage({ cover }: { cover: CoverDesign }) {
  const px = (inches: number) => inches * PX_PER_IN
  return (
    <Sheet {...LETTER} white>
      {cover.items.map((it) => {
        const at: CSSProperties = { position: 'absolute', left: px(it.x), top: px(it.y), width: px(it.w) }
        return it.kind === 'image' ? (
          <img key={it.id} src={it.src} alt="" className="max-w-none" style={{ ...at, height: px(it.h), opacity: it.opacity }} />
        ) : (
          <span key={it.id} className="cover-text-content block" style={{ ...at, textTransform: it.caps ? 'uppercase' : undefined }} dangerouslySetInnerHTML={{ __html: coverTextHtml(it) }} />
        )
      })}
    </Sheet>
  )
}

const CHAR = PX_PER_IN / 10
const LINE = PX_PER_IN / 6
const LEFT = PAGE.leftIn * PX_PER_IN
const RIGHT = PAGE.rightIn * PX_PER_IN

function ScriptPage({ script }: { script: Script }) {
  const { autoColor, autoColorInText, boldSceneHeadings, sceneNumbers } = script.settings
  // Every block takes at least one line, so this always fills the first page without laying out the rest.
  const blocks = jsonToBlocks(script.content).slice(0, PAGE.linesPerPage + 10)
  const lines = paginate(applyCastColors(blocks, { cast: script.cast, autoColor, autoColorInText })).pages[0]
  const draw = (l: PageLine, key: string, top: number) => {
    const spec = ELEMENT_SPECS[l.type]
    const side = spec.align === 'right' && l.indent === undefined ? { right: RIGHT } : { left: LEFT + (l.indent ?? spec.indent) * CHAR }
    return (
      <span key={key} className="absolute block" style={{ top, ...side }}>
        {l.runs.map((r, i) => (
          <span
            key={i}
            style={{
              color: r.color,
              background: r.bg,
              fontWeight: r.b || (boldSceneHeadings && l.type === 'scene') ? 700 : 400,
              fontStyle: r.i ? 'italic' : undefined,
              textDecoration: r.u ? 'underline' : undefined,
            }}
          >
            {r.text}
          </span>
        ))}
      </span>
    )
  }
  return (
    <Sheet {...LETTER}>
      <span className="block whitespace-pre" style={{ font: `12pt/${LINE}px 'Courier Prime', 'Courier New', monospace` }}>
        {lines.flatMap((l, i) => {
          const top = PAGE.topIn * PX_PER_IN + i * LINE
          return [
            sceneNumbers && l.sceneNumber && (
              <span key={`n${i}`} className="absolute" style={{ top, right: LETTER.w - LEFT + PX_PER_IN / 2 }}>
                {l.sceneNumber}
              </span>
            ),
            draw(l, `l${i}`, top),
            l.pair && draw(l.pair, `r${i}`, top),
          ]
        })}
      </span>
    </Sheet>
  )
}

function DocumentPage({ script }: { script: Script }) {
  const settings = normalizeDocSettings(script.doc)
  const g = geometryOf(settings)
  const body = useRef<HTMLDivElement>(null)
  const [html, setHtml] = useState('')
  const [height, setHeight] = useState(g.contentH)

  useEffect(() => {
    let gone = false
    let release = () => {}
    // Loaded only when there is a document to show.
    import('../lib/docFirstPage')
      .then((m) => {
        if (gone) return
        release = m.loadDocFontFaces()
        setHtml(m.firstPageHtml(script.content))
      })
      .catch((e) => console.error('Could not draw a thumbnail', e))
    return () => {
      gone = true
      release()
    }
  }, [script])

  useEffect(() => {
    if (!html) return
    let gone = false
    const fit = () => !gone && body.current && setHeight(wholeLines(body.current, g.contentW, g.contentH))
    fit()
    // Measuring asked for the fonts; lines can move once they arrive.
    void document.fonts.ready.then(fit)
    return () => {
      gone = true
    }
  }, [html, g.contentW, g.contentH])

  const { header, footer } = headerFooter(settings, 1, script.pages ?? 1)
  const zones = (z: Zones, style: CSSProperties) => (
    <span className="doc-hf" style={style}>
      <span>{z.left}</span>
      <span>{z.center}</span>
      <span>{z.right}</span>
    </span>
  )
  return (
    <Sheet w={g.pageW} h={g.pageH}>
      <div className="doc-paper doc-thumb" style={{ ...paperVars(settings), height: g.pageH, boxShadow: 'none' } as CSSProperties}>
        {zones(header, { top: hfInset(g.top) - 8 })}
        <div className="overflow-hidden" style={{ height }}>
          <div ref={body} className="ProseMirror" dangerouslySetInnerHTML={{ __html: html }} />
        </div>
        {zones(footer, { bottom: hfInset(g.bottom) - 8 })}
      </div>
    </Sheet>
  )
}

/** The most of the page that can show without cutting through a line of text or a picture. */
function wholeLines(body: HTMLElement, contentW: number, contentH: number): number {
  const box = body.getBoundingClientRect()
  const scale = box.width / contentW || 1
  if (box.height / scale <= contentH) return contentH
  const range = document.createRange()
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (n) => (n.nodeType === Node.TEXT_NODE || n.nodeName === 'IMG' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP))
  let cut = contentH
  while (walker.nextNode()) {
    range.selectNode(walker.currentNode)
    for (const r of range.getClientRects()) {
      const top = (r.top - box.top) / scale
      // Something taller than the page has to be cut anyway.
      if (top > 1 && top < cut && (r.bottom - box.top) / scale > contentH + 1) cut = top
    }
  }
  return cut
}
