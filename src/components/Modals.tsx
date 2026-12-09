import { useState } from 'react'
import { ELEMENT_LABELS, ELEMENT_ORDER, type ScriptSettings, type TitlePage } from '../lib/types'
import { Modal, Toggle } from './Popover'

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
export const MOD = isMac ? '⌘' : 'Ctrl'

export function TitlePageModal({ value, onSave, onClose }: { value: TitlePage; onSave: (t: TitlePage) => void; onClose: () => void }) {
  const [t, setT] = useState(value)
  const field = (k: keyof TitlePage, label: string, multi = false) => (
    <label className="block">
      <span className="mb-1 block text-[12px] font-medium text-[var(--muted)]">{label}</span>
      {multi ? (
        <textarea className="ui-input min-h-[64px] resize-y" value={t[k]} onChange={(e) => setT({ ...t, [k]: e.target.value })} />
      ) : (
        <input className="ui-input" value={t[k]} onChange={(e) => setT({ ...t, [k]: e.target.value })} />
      )}
    </label>
  )
  return (
    <Modal title="Title page" onClose={onClose}>
      <div className="space-y-3">
        {field('title', 'Title')}
        <div className="grid grid-cols-2 gap-3">
          {field('credit', 'Credit')}
          {field('author', 'Author(s)')}
        </div>
        {field('source', 'Based on / source', true)}
        <div className="grid grid-cols-2 gap-3">
          {field('draftDate', 'Draft date')}
          {field('contact', 'Contact', true)}
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button className="ui-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="ui-btn !bg-[var(--accent)] !text-white"
            onClick={() => {
              onSave(t)
              onClose()
            }}
          >
            Save
          </button>
        </div>
      </div>
    </Modal>
  )
}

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
        Fountain and Final Draft files don't carry colors. Bold, italic and underline are kept.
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
    [`${MOD} + B / I / U`, 'Bold, italic, underline'],
    [`${MOD} + Z / Shift + Z`, 'Undo / redo'],
    [`${MOD} + F`, 'Find, with filters for element type (dialogue, action, character cues…), speaker and range'],
    [isMac ? '⌘ + Shift + H' : 'Ctrl + H', 'Find and replace. Replace all is one step, so one undo brings everything back'],
    ['Enter / Shift + Enter', 'In the find box: next / previous match (also F3 or ' + MOD + ' + G)'],
    [`${MOD} + Shift + F`, 'Toggle focus mode (Esc leaves it)'],
    [`${MOD} + ${isMac ? 'Option' : 'Alt'} + M`, 'Comment on the selected text'],
    ['Right-click a word', 'Synonyms, element, alts, formatting, read aloud, beat, comment, scene numbers'],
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
