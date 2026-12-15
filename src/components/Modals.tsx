import { useState } from 'react'
import { ELEMENT_LABELS, ELEMENT_ORDER, type ScriptSettings } from '../lib/types'
import { DUAL_LABEL, DUAL_SHORTCUT } from '../editor/dual'
import { Modal, Toggle } from './Popover'

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
export const MOD = isMac ? '⌘' : 'Ctrl'

export function ExportModal({
  settings,
  onSettings,
  onPdf,
  onFountain,
  onFdx,
  onClose,
}: {
  settings: ScriptSettings
  onSettings: (s: Partial<ScriptSettings>) => void
  onPdf: (includeTitle: boolean) => void
  onFountain: () => void
  onFdx: () => void
  onClose: () => void
}) {
  const [includeTitle, setIncludeTitle] = useState(true)
  return (
    <Modal title="Export" onClose={onClose} width={420}>
      <div className="space-y-1">
        <Toggle on={includeTitle} onChange={setIncludeTitle} label="Include title page" />
        <Toggle on={settings.sceneNumbers} onChange={(v) => onSettings({ sceneNumbers: v })} label="Scene numbers" />
        <Toggle on={!!settings.boldSceneHeadings} onChange={(v) => onSettings({ boldSceneHeadings: v })} label="Bold scene headings" hint="PDF and on screen" />
        <Toggle
          on={settings.exportClean}
          onChange={(v) => onSettings({ exportClean: v })}
          label="Print/Export Clean"
          hint="On: plain black text. Off: keep your text colors, highlights and character colors."
        />
      </div>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <button className="ui-btn !h-10 justify-center !bg-[var(--accent)] !text-white" onClick={() => onPdf(includeTitle)}>
          Download PDF
        </button>
        <button className="ui-btn !h-10 justify-center border border-[var(--border)]" onClick={onFountain}>
          Download .fountain
        </button>
        <button className="ui-btn col-span-2 !h-10 justify-center border border-[var(--border)]" onClick={onFdx}>
          Download Final Draft (.fdx), opens in Final Draft and Arc Studio
        </button>
      </div>
      <p className="mt-3 text-[11.5px] leading-relaxed text-[var(--muted)]">
        Fountain and Final Draft files don't carry colors. Bold, italic and underline are kept. Their title page keeps the cover's title, credit, author, source, date and contact as plain text; pictures, extra text boxes and cover styling appear only in the PDF.
      </p>
    </Modal>
  )
}

export function HelpModal({ onClose }: { onClose: () => void }) {
  const rows: [string, string][] = [
    ['Enter', 'New line with the next logical element (Character → Dialogue, Scene → Action)'],
    ['Enter on an empty line', 'Switch element (Action → Scene Heading, Dialogue → Action)'],
    ['Tab', 'Action → Character → Transition, Dialogue ⇄ Parenthetical'],
    ['Shift + Tab', 'Step back (Dialogue → Character, Action → Scene Heading)'],
    ['Shift + Enter', 'Line break inside the same element'],
    ['( on an empty dialogue line', 'Start a parenthetical'],
    ['Type "int." or "ext."', 'Turns an action line into a scene heading'],
    ['↑ ↓ then Enter or Tab', 'Pick a suggestion (scene headings, character names)'],
    ['Paste from another app', 'Screenplay text from Arc Studio, Final Draft, Celtx, PDFs or Fountain keeps its elements'],
    [`${MOD} + B / I`, 'Bold, italic'],
    [`Shift + ${MOD} + U`, 'Underline'],
    [`${MOD} + U`, 'Word at the cursor, or the selection, to UPPERCASE'],
    [`${MOD} + Z / Shift + Z`, 'Undo / redo'],
    [`${MOD} + F`, 'Find, with filters for element type (dialogue, action, character cues…), speaker and range'],
    [isMac ? '⌘ + Shift + H' : 'Ctrl + H', 'Find and replace. Replace all is one step, so one undo brings everything back'],
    ['Enter / Shift + Enter', 'In the find box: next / previous match (also F3 or ' + MOD + ' + G)'],
    [`${MOD} + Shift + F`, 'Toggle focus mode (Esc leaves it)'],
    [`${MOD} + + / -`, 'Zoom the page in / out (50% to 200%). The zoom menu in the status bar also has Fit to width'],
    [`${MOD} + 0`, 'Reset the page zoom to 100%'],
    [`${MOD} + ${isMac ? 'Option' : 'Alt'} + M`, 'Comment on the selected text'],
    ['Right-click a word', 'Synonyms, element, alts, formatting, read aloud, beat, comment, left-off mark, markers, scene numbers'],
    ['Thesaurus tab', 'Click a word in the script for every WordHippo synonym. Click a synonym to use it'],
    ['Shift + right-click', "The browser's own menu, with spelling suggestions"],
  ]
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose} width={560}>
      <div className="mb-4 grid grid-cols-2 gap-x-6 gap-y-1.5">
        {ELEMENT_ORDER.map((t, i) => (
          <div key={t} className="flex items-center justify-between text-[13px]">
            <span>{ELEMENT_LABELS[t]}</span>
            <span className="kbd">
              {MOD}+{i + 1} or Alt+{i + 1}
            </span>
          </div>
        ))}
        <div className="flex items-center justify-between text-[13px]">
          <span>{DUAL_LABEL}</span>
          <span className="kbd">
            {MOD}+{DUAL_SHORTCUT} or Alt+{DUAL_SHORTCUT}
          </span>
        </div>
      </div>
      <div className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex gap-4 py-2 text-[13px]">
            <span className="w-48 flex-none font-medium">{k}</span>
            <span className="text-[var(--muted)]">{v}</span>
          </div>
        ))}
      </div>
      <p className="mt-3 text-[11.5px] text-[var(--muted)]">Some browsers reserve {MOD}+1 to 9 for switching tabs. Alt+1 to 7 always works.</p>
    </Modal>
  )
}
