import { coverFor } from './cover'
import { applyCastColors, stripColors } from './docModel'
import { documentText } from './document'
import { safeName } from './download'
import { exportFdx } from './fdx'
import { exportFountain } from './fountain'
import { loadPdf } from './pdfLoader'
import type { Block, ElementType, Run, Script } from './types'

/** Builds export files from stored scripts and documents, without opening them in an editor. */

type JNode = { type?: string; text?: string; attrs?: Record<string, unknown>; marks?: { type: string; attrs?: Record<string, unknown> }[]; content?: JNode[] }

/** Read a stored TipTap document into blocks without mounting an editor. */
export function jsonToBlocks(doc: unknown): Block[] {
  return (((doc as JNode)?.content ?? []) as JNode[]).map((node) => {
    const runs: Run[] = []
    for (const c of node.content ?? []) {
      if (c.type === 'hardBreak') runs.push({ text: '\n' })
      else if (c.type === 'text') {
        const r: Run = { text: c.text ?? '' }
        for (const m of c.marks ?? []) {
          if (m.type === 'bold') r.b = true
          else if (m.type === 'italic') r.i = true
          else if (m.type === 'underline') r.u = true
          else if (m.type === 'textStyle') {
            if (m.attrs?.color) r.color = m.attrs.color as string
            if (m.attrs?.backgroundColor) r.bg = m.attrs.backgroundColor as string
          }
        }
        runs.push(r)
      }
    }
    const type = (node.attrs?.type as ElementType) ?? 'action'
    return type === 'character' && node.attrs?.dual ? { type, runs, dual: true } : { type, runs }
  })
}

export type ScriptFormat = 'pdf' | 'fdx' | 'fountain'
export type DocumentFormat = 'pdf' | 'docx' | 'txt'

export interface ScriptExportOptions {
  includeTitle: boolean
  sceneNumbers: boolean
  clean: boolean
  boldScenes: boolean
}

/** The options a script exports with unless the writer changes them. */
export const defaultExportOptions = (s: Script): ScriptExportOptions => ({
  includeTitle: true,
  sceneNumbers: s.settings.sceneNumbers,
  clean: s.settings.exportClean,
  boldScenes: !!s.settings.boldSceneHeadings,
})

export async function buildScriptFile(script: Script, format: ScriptFormat, o: ScriptExportOptions = defaultExportOptions(script)): Promise<Blob> {
  const blocks = jsonToBlocks(script.content)
  if (format === 'fdx') return new Blob([exportFdx(blocks, script.titlePage, o.sceneNumbers)], { type: 'application/xml' })
  if (format === 'fountain') return new Blob([exportFountain(blocks, script.titlePage, o.sceneNumbers)], { type: 'text/plain;charset=utf-8' })
  const { buildPdf } = await loadPdf()
  const colored = applyCastColors(blocks, { cast: script.cast, autoColor: script.settings.autoColor, autoColorInText: script.settings.autoColorInText })
  return buildPdf(o.clean ? stripColors(colored) : colored, {
    titlePage: script.titlePage,
    cover: script.cover ? coverFor(script) : undefined,
    includeTitlePage: o.includeTitle,
    sceneNumbers: o.sceneNumbers,
    clean: o.clean,
    boldSceneHeadings: o.boldScenes,
  })
}

export async function buildDocumentFile(doc: Script, format: DocumentFormat): Promise<{ blob: Blob; missing?: number }> {
  if (format === 'pdf') return (await import('./docPdf')).buildDocumentPdf(doc)
  if (format === 'docx') return (await import('./docWord')).buildDocx(doc)
  return { blob: new Blob([documentText(doc.content)], { type: 'text/plain;charset=utf-8' }) }
}

/** Several files as one .zip, so the browser downloads once. Files with the same title are numbered. */
export async function buildZip(files: Script[], formats: { script: ScriptFormat; document: DocumentFormat }, onProgress: (done: number) => void): Promise<{ blob: Blob; missing: number }> {
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  const used = new Set<string>()
  let missing = 0
  for (const [i, s] of files.entries()) {
    onProgress(i)
    const isDoc = s.kind === 'document'
    const ext = isDoc ? formats.document : formats.script
    let blob: Blob
    if (isDoc) {
      const r = await buildDocumentFile(s, formats.document)
      blob = r.blob
      missing += r.missing ?? 0
    } else blob = await buildScriptFile(s, formats.script)
    const base = safeName(s.titlePage.title, isDoc ? 'document' : 'screenplay')
    let name = `${base}.${ext}`
    // Compared without case: Windows and Mac treat "Draft" and "draft" as the same file.
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base}_${n}.${ext}`
    used.add(name.toLowerCase())
    zip.file(name, blob)
  }
  return { blob: await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }), missing }
}
