import { blocksToJSON } from './docModel'
import { importDocument } from './docImport'
import { importFdx } from './fdx'
import { importFountain } from './fountain'
import { blankScript } from './sample'
import { newId, normalizeScript } from './storage'
import type { Script } from './types'

export const IMPORT_ACCEPT = '.docx,.html,.htm,.txt,.fdx,.fountain,.spmd'

/** Final Draft and Fountain files become scripts, anything else a document. Opening the result saves it. */
export async function importFile(file: File): Promise<Script> {
  if (!/\.(fdx|fountain|spmd)$/i.test(file.name)) return importDocument(file)
  const text = await file.text()
  const { titlePage, blocks } = /\.fdx$/i.test(file.name) ? importFdx(text) : importFountain(text)
  const s = normalizeScript(blankScript(newId()))
  s.titlePage = { ...s.titlePage, title: file.name.replace(/\.[^.]+$/, ''), ...titlePage }
  s.content = blocksToJSON(blocks)
  return s
}
