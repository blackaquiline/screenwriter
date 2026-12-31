import { generateHTML, type JSONContent } from '@tiptap/core'
import { documentSchema } from '../editor/document/extensions'
import { withoutComments, type DocNode } from './document'

export { loadDocFontFaces } from './docFonts'

/** More than fits on the largest page in small type, counting every paragraph as at least one short line. */
const ENOUGH = 20_000
const MIN_PARAGRAPH = 80

/** The start of a document as HTML, stopping soon after its first page is full, so long documents cost no more than short ones. */
export function firstPageHtml(content: unknown): string {
  let left = ENOUGH
  const take = (n: DocNode): DocNode => {
    if (!n.content) {
      left -= n.text?.length ?? 0
      return n
    }
    if (n.type === 'paragraph' || n.type === 'heading') left -= MIN_PARAGRAPH
    const kept: DocNode[] = []
    for (const c of n.content) {
      if (left <= 0) break
      if (c.type === 'pageBreak') {
        left = 0
        break
      }
      kept.push(take(c))
    }
    return { ...n, content: kept }
  }
  return generateHTML(withoutComments(take(content as DocNode)) as JSONContent, documentSchema())
}
