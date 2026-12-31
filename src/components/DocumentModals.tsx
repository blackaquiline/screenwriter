import { useState } from 'react'
import { DOC_FONTS } from '../lib/docFonts'
import { geometryOf, PAPERS } from '../lib/document'
import type { DocSettings, HAlign } from '../lib/types'
import { isMac, MOD } from './Modals'
import { Modal, Toggle } from './Popover'

const Label = ({ children }: { children: React.ReactNode }) => <span className="mb-1 block text-[11px] font-semibold text-[var(--muted)] uppercase">{children}</span>

const SPACINGS = [1, 1.15, 1.5, 2]

export function PageSetupModal({ settings, onSave, onClose }: { settings: DocSettings; onSave: (d: DocSettings) => void; onClose: () => void }) {
  const [d, setD] = useState(settings)
  // Kept as typed, so a half-typed "0." isn't changed under the writer's fingers.
  const [margins, setMargins] = useState(() => Object.fromEntries(Object.entries(settings.margins).map(([k, v]) => [k, String(v)])) as Record<keyof DocSettings['margins'], string>)
  const set = (patch: Partial<DocSettings>) => setD((x) => ({ ...x, ...patch }))
  const parsed = Object.fromEntries(Object.entries(margins).map(([k, v]) => [k, Number(v)])) as DocSettings['margins']
  const next = { ...d, margins: parsed }
  const g = geometryOf(next)
  const bad = Object.entries(margins).some(([, v]) => v.trim() === '' || !(Number(v) >= 0)) || g.contentW < 144 || g.contentH < 144
  const align = (value: HAlign, onChange: (a: HAlign) => void, label: string) => (
    <select className="ui-input !w-24 !py-1" value={value} aria-label={label} onChange={(e) => onChange(e.target.value as HAlign)}>
      <option value="left">Left</option>
      <option value="center">Center</option>
      <option value="right">Right</option>
    </select>
  )
  return (
    <Modal title="Page setup" onClose={onClose} width={520}>
      <form
        className="space-y-4 text-[13px]"
        onSubmit={(e) => {
          e.preventDefault()
          if (bad) return
          onSave(next)
          onClose()
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <label>
            <Label>Paper size</Label>
            <select className="ui-input" value={d.paper} onChange={(e) => set({ paper: e.target.value as DocSettings['paper'] })}>
              {PAPERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <Label>Orientation</Label>
            <select className="ui-input" value={d.landscape ? 'l' : 'p'} onChange={(e) => set({ landscape: e.target.value === 'l' })}>
              <option value="p">Portrait</option>
              <option value="l">Landscape</option>
            </select>
          </label>
        </div>
        <div>
          <Label>Margins (inches)</Label>
          <div className="grid grid-cols-4 gap-2">
            {(['top', 'bottom', 'left', 'right'] as const).map((k) => (
              <label key={k} className="text-[12px] text-[var(--muted)] capitalize">
                {k}
                <input className="ui-input" inputMode="decimal" value={margins[k]} onChange={(e) => setMargins({ ...margins, [k]: e.target.value })} />
              </label>
            ))}
          </div>
          {bad && <p className="mt-1 text-[12px] text-[#e5484d]">These margins don't leave enough room for text.</p>}
        </div>
        <div className="grid grid-cols-3 gap-3">
          <label>
            <Label>Default font</Label>
            <select className="ui-input" value={d.font} onChange={(e) => set({ font: e.target.value })}>
              {DOC_FONTS.map((f) => (
                <option key={f.name}>{f.name}</option>
              ))}
            </select>
          </label>
          <label>
            <Label>Text size</Label>
            <select className="ui-input" value={d.fontSize} onChange={(e) => set({ fontSize: Number(e.target.value) })}>
              {[8, 9, 10, 10.5, 11, 12, 13, 14, 16, 18].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <label>
            <Label>Line spacing</Label>
            <select className="ui-input" value={d.lineHeight} onChange={(e) => set({ lineHeight: Number(e.target.value) })}>
              {SPACINGS.map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? 'Single' : n === 2 ? 'Double' : n}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div>
          <Label>Header</Label>
          <div className="flex gap-2">
            <input className="ui-input" value={d.header} aria-label="Header text" placeholder="Shown at the top of every page" onChange={(e) => set({ header: e.target.value })} />
            {align(d.headerAlign, (headerAlign) => set({ headerAlign }), 'Header alignment')}
          </div>
        </div>
        <div>
          <Label>Footer</Label>
          <div className="flex gap-2">
            <input className="ui-input" value={d.footer} aria-label="Footer text" placeholder="Shown at the bottom of every page" onChange={(e) => set({ footer: e.target.value })} />
            {align(d.footerAlign, (footerAlign) => set({ footerAlign }), 'Footer alignment')}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label>
            <Label>Page numbers</Label>
            <select className="ui-input" value={d.pageNumbers} onChange={(e) => set({ pageNumbers: e.target.value as DocSettings['pageNumbers'] })}>
              <option value="none">None</option>
              <option value="top-right">Top right</option>
              <option value="bottom-center">Bottom center</option>
              <option value="bottom-right">Bottom right</option>
            </select>
          </label>
          <label>
            <Label>Number style</Label>
            <select className="ui-input" disabled={d.pageNumbers === 'none'} value={d.numberOfTotal ? 'total' : 'n'} onChange={(e) => set({ numberOfTotal: e.target.value === 'total' })}>
              <option value="n">3</option>
              <option value="total">Page 3 of 12</option>
            </select>
          </label>
        </div>
        <Toggle on={d.skipFirst} onChange={(skipFirst) => set({ skipFirst })} label="Leave them off the first page" hint="No header, footer or page number on page 1" />
        <div className="flex justify-end gap-2">
          <button type="button" className="ui-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="ui-btn !bg-[var(--accent)] !text-white disabled:opacity-50" disabled={bad}>
            Apply
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function DocumentHelp({ onClose }: { onClose: () => void }) {
  const alt = isMac ? 'Option' : 'Alt'
  const rows: [string, string][] = [
    [`${MOD} + B / I / U`, 'Bold, italic, underline'],
    [`${MOD} + Shift + U`, 'Word at the cursor, or the selection, to UPPERCASE'],
    [`${MOD} + Shift + S`, 'Strikethrough'],
    [`${MOD} + K`, 'Add or edit a link'],
    [`${MOD} + \\`, 'Clear formatting'],
    [`${MOD} + ${alt} + 0`, 'Normal text'],
    [`${MOD} + ${alt} + 1 to 4`, 'Heading 1 to 4'],
    [`${MOD} + Shift + L / E / R / J`, 'Align left, center, right, justify'],
    [`${MOD} + Shift + 7 / 8 / 9`, 'Numbered list, bulleted list, checklist'],
    [`${MOD} + ] or [`, 'More or less indent (Tab and Shift + Tab in lists)'],
    [`${MOD} + Enter`, 'Page break'],
    ['Shift + Enter', 'New line in the same paragraph'],
    ['"1. ", "- ", "[ ] ", "# "', 'At the start of a line: numbers, bullets, a checklist, a heading'],
    ['Tab in a table', 'Next cell. In the last cell, adds a row'],
    [`${MOD} + F`, 'Find'],
    [isMac ? '⌘ + Shift + H' : 'Ctrl + H', 'Find and replace'],
    ['F7', 'Spelling and grammar'],
    [`${MOD} + ${alt} + M`, 'Comment on the selected text'],
    [`${MOD} + Z / Shift + Z`, 'Undo / redo'],
    [`${MOD} + Shift + F`, 'Focus mode (Esc leaves it)'],
    [`${MOD} + + / - / 0`, 'Zoom the page'],
    ['Right-click a word', 'Synonyms, spelling and grammar fixes, style, alts, read aloud, comment, markers'],
    ['Thesaurus tab', 'Click a word in the document for every synonym. Click a synonym to use it'],
    ['Shift + right-click', "The browser's own menu"],
  ]
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose} width={560}>
      <div className="divide-y divide-[var(--border)]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex gap-4 py-2 text-[13px]">
            <span className="w-48 flex-none font-medium">{k}</span>
            <span className="text-[var(--muted)]">{v}</span>
          </div>
        ))}
      </div>
    </Modal>
  )
}
