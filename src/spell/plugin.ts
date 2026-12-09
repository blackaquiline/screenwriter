/**
 * Red wavy underlines for spelling and blue for grammar, as you type. The word you're in
 * the middle of typing is left alone until you move on from it.
 *
 * Only the paragraphs an edit touches are checked again; the rest of the underlines are
 * moved along with the text, so typing stays quick in a 150-page script.
 */
import { Extension } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { bridge, REFRESH_META } from '../editor/bridge'
import { spell } from './engine'
import { blockIssues, scriptNames, type CheckOptions, type DocNames, type Issue } from './scan'

interface SpellState {
  decorations: DecorationSet
  names: DocNames
  /** Where the cursor is while typing: the word there isn't underlined yet. */
  typingAt: number | null
  /** The issue shown in the Spelling and grammar panel. */
  current: { from: number; to: number } | null
}

export const spellKey = new PluginKey<SpellState>('spellcheck')
const SPELL_META = 'sw-spell'

const options = (): CheckOptions => ({ spelling: spell.settings.spelling, grammar: spell.settings.grammar })

function issueDecos(issues: Issue[], typingAt: number | null): Decoration[] {
  const out: Decoration[] = []
  for (const i of issues) {
    if (typingAt !== null && i.from <= typingAt && typingAt <= i.to) continue
    out.push(Decoration.inline(i.from, i.to, { class: i.kind === 'spelling' ? 'spell-error' : 'grammar-error' }, { issue: i }))
  }
  return out
}

/** Decorations for the paragraphs from index a to b (inclusive). */
function rangeDecos(doc: PMNode, a: number, b: number, names: DocNames, typingAt: number | null): Decoration[] {
  const opts = options()
  if (!opts.spelling && !opts.grammar) return []
  const out: Decoration[] = []
  let pos = 0
  for (let i = 0; i < a; i++) pos += doc.child(i).nodeSize
  for (let i = Math.max(0, a); i <= Math.min(b, doc.childCount - 1); i++) {
    out.push(...issueDecos(blockIssues(doc, i, pos + 1, names, opts), typingAt))
    pos += doc.child(i).nodeSize
  }
  return out
}

function currentDeco(range: SpellState['current'], doc: PMNode): Decoration[] {
  return range && range.to <= doc.content.size ? [Decoration.inline(range.from, range.to, { class: 'spell-current' }, { current: true })] : []
}

function fullBuild(state: EditorState, typingAt: number | null, current: SpellState['current']): SpellState {
  const { doc } = state
  const names = scriptNames(doc, Object.keys(bridge.cast))
  const decos = [...rangeDecos(doc, 0, doc.childCount - 1, names, typingAt), ...currentDeco(current, doc)]
  return { decorations: DecorationSet.create(doc, decos), names, typingAt, current }
}

/** Index of the top-level paragraph containing pos. */
function indexAt(doc: PMNode, pos: number): number {
  return doc.resolve(Math.max(0, Math.min(pos, doc.content.size))).index(0)
}

/** Re-check only the paragraphs between document positions from and to (plus the next one, whose checks depend on it). */
function patch(set: DecorationSet, doc: PMNode, from: number, to: number, names: DocNames, typingAt: number | null): DecorationSet {
  const a = indexAt(doc, from)
  const b = Math.min(indexAt(doc, to) + 1, doc.childCount - 1)
  let start = 0
  for (let i = 0; i < a; i++) start += doc.child(i).nodeSize
  let end = start
  for (let i = a; i <= b; i++) end += doc.child(i).nodeSize
  const old = set.find(start, end, (spec) => !spec.current)
  return set.remove(old).add(doc, rangeDecos(doc, a, b, names, typingAt))
}

function apply(tr: Transaction, prev: SpellState, oldState: EditorState, state: EditorState): SpellState {
  const meta = tr.getMeta(SPELL_META) as { current?: SpellState['current']; full?: boolean } | undefined
  let current = prev.current && tr.docChanged ? { from: tr.mapping.map(prev.current.from), to: tr.mapping.map(prev.current.to) } : prev.current
  if (meta && 'current' in meta) current = meta.current ?? null
  // Typing (a change with a plain cursor) hides the word being typed; moving away shows it.
  const typingAt = tr.docChanged ? (state.selection.empty ? state.selection.head : null) : tr.selectionSet ? null : prev.typingAt

  if (meta?.full || tr.getMeta(REFRESH_META)) return fullBuild(state, typingAt, current)

  let decorations = prev.decorations
  let names = prev.names
  if (tr.docChanged) {
    names = scriptNames(state.doc, Object.keys(bridge.cast))
    // A new or renamed character changes what's a name everywhere.
    if (names.sig !== prev.names.sig) return fullBuild(state, typingAt, current)
    decorations = decorations.map(tr.mapping, state.doc)
    const start = oldState.doc.content.findDiffStart(state.doc.content)
    const end = oldState.doc.content.findDiffEnd(state.doc.content)
    if (start !== null && end) decorations = patch(decorations, state.doc, Math.min(start, end.b), Math.max(start, end.b), names, typingAt)
  }
  // The cursor left the word being typed: show its underline now.
  if (prev.typingAt !== null && typingAt !== prev.typingAt) {
    const at = tr.mapping.map(prev.typingAt)
    decorations = patch(decorations, state.doc, at, at, names, typingAt)
  }
  if (current !== prev.current) {
    decorations = decorations.remove(decorations.find(undefined, undefined, (spec) => !!spec.current)).add(state.doc, currentDeco(current, state.doc))
  }
  if (decorations === prev.decorations && names === prev.names && typingAt === prev.typingAt && current === prev.current) return prev
  return { decorations, names, typingAt, current }
}

/** The underlined issue at a document position, if any. */
export function issueAt(state: EditorState, pos: number): Issue | null {
  const set = spellKey.getState(state)?.decorations
  const deco = set?.find(pos, pos, (spec) => !!spec.issue)[0]
  if (!deco) return null
  // Positions in the spec are from when it was made; move them to where the underline is now.
  const issue = deco.spec.issue as Issue
  const d = deco.from - issue.from
  return { ...issue, from: deco.from, to: deco.to, fixes: issue.fixes?.map((f) => ({ ...f, from: f.from + d, to: f.to + d })) }
}

/** Highlight the issue the Spelling and grammar panel is on (null to clear). */
export function setCurrentIssue(view: EditorView, range: { from: number; to: number } | null) {
  if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(SPELL_META, { current: range }).setMeta('addToHistory', false))
}

/** Check the whole script again (after a settings change or new dictionary answers). */
export function refreshSpelling(view: EditorView) {
  if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(SPELL_META, { full: true }).setMeta('addToHistory', false))
}

export const SpellCheck = Extension.create({
  name: 'spellcheck',
  addProseMirrorPlugins() {
    return [
      new Plugin<SpellState>({
        key: spellKey,
        state: {
          init: (_config, state) => fullBuild(state, null, null),
          apply,
        },
        props: {
          decorations: (state) => spellKey.getState(state)?.decorations,
          // The browser's own red underlines would double up with these.
          attributes: (): Record<string, string> => ({ spellcheck: spell.settings.spelling ? 'false' : 'true' }),
        },
        view(view) {
          if (spell.settings.spelling || spell.settings.grammar) spell.start()
          let raf = 0
          const off = spell.subscribe(() => {
            cancelAnimationFrame(raf)
            raf = requestAnimationFrame(() => refreshSpelling(view))
          })
          return {
            destroy() {
              off()
              cancelAnimationFrame(raf)
            },
          }
        },
      }),
    ]
  },
})
