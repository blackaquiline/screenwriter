import { Extension, Node, mergeAttributes, type Editor } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import type { ElementType } from '../lib/types'
import { ELEMENT_ORDER } from '../lib/types'
import { uppercaseAtCursor } from './words'
import { DUAL_SHORTCUT, dualEnter, toggleDualDialogue } from './dual'
import { acceptSuggestion, moveSuggestion, dismissSuggestion, suggestionKey } from './suggestions'

/** Enter at the end of a block creates this element next. */
const ENTER_NEXT: Record<ElementType, ElementType> = {
  scene: 'action',
  action: 'action',
  character: 'dialogue',
  parenthetical: 'dialogue',
  dialogue: 'action',
  transition: 'scene',
  shot: 'action',
}

/** Enter on an empty block turns it into this element instead. */
const ENTER_EMPTY: Record<ElementType, ElementType> = {
  action: 'scene',
  scene: 'action',
  character: 'action',
  dialogue: 'action',
  parenthetical: 'dialogue',
  transition: 'scene',
  shot: 'action',
}

const TAB_NEXT: Record<ElementType, ElementType> = {
  action: 'character',
  character: 'transition',
  transition: 'action',
  scene: 'action',
  dialogue: 'parenthetical',
  parenthetical: 'dialogue',
  shot: 'action',
}

const SHIFT_TAB_NEXT: Record<ElementType, ElementType> = {
  action: 'scene',
  scene: 'shot',
  shot: 'action',
  character: 'action',
  transition: 'character',
  dialogue: 'character',
  parenthetical: 'dialogue',
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    screenplay: {
      setElement: (type: ElementType) => ReturnType
    }
  }
}

export function currentElement(editor: Editor): ElementType {
  return (editor.state.selection.$from.parent.attrs.type as ElementType) ?? 'action'
}

/** Change the element type of the block(s) under the selection. */
function setElement(editor: Editor, type: ElementType): boolean {
  const { state, view } = editor
  const { from, to, $from } = state.selection
  let tr = state.tr
  const single = $from.parent
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name !== 'block') return
    // Only a character cue can be dual dialogue.
    tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, type, dual: type === 'character' ? node.attrs.dual : false })
    return false
  })
  // Parentheticals get their parentheses automatically.
  if (from === to && single.type.name === 'block') {
    const start = $from.before() + 1
    const text = single.textContent
    if (type === 'parenthetical' && text === '') {
      tr = tr.insertText('()', start)
      tr = tr.setSelection(TextSelection.create(tr.doc, start + 1))
    } else if (type !== 'parenthetical' && text === '()') {
      tr = tr.delete(start, start + 2)
    }
  }
  view.dispatch(tr.scrollIntoView())
  return true
}

export const ScreenplayBlock = Node.create({
  name: 'block',
  group: 'block',
  content: 'inline*',
  defining: true,

  addAttributes() {
    return {
      type: {
        default: 'action',
        parseHTML: (el) => el.getAttribute('data-type') ?? 'action',
        renderHTML: (attrs) => ({ 'data-type': attrs.type, class: `sp sp-${attrs.type}` }),
      },
      /** Stable id for scene headings, so beat cards and the stash can refer to scenes. */
      sid: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-sid'),
        renderHTML: (attrs) => (attrs.sid ? { 'data-sid': attrs.sid } : {}),
      },
      /** On a character cue: dual dialogue with the speech right before it (see lib/layout findDualPairs). */
      dual: {
        default: false,
        parseHTML: (el) => el.getAttribute('data-dual') === 'true',
        renderHTML: (attrs) => (attrs.dual ? { 'data-dual': 'true' } : {}),
      },
      /** Alternate versions of this paragraph (see editor/alts.ts). Only the count reaches the DOM, for the margin marker. */
      alts: {
        default: null,
        parseHTML: () => null,
        renderHTML: (attrs) => (Array.isArray(attrs.alts) && attrs.alts.length ? { 'data-alts': String(attrs.alts.length) } : {}),
      },
      /** The "left off here" mark (see editor/bookmarks.ts). Not copied by splits or pastes. */
      leftOff: {
        default: false,
        keepOnSplit: false,
        parseHTML: () => false,
        renderHTML: () => ({}),
      },
      /** A named marker, { id, name } (see editor/bookmarks.ts). Not copied by splits or pastes. */
      marker: {
        default: null,
        keepOnSplit: false,
        parseHTML: () => null,
        renderHTML: () => ({}),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'p' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['p', mergeAttributes(HTMLAttributes), 0]
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('sceneIds'),
        // Every scene heading gets a unique id; duplicates (from splitting or pasting) get fresh ones.
        appendTransaction: (trs, _old, state) => {
          if (!trs.some((t) => t.docChanged || t.getMeta('ensureSceneIds'))) return null
          const seen = new Set<string>()
          let tr = state.tr
          let changed = false
          state.doc.forEach((node, pos) => {
            if (node.attrs.type !== 'scene') return
            let sid = node.attrs.sid as string | null
            if (!sid || seen.has(sid)) {
              sid = Math.random().toString(36).slice(2, 10)
              tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, sid })
              changed = true
            }
            seen.add(sid)
          })
          if (!changed) return null
          return tr.setMeta('addToHistory', false)
        },
      }),
    ]
  },

  addCommands() {
    return {
      setElement:
        (type) =>
        ({ editor }) =>
          setElement(editor, type),
    }
  },
})

