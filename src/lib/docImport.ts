import { createDocument, saveScript } from './storage'
import { withTitle } from './document'
import type { Script } from './types'

/** Make a new document from a Word, HTML or text file. */
export async function importDocument(file: File): Promise<Script> {
  const { readDocumentFile } = await import('./docWord')
  const content = await readDocumentFile(file)
  const s = withTitle(createDocument(), file.name.replace(/\.[^.]+$/, ''))
  s.content = content
  saveScript(s)
  return s
}
