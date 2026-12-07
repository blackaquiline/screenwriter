import type { Pagination } from '../lib/layout'
import { blockText, characterName } from '../lib/layout'
import { PAGE, type Block } from '../lib/types'
import { Modal } from './Popover'
import { eighths } from './SceneNavigator'

interface Props {
  blocks: Block[]
  pagination: Pagination
  castColors: Record<string, { color?: string }>
  onJumpToBlock: (i: number) => void
  onClose: () => void
}

const fmtRuntime = (pages: number) => {
  const m = Math.round(pages)
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`
}

/** Script statistics: length, runtime, scene lengths and who talks the most. */
export function InsightsModal({ blocks, pagination, castColors, onJumpToBlock, onClose }: Props) {
  const totalLines = (pagination.pages.length - 1) * PAGE.linesPerPage + pagination.linesOnLastPage
  const exactPages = totalLines / PAGE.linesPerPage

  // Lines per block, then per scene.
  const linesPerBlock = new Map<number, number>()
  for (const page of pagination.pages) for (const l of page) linesPerBlock.set(l.blockIndex, (linesPerBlock.get(l.blockIndex) ?? 0) + 1)
  const scenes: { index: number; heading: string; pages: number; num: number }[] = []
  blocks.forEach((b, i) => {
    if (b.type === 'scene') scenes.push({ index: i, heading: blockText(b).toUpperCase() || 'UNTITLED SCENE', pages: 0, num: scenes.length + 1 })
    if (scenes.length) scenes[scenes.length - 1].pages += (linesPerBlock.get(i) ?? 0) / PAGE.linesPerPage
  })
  const longest = Math.max(0.125, ...scenes.map((s) => s.pages))

  // Dialogue per character (words).
  const talk = new Map<string, { words: number; lines: number }>()
  let speaker = ''
  for (const b of blocks) {
    if (b.type === 'character') speaker = characterName(blockText(b))
    else if (b.type === 'dialogue' && speaker) {
      const e = talk.get(speaker) ?? { words: 0, lines: 0 }
      e.words += blockText(b).match(/\S+/g)?.length ?? 0
      e.lines += 1
      talk.set(speaker, e)
    } else if (b.type !== 'parenthetical') speaker = ''
  }
  const people = [...talk.entries()].sort((a, b) => b[1].words - a[1].words)
  const totalDialogue = people.reduce((n, [, v]) => n + v.words, 0) || 1
  const words = blocks.reduce((n, b) => n + (blockText(b).match(/\S+/g)?.length ?? 0), 0)
  const dialogueShare = Math.round((people.reduce((n, [, v]) => n + v.words, 0) / Math.max(1, words)) * 100)

  const intCount = scenes.filter((s) => /^INT/.test(s.heading) && !/^INT\.?\/EXT/.test(s.heading)).length
  const extCount = scenes.filter((s) => /^EXT/.test(s.heading)).length
  const nightCount = scenes.filter((s) => /-\s*NIGHT/.test(s.heading)).length

  const stats: [string, string][] = [
    ['Pages', exactPages < 1 ? exactPages.toFixed(1) : `${pagination.pages.length}`],
    ['Est. runtime', fmtRuntime(exactPages)],
    ['Scenes', String(scenes.length)],
    ['Speaking roles', String(people.length)],
    ['Words', words.toLocaleString()],
    ['Dialogue', `${dialogueShare}%`],
  ]

  return (
    <Modal title="Script insights" onClose={onClose} width={920}>
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
        {stats.map(([k, v]) => (
          <div key={k} className="rounded-lg border border-[var(--border)] px-3 py-2.5">
            <div className="text-[11px] text-[var(--muted)]">{k}</div>
            <div className="text-[20px] font-semibold tabular-nums">{v}</div>
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11.5px] text-[var(--muted)]">
        Runtime uses the one page per minute rule. {scenes.length > 0 && `${intCount} interior, ${extCount} exterior, ${nightCount} night scenes.`}
      </p>

      <div className="mt-5 grid gap-6 md:grid-cols-2">
        <section>
          <h3 className="mb-2 text-[13px] font-semibold">Who speaks the most</h3>
          {people.length === 0 && <p className="text-[12.5px] text-[var(--muted)]">No dialogue yet.</p>}
          <div className="space-y-1.5">
            {people.slice(0, 15).map(([name, v]) => {
              const pct = (v.words / totalDialogue) * 100
              return (
                <div key={name} className="text-[12.5px]">
                  <div className="flex justify-between">
                    <span className="font-medium">{name}</span>
                    <span className="text-[var(--muted)] tabular-nums">
                      {v.words.toLocaleString()} words · {v.lines} lines · {pct.toFixed(0)}%
                    </span>
                  </div>
                  <div className="mt-0.5 h-2 rounded-full bg-[var(--hover)]">
                    <div className="h-2 rounded-full" style={{ width: `${Math.max(1.5, pct)}%`, background: castColors[name]?.color ?? 'var(--accent)' }} />
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        <section className="min-w-0">
          <h3 className="mb-2 text-[13px] font-semibold">Scene lengths</h3>
          {scenes.length === 0 && <p className="text-[12.5px] text-[var(--muted)]">No scenes yet.</p>}
          <div className="thin-scroll max-h-[360px] space-y-1 overflow-y-auto pr-1">
            {scenes.map((s) => (
              <button key={s.index} className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-left text-[12px] hover:bg-[var(--hover)]" onClick={() => onJumpToBlock(s.index)}>
                <span className="w-6 flex-none text-right text-[var(--faint)] tabular-nums">{s.num}</span>
                <span className="w-40 flex-none truncate" title={s.heading}>
                  {s.heading}
                </span>
                <span className="h-2 min-w-0 flex-1 rounded-full bg-[var(--hover)]">
                  <span className="block h-2 rounded-full bg-[var(--accent)]" style={{ width: `${(s.pages / longest) * 100}%` }} />
                </span>
                <span className="w-12 flex-none text-right text-[var(--muted)] tabular-nums">{eighths(s.pages)}</span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </Modal>
  )
}
