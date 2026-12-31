import { Extension, Node, mergeAttributes, type CommandProps, type Editor, type Extensions } from '@tiptap/core'
import Blockquote from '@tiptap/extension-blockquote'
import Bold from '@tiptap/extension-bold'
import Document from '@tiptap/extension-document'
import HardBreak from '@tiptap/extension-hard-break'
import Heading from '@tiptap/extension-heading'
import HorizontalRule from '@tiptap/extension-horizontal-rule'
import Italic from '@tiptap/extension-italic'
import Link from '@tiptap/extension-link'
import { BulletList, ListItem, ListKeymap, OrderedList, TaskItem, TaskList } from '@tiptap/extension-list'
import Paragraph from '@tiptap/extension-paragraph'
import Strike from '@tiptap/extension-strike'
import Subscript from '@tiptap/extension-subscript'
import Superscript from '@tiptap/extension-superscript'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import Text from '@tiptap/extension-text'
import TextAlign from '@tiptap/extension-text-align'
import { BackgroundColor, Color, FontFamily, FontSize, TextStyle } from '@tiptap/extension-text-style'
import Underline from '@tiptap/extension-underline'
import { Dropcursor, Gapcursor, TrailingNode } from '@tiptap/extensions'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { cssLine, type DocStyleId } from '../../lib/document'
import { CommentAnchor } from '../marks'
import { uppercaseAtCursor } from '../words'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    documentFormat: {
      /** Normal text, Title, Subtitle or a heading, for the paragraphs in the selection. */
      setDocStyle: (id: DocStyleId) => ReturnType
      /** Line spacing, space before/after (points) and indent (steps of half an inch). null clears one. */
      setParagraphFormat: (patch: Partial<ParagraphAttrs>) => ReturnType
      changeIndent: (by: 1 | -1) => ReturnType
      insertPageBreak: () => ReturnType
      insertPicture: (attrs: { src: string; width: number; height: number; alt?: string }) => ReturnType
    }
  }
}

export interface ParagraphAttrs {
  lineHeight: number | null
  before: number | null
  after: number | null
  indent: number
}

const MAX_INDENT = 12
const num = (v: string | null | undefined) => {
  const n = parseFloat(v ?? '')
  return Number.isFinite(n) ? n : null
}
/** A CSS length as points, for spacing on pasted text. */
const cssPoints = (v: string) => {
  const n = num(v)
  return n === null || !/(pt|px)$/.test(v) ? null : Math.round(Math.max(0, n) * (v.endsWith('px') ? 0.75 : 1) * 10) / 10
}

/** Things that belong to one paragraph and shouldn't be copied when Enter splits it. */
const own = { default: null, keepOnSplit: false, rendered: false }

const DocParagraph = Paragraph.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      variant: {
        default: null,
        keepOnSplit: false,
        parseHTML: (el: HTMLElement) => (['title', 'subtitle'].includes(el.dataset.variant ?? '') ? el.dataset.variant : null),
        renderHTML: (a: Record<string, unknown>) => (a.variant ? { 'data-variant': a.variant } : {}),
      },
    }
  },
})

