import type { Editor } from '@tiptap/react'
import { pickSuggestion, suggestionKey } from '../editor/suggestions'

/** Autocomplete list for scene headings and character names, shown under the caret. */
export function SuggestionMenu({ editor }: { editor: Editor }) {
  if (editor.isDestroyed || !editor.isFocused) return null
  const s = suggestionKey.getState(editor.state)
  if (!s?.active || !s.items.length) return null
  let coords: { left: number; bottom: number }
  try {
    coords = editor.view.coordsAtPos(editor.state.selection.from)
  } catch {
    return null
  }
  return (
    <div className="ui-menu fixed z-50 min-w-52" style={{ left: coords.left, top: coords.bottom + 6 }} onMouseDown={(e) => e.preventDefault()}>
      {s.items.map((item, i) => (
        <button key={item} className={`ui-menu-item font-mono !text-[12.5px] ${i === s.index ? 'selected' : ''}`} onClick={() => pickSuggestion(editor.view, i)}>
          {item.trim() || item}
          {i === s.index && <span className="kbd">↵</span>}
        </button>
      ))}
    </div>
  )
}
