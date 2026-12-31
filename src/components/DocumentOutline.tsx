import type { ComponentProps } from 'react'
import { MarkersList } from './MarkersList'

export interface OutlineItem {
  pos: number
  text: string
  /** 0 for the title, then the heading level. */
  level: number
  page: number
}

export type OutlineTab = 'outline' | 'markers'

/** Left panel for documents: headings to jump between, and markers. */
export function DocumentOutline({
  items,
  current,
  tab,
  onTab,
  onJump,
  markers,
}: {
  items: OutlineItem[]
  /** Index of the heading the cursor is under, or -1. */
  current: number
  tab: OutlineTab
  onTab: (t: OutlineTab) => void
  onJump: (pos: number) => void
  markers: ComponentProps<typeof MarkersList>
}) {
  const count = markers.bookmarks.length
  return (
    <div className="flex h-full flex-col">
      <div className="flex gap-1 px-3 pt-3 pb-2">
        {(['outline', 'markers'] as const).map((t) => (
          <button key={t} className={`ui-btn !h-7 flex-1 justify-center !text-[12.5px] ${tab === t ? 'active' : 'text-[var(--muted)]'}`} onClick={() => onTab(t)}>
            {t === 'outline' ? 'Outline' : `Markers${count ? ` ${count}` : ''}`}
          </button>
        ))}
      </div>
      {tab === 'markers' ? (
        <MarkersList {...markers} noun="document" />
      ) : (
        <nav className="thin-scroll flex-1 overflow-y-auto border-t border-[var(--border)] px-2 py-2" aria-label="Outline">
          {items.map((it, i) => (
            <button
              key={i}
              className={`flex w-full items-baseline gap-2 rounded-md py-1 pr-2 text-left text-[12.5px] hover:bg-[var(--hover)] ${i === current ? 'font-semibold text-[var(--accent)]' : it.level > 2 ? 'text-[var(--muted)]' : ''}`}
              style={{ paddingLeft: 8 + Math.max(0, it.level - 1) * 14 }}
              onClick={() => onJump(it.pos)}
            >
              <span className="min-w-0 flex-1 truncate">{it.text}</span>
              <span className="flex-none text-[11px] font-normal text-[var(--faint)] tabular-nums">{it.page}</span>
            </button>
          ))}
          {!items.length && <p className="px-2 py-3 text-[12.5px] leading-relaxed text-[var(--muted)]">Headings you add show up here, so you can jump around the document.</p>}
        </nav>
      )}
    </div>
  )
}