/** Spacing, indent, alts and the left-off mark / markers. */
const ParagraphFormat = Extension.create({
  name: 'documentFormat',
  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading'],
        attributes: {
          lineHeight: {
            default: null,
            parseHTML: (el) => {
              const own = num(el.dataset.line)
              // Google Docs writes 1.15 spacing as "line-height: 1.38": the multiple times 1.2.
              return own ?? (/^[\d.]+$/.test(el.style.lineHeight) ? Math.round((Number(el.style.lineHeight) / 1.2) * 100) / 100 : null)
            },
            renderHTML: (a) => (a.lineHeight ? { 'data-line': a.lineHeight, style: `line-height: ${cssLine(a.lineHeight as number)}` } : {}),
          },
          before: {
            default: null,
            parseHTML: (el) => num(el.dataset.before) ?? cssPoints(el.style.marginTop),
            renderHTML: (a) => (a.before === null ? {} : { 'data-before': a.before, style: `padding-top: ${a.before}pt` }),
          },
          after: {
            default: null,
            parseHTML: (el) => num(el.dataset.after) ?? cssPoints(el.style.marginBottom),
            renderHTML: (a) => (a.after === null ? {} : { 'data-after': a.after, style: `padding-bottom: ${a.after}pt` }),
          },
          indent: {
            default: 0,
            parseHTML: (el) => num(el.dataset.indent) ?? 0,
            renderHTML: (a) => (a.indent ? { 'data-indent': a.indent, style: `margin-left: ${a.indent * 0.5}in` } : {}),
          },
          alts: { ...own, rendered: true, parseHTML: () => null, renderHTML: (a) => (Array.isArray(a.alts) && a.alts.length ? { 'data-alts': a.alts.length } : {}) },
        },
      },
      {
        types: ['paragraph', 'heading', 'bulletList', 'orderedList', 'taskList', 'blockquote'],
        attributes: { leftOff: { ...own, default: false }, marker: own },
      },
    ]
  },
  addCommands() {
    const eachParagraph = (fn: (node: PMNode) => Record<string, unknown> | null) => ({ state, tr, dispatch }: CommandProps) => {
      let hit = false
      const { from, to } = state.selection
      state.doc.nodesBetween(from, to, (node, pos) => {
        if (!node.isTextblock) return
        const patch = fn(node)
        if (patch) {
          hit = true
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...patch })
        }
      })
      if (hit) dispatch?.(tr)
      return hit
    }
    return {
      setDocStyle:
        (id) =>
        ({ state, tr, dispatch }) => {
          const { paragraph, heading } = state.schema.nodes
          const { from, to } = state.selection
          state.doc.nodesBetween(from, to, (node, pos) => {
            if (!node.isTextblock) return
            const { level: _l, variant: _v, ...rest } = node.attrs
            // The new style brings its own spacing.
            const attrs = { ...rest, before: null, after: null, lineHeight: null }
            if (id[0] === 'h') tr.setNodeMarkup(pos, heading, { ...attrs, level: Number(id[1]) })
            else tr.setNodeMarkup(pos, paragraph, { ...attrs, variant: id === 'normal' ? null : id })
          })
          dispatch?.(tr)
          return true
        },
      setParagraphFormat: (patch) => eachParagraph(() => patch),
      changeIndent: (by) =>
        eachParagraph((node) => {
          const next = Math.min(MAX_INDENT, Math.max(0, (node.attrs.indent as number) + by))
          return next === node.attrs.indent ? null : { indent: next }
        }),
      insertPageBreak:
        () =>
        ({ chain }) =>
          chain().insertContent([{ type: 'pageBreak' }, { type: 'paragraph' }]).scrollIntoView().run(),
      insertPicture:
        (attrs) =>
        ({ chain }) =>
          chain().insertContent({ type: 'image', attrs }).scrollIntoView().run(),
    }
  },
})

/** Ctrl/Cmd+Enter: everything after it starts on a new page. */
const PageBreak = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  selectable: true,
  parseHTML: () => [{ tag: 'div[data-page-break]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-page-break': '', class: 'doc-page-break' })],
})

