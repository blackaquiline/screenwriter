import type { Node as PMNode } from '@tiptap/pm/model'
import { Download } from 'lucide-react'
import { characterName } from '../lib/layout'
import { BREAKDOWN_CATEGORIES, type BreakdownCategory } from '../lib/types'
import { Modal } from './Popover'

export interface SceneBreakdown {
  number: number
  heading: string
  blockIndex: number
  items: Record<BreakdownCategory, string[]>
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim()

/** Collect tagged elements per scene. Character cues count as Cast automatically. */
export function buildBreakdown(doc: PMNode): SceneBreakdown[] {
  const scenes: SceneBreakdown[] = []
  const empty = () => ({ cast: [], props: [], wardrobe: [], vfx: [], locations: [] }) as Record<BreakdownCategory, string[]>
  let current: SceneBreakdown = { number: 0, heading: 'BEFORE THE FIRST SCENE', blockIndex: 0, items: empty() }
  const add = (cat: BreakdownCategory, text: string) => {
    const t = norm(text)
    if (!t) return
    const list = current.items[cat]
    if (!list.some((x) => x.toUpperCase() === t.toUpperCase())) list.push(t)
  }
  let i = 0
  doc.forEach((block) => {
    if (block.attrs.type === 'scene') {
      if (current.number > 0 || Object.values(current.items).some((l) => l.length)) scenes.push(current)
      current = { number: scenes.filter((s) => s.number > 0).length + 1, heading: block.textContent.toUpperCase() || 'UNTITLED SCENE', blockIndex: i, items: empty() }
    }
    if (block.attrs.type === 'character') add('cast', characterName(block.textContent))
    // Join adjacent text nodes that carry the same tag.
    const open = new Map<BreakdownCategory, string>()
    block.forEach((child) => {
      const cats = new Set(child.marks.filter((m) => m.type.name === 'breakdownTag').map((m) => m.attrs.category as BreakdownCategory))
      for (const [cat, text] of [...open]) {
        if (!cats.has(cat)) {
          add(cat, text)
          open.delete(cat)
        }
      }
      for (const cat of cats) open.set(cat, (open.get(cat) ?? '') + (child.text ?? ' '))
    })
    for (const [cat, text] of open) add(cat, text)
    i++
  })
  if (current.number > 0 || Object.values(current.items).some((l) => l.length)) scenes.push(current)
  return scenes
}

export function breakdownCsv(scenes: SceneBreakdown[]): string {
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`
  const rows = [['Scene', 'Heading', ...BREAKDOWN_CATEGORIES.map((c) => c.label)].map(q).join(',')]
  for (const s of scenes) rows.push([String(s.number || ''), s.heading, ...BREAKDOWN_CATEGORIES.map((c) => s.items[c.id].join('; '))].map(q).join(','))
  return rows.join('\n') + '\n'
}

export function BreakdownModal({
  scenes,
  onJumpToBlock,
  onDownload,
  onClose,
}: {
  scenes: SceneBreakdown[]
  onJumpToBlock: (i: number) => void
  onDownload: () => void
  onClose: () => void
}) {
  const totals = BREAKDOWN_CATEGORIES.map((c) => ({ ...c, n: new Set(scenes.flatMap((s) => s.items[c.id].map((x) => x.toUpperCase()))).size }))
  return (
    <Modal title="Scene breakdown" onClose={onClose} width={1000}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {totals.map((t) => (
          <span key={t.id} className="flex items-center gap-1.5 rounded-full border border-[var(--border)] px-2.5 py-0.5 text-[12px]">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: t.color }} />
            {t.label} <b className="tabular-nums">{t.n}</b>
          </span>
        ))}
        <div className="flex-1" />
        <button className="ui-btn border border-[var(--border)]" onClick={onDownload}>
          <Download size={14} /> Download CSV
        </button>
      </div>
      <p className="mb-3 text-[12px] text-[var(--muted)]">
        Select words in the script and choose <b>Tag</b> in the toolbar to add props, wardrobe, VFX, locations or extra cast. Speaking characters are listed as cast automatically.
      </p>
      <div className="thin-scroll max-h-[60vh] overflow-auto rounded-lg border border-[var(--border)]">
        <table className="w-full border-collapse text-[12.5px]">
          <thead className="sticky top-0 bg-[var(--panel-2)]">
            <tr>
              <th className="w-10 px-2 py-2 text-left font-semibold">#</th>
              <th className="px-2 py-2 text-left font-semibold">Scene</th>
              {BREAKDOWN_CATEGORIES.map((c) => (
                <th key={c.id} className="px-2 py-2 text-left font-semibold" style={{ color: c.color }}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {scenes.map((s) => (
              <tr key={`${s.number}-${s.blockIndex}`} className="border-t border-[var(--border)] align-top">
                <td className="px-2 py-2 text-[var(--faint)] tabular-nums">{s.number || ''}</td>
                <td className="max-w-[220px] px-2 py-2">
                  <button className="text-left font-medium hover:text-[var(--accent)]" onClick={() => onJumpToBlock(s.blockIndex)}>
                    {s.heading}
                  </button>
                </td>
                {BREAKDOWN_CATEGORIES.map((c) => (
                  <td key={c.id} className="px-2 py-2">
                    {s.items[c.id].map((x) => (
                      <div key={x}>{x}</div>
                    ))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  )
}
