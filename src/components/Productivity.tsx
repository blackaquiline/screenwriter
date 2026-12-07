import { Target, Timer } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Popover } from './Popover'

const fmt = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Writing sprint: a countdown that reports words and pages written when it ends. */
export function SprintTimer({ words, lines, onDone }: { words: number; lines: number; onDone: (msg: string) => void }) {
  const [sprint, setSprint] = useState<{ end: number; minutes: number; words: number; lines: number } | null>(null)
  const [now, setNow] = useState(Date.now())
  const latest = useRef({ words, lines })
  latest.current = { words, lines }

  useEffect(() => {
    if (!sprint) return
    const t = setInterval(() => {
      const n = Date.now()
      setNow(n)
      if (n >= sprint.end) {
        const dw = latest.current.words - sprint.words
        const dp = (latest.current.lines - sprint.lines) / 54
        onDone(`Sprint done! ${sprint.minutes} minutes, ${Math.max(0, dw)} words, ${Math.max(0, dp).toFixed(1)} pages.`)
        setSprint(null)
      }
    }, 250)
    return () => clearInterval(t)
  }, [sprint, onDone])

  if (sprint) {
    const dw = Math.max(0, words - sprint.words)
    return (
      <button className="ui-btn active tabular-nums" title="Stop sprint" onClick={() => setSprint(null)}>
        <Timer size={15} />
        {fmt(sprint.end - now)}
        <span className="text-[11px] opacity-70">+{dw}w</span>
      </button>
    )
  }
  return (
    <Popover
      align="right"
      className="w-44"
      title="Writing sprint"
      trigger={() => (
        <span className="ui-btn">
          <Timer size={15} />
          Sprint
        </span>
      )}
    >
      {(close) => (
        <div>
          <div className="px-2.5 pt-1.5 pb-1 text-[11px] font-semibold text-[var(--muted)] uppercase">Start a sprint</div>
          {[5, 10, 15, 25, 45].map((m) => (
            <button
              key={m}
              className="ui-menu-item"
              onClick={() => {
                setNow(Date.now())
                setSprint({ end: Date.now() + m * 60_000, minutes: m, words, lines })
                close()
              }}
            >
              {m} minutes
            </button>
          ))}
        </div>
      )}
    </Popover>
  )
}

/** Daily page-count goal with a small progress ring. */
export function DailyGoal({ written, goal, onGoal }: { written: number; goal: number; onGoal: (g: number) => void }) {
  const pct = Math.min(1, goal > 0 ? written / goal : 0)
  const r = 7
  const c = 2 * Math.PI * r
  return (
    <Popover
      align="right"
      className="w-56 p-3"
      title="Daily page goal"
      trigger={() => (
        <span className="ui-btn tabular-nums">
          <svg width="18" height="18" viewBox="0 0 18 18" className="-rotate-90">
            <circle cx="9" cy="9" r={r} fill="none" stroke="var(--border)" strokeWidth="2.5" />
            <circle cx="9" cy="9" r={r} fill="none" stroke={pct >= 1 ? '#2f9e64' : 'var(--accent)'} strokeWidth="2.5" strokeDasharray={c} strokeDashoffset={c * (1 - pct)} strokeLinecap="round" />
          </svg>
          {written.toFixed(1)}/{goal}
        </span>
      )}
    >
      {() => (
        <div className="space-y-2 text-[13px]">
          <div className="flex items-center gap-2 font-medium">
            <Target size={15} /> Daily goal
          </div>
          <p className="text-[12px] text-[var(--muted)]">
            {written.toFixed(1)} of {goal} pages written today{pct >= 1 ? '. Goal reached!' : '.'}
          </p>
          <label className="flex items-center justify-between gap-2">
            <span>Pages per day</span>
            <input type="number" min={0.5} step={0.5} className="ui-input !w-20" value={goal} onChange={(e) => onGoal(Math.max(0.5, Number(e.target.value) || 1))} />
          </label>
        </div>
      )}
    </Popover>
  )
}