/** A picture in the line of text, so alignment works like it does for words. Drag the corner to resize. */
const Picture = Node.create({
  name: 'image',
  group: 'inline',
  inline: true,
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      src: { default: null },
      alt: { default: null },
      width: { default: null, parseHTML: (el) => num(el.getAttribute('width')) ?? num(el.style.width) },
      height: { default: null, parseHTML: (el) => num(el.getAttribute('height')) ?? num(el.style.height) },
    }
  },
  parseHTML: () => [{ tag: 'img[src]' }],
  renderHTML: ({ HTMLAttributes }) => ['img', HTMLAttributes],
  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('span')
      dom.className = 'doc-image'
      const img = document.createElement('img')
      img.draggable = false
      dom.appendChild(img)
      let current = node
      const show = () => {
        const { src, alt, width, height } = current.attrs
        if (img.getAttribute('src') !== src) img.src = src
        img.alt = alt ?? ''
        img.style.width = width ? `${width}px` : ''
        img.style.aspectRatio = width && height ? `${width} / ${height}` : ''
      }
      show()
      if (editor.isEditable) {
        const grip = document.createElement('span')
        grip.className = 'doc-image-grip'
        grip.title = 'Drag to resize'
        grip.addEventListener('pointerdown', (e) => {
          e.preventDefault()
          e.stopPropagation()
          const box = img.getBoundingClientRect()
          const ratio = box.height / box.width || 1
          // On-screen size against the size in the document: the page may be zoomed.
          const scale = box.width / (img.offsetWidth || box.width)
          const page = editor.view.dom.getBoundingClientRect().width / scale
          let width = box.width / scale
          const move = (ev: PointerEvent) => {
            width = Math.round(Math.min(page, Math.max(24, (box.width + ev.clientX - e.clientX) / scale)))
            img.style.width = `${width}px`
          }
          const up = () => {
            window.removeEventListener('pointermove', move)
            window.removeEventListener('pointerup', up)
            const pos = getPos()
            if (pos !== undefined) editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, width: Math.round(width), height: Math.round(width * ratio) }))
          }
          window.addEventListener('pointermove', move)
          window.addEventListener('pointerup', up)
        })
        dom.appendChild(grip)
      }
      return {
        dom,
        update(next) {
          if (next.type !== current.type) return false
          current = next
          show()
          return true
        },
        selectNode: () => dom.classList.add('selected'),
        deselectNode: () => dom.classList.remove('selected'),
        stopEvent: (e) => (e.target as HTMLElement).className === 'doc-image-grip',
        ignoreMutation: () => true,
      }
    }
  },
})

/** Bullets and numbers take the size, font and color of the text they belong to. */
const MarkerStyle = Extension.create({
  name: 'listMarkerStyle',
  addProseMirrorPlugins() {
    const key = new PluginKey<DecorationSet>('listMarkerStyle')
    const build = (doc: PMNode) => {
      const decos: Decoration[] = []
      doc.descendants((node, pos) => {
        if (node.isTextblock) return false
        if (node.type.name !== 'listItem') return
        const marks = node.firstChild?.firstChild?.marks ?? []
        const ts = marks.find((m) => m.type.name === 'textStyle')?.attrs ?? {}
        const css = [ts.fontSize && `--mk-size:${ts.fontSize}`, ts.fontFamily && `--mk-font:${ts.fontFamily}`, ts.color && `--mk-color:${ts.color}`, marks.some((m) => m.type.name === 'bold') && '--mk-weight:700'].filter(Boolean)
        if (css.length) decos.push(Decoration.node(pos, pos + node.nodeSize, { style: css.join(';') }))
      })
      return DecorationSet.create(doc, decos)
    }
    return [
      new Plugin({
        key,
        state: { init: (_, s) => build(s.doc), apply: (tr, old) => (tr.docChanged ? build(tr.doc) : old) },
        props: { decorations: (s) => key.getState(s) },
      }),
    ]
  },
})

const inside = (editor: Editor, ...types: string[]) => {
  const { $from } = editor.state.selection
  for (let d = $from.depth; d > 0; d--) if (types.includes($from.node(d).type.name)) return true
  return false
}

/** Indent and outdent, for the toolbar and Tab: nests list items, or moves paragraphs over. */
export function indentSelection(editor: Editor, by: 1 | -1): boolean {
  const item = inside(editor, 'taskItem') ? 'taskItem' : inside(editor, 'listItem') ? 'listItem' : null
  if (item) return by > 0 ? editor.commands.sinkListItem(item) : editor.commands.liftListItem(item)
  return editor.commands.changeIndent(by)
}

/** Back to plain text in the paragraph's own style. Links and comments stay. */
export function clearFormatting(editor: Editor): boolean {
  const { state, view } = editor
  const { from, to, empty } = state.selection
  const tr = state.tr
  for (const type of Object.values(state.schema.marks)) {
    if (type.name === 'link' || type.name === 'commentAnchor') continue
    if (empty) tr.removeStoredMark(type)
    else tr.removeMark(from, to, type)
  }
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.isTextblock) tr.setNodeMarkup(pos, undefined, { ...node.attrs, lineHeight: null, before: null, after: null, indent: 0, textAlign: null })
  })
  view.dispatch(tr)
  return true
}

