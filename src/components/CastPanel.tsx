import { Palette } from 'lucide-react'
import type { CastEntry } from '../lib/docModel'
import { HIGHLIGHT_COLORS, TEXT_COLORS, type CastColor, type ScriptSettings } from '../lib/types'
import { Popover, Toggle } from './Popover'

export function CastPanel({
  cast,
  colors,
  settings,
  onColor,
  onSettings,
  onJump,
}: {
  cast: CastEntry[]
  colors: Record<string, CastColor>
  settings: ScriptSettings
  onColor: (name: string, c: CastColor) => void
  onSettings: (s: Partial<ScriptSettings>) => void
  onJump: (name: string) => void
}) {
  return (
    <div className="flex h-full flex-col">
      <div className="px-4 pt-4 pb-2">
        <h3 className="text-[11px] font-semibold tracking-wider text-[var(--muted)] uppercase">Cast</h3>
      </div>
      <div className="border-b border-[var(--border)] px-4 pb-3">
        <Toggle on={settings.autoColor} onChange={(v) => onSettings({ autoColor: v })} label="Auto-Color Character Names" />
        <div className={settings.autoColor ? '' : 'pointer-events-none opacity-40'}>
          <Toggle
            on={settings.autoColorInText}
            onChange={(v) => onSettings({ autoColorInText: v })}
            label="Also inside action & dialogue"
            hint="Colors names like Maya or MAYA wherever they appear."
          />
        </div>
        <Toggle on={settings.exportClean} onChange={(v) => onSettings({ exportClean: v })} label="Print/Export Clean" hint="Strip all colors and highlights from PDF exports." />
      </div>
      <div className="thin-scroll flex-1 overflow-y-auto px-2 py-2">
        {cast.length === 0 && (
          <p className="px-2 py-3 text-[12.5px] leading-relaxed text-[var(--muted)]">
            Characters appear here as soon as you write a character cue. Press <span className="kbd">Tab</span> on an empty action line to start one.
          </p>
        )}
        {cast.map((c) => {
          const col = colors[c.name] ?? {}
          return (
            <div key={c.name} className="group flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-[var(--hover)]">
              <span className="swatch !h-3.5 !w-3.5 !cursor-default" style={{ background: col.color ?? 'transparent', borderColor: col.color ? 'transparent' : 'var(--border)' }} />
              <button className="min-w-0 flex-1 truncate text-left text-[13px]" onClick={() => onJump(c.name)} title="Jump to first appearance">
                <span
                  className="rounded px-0.5 font-medium"
                  style={{ color: col.color, background: col.bg, ...(col.bg ? { color: col.color ?? '#1a1a1a' } : {}) }}
                >
                  {c.name}
                </span>
                <span className="ml-1.5 text-[11px] text-[var(--faint)]">{c.cues}</span>
              </button>
              <Popover
                align="right"
                className="w-[232px] p-3"
                title={`Colors for ${c.name}`}
                trigger={() => (
                  <span className="ui-icon-btn !h-7 !w-7 opacity-60 group-hover:opacity-100">
                    <Palette size={15} />
                  </span>
                )}
              >
                {() => (
                  <div className="space-y-3">
                    <div>
                      <div className="mb-1.5 text-[11px] font-semibold text-[var(--muted)] uppercase">Text color</div>
                      <div className="flex flex-wrap gap-2">
                        {TEXT_COLORS.map((t) => (
                          <button
                            key={t.value}
                            className={`swatch ${col.color === t.value ? 'selected' : ''}`}
                            style={{ background: t.value }}
                            title={t.name}
                            onClick={() => onColor(c.name, { ...col, color: t.value })}
                          />
                        ))}
                        <button className="swatch flex items-center justify-center text-[10px] text-[var(--muted)]" title="No text color" onClick={() => onColor(c.name, { ...col, color: undefined })}>
                          ⨯
                        </button>
                      </div>
                    </div>
                    <div>
                      <div className="mb-1.5 text-[11px] font-semibold text-[var(--muted)] uppercase">Highlight</div>
                      <div className="flex flex-wrap gap-2">
                        {HIGHLIGHT_COLORS.map((t) => (
                          <button
                            key={t.value}
                            className={`swatch !rounded-[5px] ${col.bg === t.value ? 'selected' : ''}`}
                            style={{ background: t.value }}
                            title={t.name}
                            onClick={() => onColor(c.name, { ...col, bg: t.value })}
                          />
                        ))}
                        <button className="swatch !rounded-[5px] flex items-center justify-center text-[10px] text-[var(--muted)]" title="No highlight" onClick={() => onColor(c.name, { ...col, bg: undefined })}>
                          ⨯
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </Popover>
            </div>
          )
        })}
      </div>
    </div>
  )
}