/** Keyboard flow: Enter / Tab / shortcuts, plus a few smart typing helpers. */
export const ScreenplayKeymap = Extension.create({
  name: 'screenplayKeymap',
  priority: 1000,

  addKeyboardShortcuts() {
    const ed = () => this.editor
    const sug = () => suggestionKey.getState(ed().state)
    const shortcuts: Record<string, () => boolean> = {
      Enter: () => {
        const editor = ed()
        const s = sug()
        if (s?.active && s.items.length) return acceptSuggestion(editor.view)
        if (dualEnter(editor)) return true
        const { state, view } = editor
        const { $from, empty } = state.selection
        if (!empty) return false
        const node = $from.parent
        if (node.type.name !== 'block') return false
        const type = node.attrs.type as ElementType
        const text = node.textContent

        if (text === '' || (type === 'parenthetical' && text === '()')) {
          return setElement(editor, ENTER_EMPTY[type])
        }
        const atEnd = $from.parentOffset === node.content.size
        // Inside "(...)" with only ")" after the cursor counts as the end.
        const beforeClose = type === 'parenthetical' && text.endsWith(')') && $from.parentOffset === node.content.size - 1
        if (atEnd || beforeClose) {
          const pos = $from.after()
          const nextType = ENTER_NEXT[type]
          const tr = state.tr.insert(pos, state.schema.nodes.block.create({ type: nextType }))
          tr.setSelection(TextSelection.create(tr.doc, pos + 1))
          view.dispatch(tr.scrollIntoView())
          return true
        }
        // Mid-block: split and keep the same element.
        const tr = state.tr.split($from.pos, 1, [{ type: state.schema.nodes.block, attrs: { type } }])
        view.dispatch(tr.scrollIntoView())
        return true
      },
      'Shift-Enter': () => ed().commands.setHardBreak(),
      // Ctrl+U / Cmd+U: word at the cursor (or the selection) to UPPERCASE.
      // This replaces the Underline extension's Mod-U; underline moves to Shift+Ctrl/Cmd+U below.
      'Mod-u': () => uppercaseAtCursor(ed()),
      'Mod-U': () => uppercaseAtCursor(ed()),
      // Shift+Ctrl+U / Shift+Cmd+U: toggle underline. Listed before ProseMirror would fall back
      // to the unshifted Mod-U above, so the shifted key never uppercases.
      'Mod-Shift-u': () => ed().commands.toggleUnderline(),
      'Mod-Shift-U': () => ed().commands.toggleUnderline(),
      Tab: () => {
        const s = sug()
        if (s?.active && s.items.length) return acceptSuggestion(ed().view)
        return setElement(ed(), TAB_NEXT[currentElement(ed())])
      },
      'Shift-Tab': () => setElement(ed(), SHIFT_TAB_NEXT[currentElement(ed())]),
      ArrowDown: () => {
        const s = sug()
        if (s?.active && s.items.length) return moveSuggestion(ed().view, 1)
        return false
      },
      ArrowUp: () => {
        const s = sug()
        if (s?.active && s.items.length) return moveSuggestion(ed().view, -1)
        return false
      },
      Escape: () => {
        const s = sug()
        if (s?.active && s.items.length) return dismissSuggestion(ed().view)
        return false
      },
    }
    ELEMENT_ORDER.forEach((type, i) => {
      shortcuts[`Mod-${i + 1}`] = () => setElement(ed(), type)
      shortcuts[`Alt-${i + 1}`] = () => setElement(ed(), type)
    })
    shortcuts[`Mod-${DUAL_SHORTCUT}`] = () => toggleDualDialogue(ed())
    shortcuts[`Alt-${DUAL_SHORTCUT}`] = () => toggleDualDialogue(ed())
    return shortcuts
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('screenplaySmartTyping'),
        props: {
          handleTextInput: (view, from, to, text) => {
            const { state } = view
            const $from = state.doc.resolve(from)
            const node = $from.parent
            if (node.type.name !== 'block') return false
            const type = node.attrs.type as ElementType
            const before = node.textBetween(0, $from.parentOffset)

            // "(" on an empty dialogue line starts a parenthetical.
            if (text === '(' && type === 'dialogue' && node.textContent === '') {
              const start = $from.before()
              let tr = state.tr.setNodeMarkup(start, undefined, { type: 'parenthetical' })
              tr = tr.insertText('()', start + 1)
              tr = tr.setSelection(TextSelection.create(tr.doc, start + 2))
              view.dispatch(tr)
              return true
            }
            // Typing ")" right before an existing ")" steps over it.
            if (text === ')' && from === to && state.doc.textBetween(from, Math.min(from + 1, $from.end())) === ')') {
              view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, from + 1)))
              return true
            }
            // "int." / "ext." at the start of an action line becomes a scene heading.
            if (text === '.' && type === 'action' && /^(int|ext|est|int\/ext|i\/e)$/i.test(before) && from === to) {
              const start = $from.before()
              const tr = state.tr.setNodeMarkup(start, undefined, { type: 'scene' }).insertText('.', from, to)
              view.dispatch(tr)
              return true
            }
            return false
          },
        },
      }),
    ]
  },
})