const Shortcuts = Extension.create({
  name: 'documentShortcuts',
  priority: 200, // before the line break and underline defaults
  addKeyboardShortcuts() {
    const style = (id: DocStyleId) => () => this.editor.commands.setDocStyle(id)
    return {
      'Mod-Enter': () => (inside(this.editor, 'table') ? false : this.editor.commands.insertPageBreak()),
      'Mod-Shift-u': () => uppercaseAtCursor(this.editor),
      'Mod-Alt-0': style('normal'),
      'Mod-Alt-1': style('h1'),
      'Mod-Alt-2': style('h2'),
      'Mod-Alt-3': style('h3'),
      'Mod-Alt-4': style('h4'),
      'Mod-]': () => indentSelection(this.editor, 1) || true,
      'Mod-[': () => indentSelection(this.editor, -1) || true,
      // Without this, Escape selects the whole paragraph and the next key replaces it.
      Escape: () => true,
      'Mod-\\': () => clearFormatting(this.editor),
      Backspace: () => {
        const { empty, $from } = this.editor.state.selection
        if (!empty || $from.parentOffset > 0 || !$from.parent.attrs.indent || inside(this.editor, 'listItem', 'taskItem')) return false
        return this.editor.commands.changeIndent(-1)
      },
    }
  },
})

/** Runs after the list and table keys, so Tab still nests items and moves between cells. */
const TabKey = Extension.create({
  name: 'documentTab',
  priority: 10,
  addKeyboardShortcuts() {
    return {
      Tab: () => {
        const { empty, $from, $to } = this.editor.state.selection
        if (inside(this.editor, 'listItem', 'taskItem', 'table')) return true
        if (!empty && !$from.sameParent($to)) return this.editor.commands.changeIndent(1) || true
        return this.editor.commands.insertContent('\t')
      },
      'Shift-Tab': () => {
        if (!inside(this.editor, 'listItem', 'taskItem', 'table')) this.editor.commands.changeIndent(-1)
        return true
      },
    }
  },
})

/** What a document is made of. The editor adds undo, search, spelling and so on (DocumentApp.tsx). */
export function documentSchema(): Extensions {
  return [
    Document,
    Text,
    DocParagraph,
    Heading.configure({ levels: [1, 2, 3, 4] }).extend({ addKeyboardShortcuts: () => ({}) }),
    ParagraphFormat,
    PageBreak,
    Picture,
    HardBreak.configure({ keepMarks: true }),
    Bold,
    Italic,
    Underline,
    Strike,
    Subscript,
    Superscript,
    TextStyle,
    Color,
    BackgroundColor,
    FontFamily,
    FontSize,
    Link.configure({ openOnClick: false, autolink: true, linkOnPaste: true, defaultProtocol: 'https', HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank', class: null } }),
    TextAlign.configure({ types: ['paragraph', 'heading'], alignments: ['left', 'center', 'right', 'justify'] }),
    BulletList,
    OrderedList,
    ListItem,
    TaskList,
    TaskItem.configure({ nested: true }),
    Blockquote,
    HorizontalRule,
    Table.configure({ resizable: true, renderWrapper: true, cellMinWidth: 40 }),
    TableRow,
    TableHeader,
    TableCell,
    MarkerStyle,
    CommentAnchor,
  ]
}

/** Editing behavior on top of the schema. */
export function documentEditing(): Extensions {
  return [ListKeymap, Shortcuts, TabKey, Dropcursor, Gapcursor, TrailingNode.configure({ node: 'paragraph', notAfter: ['heading', 'bulletList', 'orderedList', 'taskList', 'blockquote'] })]
}

/**
 * Tidy HTML pasted from other apps. Google Docs wraps everything in a <b> that isn't bold,
 * and copied web pages bring the page's own background color.
 */
export function cleanPastedHtml(html: string): string {
  if (!/docs-internal-guid|<b\s[^>]*font-weight:\s*normal/i.test(html)) return html
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('b').forEach((b) => {
    if (b.style.fontWeight === 'normal' || b.id.startsWith('docs-internal-guid')) b.replaceWith(...b.childNodes)
  })
  doc.querySelectorAll<HTMLElement>('[style*="background-color"]').forEach((el) => {
    if (el.style.backgroundColor === 'transparent') el.style.backgroundColor = ''
  })
  return doc.body.innerHTML
}
