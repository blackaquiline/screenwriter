import type { Block, ElementType, Run, TitlePage } from './types'

/* Final Draft (.fdx) import and export. */

const TO_FDX: Record<ElementType, string> = {
  scene: 'Scene Heading',
  action: 'Action',
  character: 'Character',
  parenthetical: 'Parenthetical',
  dialogue: 'Dialogue',
  transition: 'Transition',
  shot: 'Shot',
}

const FROM_FDX: Record<string, ElementType> = {
  'scene heading': 'scene',
  action: 'action',
  general: 'action',
  character: 'character',
  parenthetical: 'parenthetical',
  dialogue: 'dialogue',
  transition: 'transition',
  shot: 'shot',
  'new act': 'action',
  'end of act': 'action',
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function textXml(runs: Run[], upper: boolean): string {
  if (!runs.length) return '<Text></Text>'
  return runs
    .map((r) => {
      const styles = [r.b && 'Bold', r.i && 'Italic', r.u && 'Underline'].filter(Boolean).join('+')
      const t = upper ? r.text.toUpperCase() : r.text
      return `<Text${styles ? ` Style="${styles}"` : ''}>${esc(t)}</Text>`
    })
    .join('')
}

export function exportFdx(blocks: Block[], tp: TitlePage, sceneNumbers: boolean): string {
  let scene = 0
  const paras = blocks.map((b) => {
    const upper = b.type === 'scene' || b.type === 'character' || b.type === 'transition' || b.type === 'shot'
    const num = b.type === 'scene' && sceneNumbers ? ` Number="${++scene}"` : ''
    // Final Draft keeps line breaks inside a paragraph as separate Text runs with a newline.
    return `    <Paragraph Type="${TO_FDX[b.type]}"${num}>${textXml(b.runs, upper)}</Paragraph>`
  })
  const center = (t: string) => `      <Paragraph Alignment="Center" Type="General"><Text>${esc(t)}</Text></Paragraph>`
  const left = (t: string) => `      <Paragraph Alignment="Left" Type="General"><Text>${esc(t)}</Text></Paragraph>`
  const blank = '      <Paragraph Alignment="Left" Type="General"><Text></Text></Paragraph>'
  const tpLines: string[] = []
  if (Object.values(tp).some((v) => v?.trim())) {
    for (let i = 0; i < 18; i++) tpLines.push(blank)
    if (tp.title) tpLines.push(...tp.title.split('\n').map(center), blank)
    if (tp.credit) tpLines.push(...tp.credit.split('\n').map(center), blank)
    if (tp.author) tpLines.push(...tp.author.split('\n').map(center), blank)
    if (tp.source) tpLines.push(...tp.source.split('\n').map(center))
    for (let i = 0; i < 14; i++) tpLines.push(blank)
    if (tp.contact) tpLines.push(...tp.contact.split('\n').map(left))
    if (tp.draftDate) tpLines.push(...tp.draftDate.split('\n').map(left))
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<FinalDraft DocumentType="Script" Template="No" Version="5">
  <Content>
${paras.join('\n')}
  </Content>
  <TitlePage>
    <Content>
${tpLines.join('\n')}
    </Content>
  </TitlePage>
</FinalDraft>
`
}

function readRuns(p: Element): Run[] {
  const runs: Run[] = []
  for (const t of Array.from(p.getElementsByTagName('Text'))) {
    const style = (t.getAttribute('Style') ?? '').toLowerCase()
    const text = t.textContent ?? ''
    if (!text) continue
    runs.push({ text, ...(style.includes('bold') && { b: true }), ...(style.includes('italic') && { i: true }), ...(style.includes('underline') && { u: true }) })
  }
  return runs
}

export function importFdx(xml: string): { blocks: Block[]; titlePage: Partial<TitlePage> } {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error('This file is not valid Final Draft XML.')
  const root = doc.documentElement
  const content = Array.from(root.children).find((c) => c.tagName === 'Content')
  const blocks: Block[] = []
  if (content) {
    // Paragraphs may sit inside DualDialogue wrappers; take them all in document order.
    for (const p of Array.from(content.getElementsByTagName('Paragraph'))) {
      const type = FROM_FDX[(p.getAttribute('Type') ?? 'Action').toLowerCase()] ?? 'action'
      blocks.push({ type, runs: readRuns(p) })
    }
  }
  const titlePage: Partial<TitlePage> = {}
  const tpEl = Array.from(root.children).find((c) => c.tagName === 'TitlePage')
  if (tpEl) {
    const lines = Array.from(tpEl.getElementsByTagName('Paragraph'))
      .map((p) => ({ text: readRuns(p).map((r) => r.text).join('').trim(), center: (p.getAttribute('Alignment') ?? '').toLowerCase() === 'center' }))
      .filter((l) => l.text)
    const centered = lines.filter((l) => l.center).map((l) => l.text)
    const others = lines.filter((l) => !l.center).map((l) => l.text)
    if (centered[0]) titlePage.title = centered[0]
    const creditIdx = centered.findIndex((t, i) => i > 0 && /^(written|screenplay|story|teleplay)?\s*by\b|^by$/i.test(t))
    if (creditIdx > 0) {
      titlePage.credit = centered[creditIdx]
      if (centered[creditIdx + 1]) titlePage.author = centered[creditIdx + 1]
      if (centered[creditIdx + 2]) titlePage.source = centered.slice(creditIdx + 2).join('\n')
    } else if (centered[1]) titlePage.author = centered[1]
    if (others.length) titlePage.contact = others.join('\n')
  }
  return { blocks, titlePage }
}
