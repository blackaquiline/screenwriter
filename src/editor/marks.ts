import { Mark, mergeAttributes } from '@tiptap/core'
import type { BreakdownCategory } from '../lib/types'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    breakdownTag: {
      setBreakdownTag: (category: BreakdownCategory) => ReturnType
      unsetBreakdownTags: () => ReturnType
    }
    commentAnchor: {
      setCommentAnchor: (id: string) => ReturnType
      removeCommentAnchor: (id: string) => ReturnType
    }
  }
}

/** Production breakdown tag (Cast, Props, Wardrobe, VFX, Locations) on a stretch of text. */
export const BreakdownTag = Mark.create({
  name: 'breakdownTag',
  excludes: '',
  inclusive: false,
  addAttributes() {
    return { category: { default: 'props', parseHTML: (el) => el.getAttribute('data-bd'), renderHTML: (a) => ({ 'data-bd': a.category }) } }
  },
  parseHTML: () => [{ tag: 'span[data-bd]' }],
  renderHTML: ({ HTMLAttributes }) => ['span', mergeAttributes(HTMLAttributes, { class: 'bd-tag' }), 0],
  addCommands() {
    return {
      setBreakdownTag:
        (category) =>
        ({ state, tr, dispatch }) => {
          const { from, to, empty } = state.selection
          if (empty) return false
          const type = state.schema.marks.breakdownTag
          // One tag per category on a stretch of text: replace an existing tag of the same category.
          state.doc.nodesBetween(from, to, (node, pos) => {
            node.marks.filter((m) => m.type === type && m.attrs.category === category).forEach((m) => tr.removeMark(Math.max(pos, from), Math.min(pos + node.nodeSize, to), m))
          })
          tr.addMark(from, to, type.create({ category }))
          dispatch?.(tr)
          return true
        },
      unsetBreakdownTags:
        () =>
        ({ state, tr, dispatch }) => {
          const { from, to } = state.selection
          tr.removeMark(from, to, state.schema.marks.breakdownTag)
          dispatch?.(tr)
          return true
        },
    }
  },
})

/** Anchors a comment thread to a stretch of text. */
export const CommentAnchor = Mark.create({
  name: 'commentAnchor',
  excludes: '',
  inclusive: false,
  addAttributes() {
    return { id: { default: null, parseHTML: (el) => el.getAttribute('data-comment-id'), renderHTML: (a) => ({ 'data-comment-id': a.id }) } }
  },
  parseHTML: () => [{ tag: 'span[data-comment-id]' }],
  renderHTML: ({ HTMLAttributes }) => ['span', mergeAttributes(HTMLAttributes, { class: 'comment-anchor' }), 0],
  addCommands() {
    return {
      setCommentAnchor:
        (id) =>
        ({ state, tr, dispatch }) => {
          const { from, to, empty } = state.selection
          if (empty) return false
          tr.addMark(from, to, state.schema.marks.commentAnchor.create({ id }))
          dispatch?.(tr)
          return true
        },
      removeCommentAnchor:
        (id) =>
        ({ state, tr, dispatch }) => {
          const type = state.schema.marks.commentAnchor
          state.doc.descendants((node, pos) => {
            node.marks.filter((m) => m.type === type && m.attrs.id === id).forEach((m) => tr.removeMark(pos, pos + node.nodeSize, m))
          })
          dispatch?.(tr)
          return true
        },
    }
  },
})
