import { Minus, Plus } from 'lucide-react'
import { Popover } from './Popover'
import { MOD } from './Modals'

export const ZOOM_PRESETS = [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2]
export const ZOOM_MIN = ZOOM_PRESETS[0]
export const ZOOM_MAX = ZOOM_PRESETS[ZOOM_PRESETS.length - 1]

/** The next preset above (dir 1) or below (dir -1) the current zoom. */
export function stepZoom(current: number, dir: 1 | -1): number {
  if (dir > 0) return ZOOM_PRESETS.find((z) => z > current + 0.001) ?? ZOOM_MAX
  return [...ZOOM_PRESETS].reverse().find((z) => z < current - 0.001) ?? ZOOM_MIN
}

const pct = (z: number) => `${Math.round(z * 100)}%`

/** Zoom out / level menu / zoom in, for the status bar. Only the script page scales. */
export function ZoomControl({ zoom, effective, onChange }: { zoom: number | 'fit'; effective: number; onChange: (z: number | 'fit') => void }) {
  return (
    <div className="flex items-center gap-0.5">
      <button
        type="button"
        className="ui-icon-btn !h-6 !w-6"
        title={`Zoom out (${MOD} + -)`}
        aria-label="Zoom out"
        disabled={effective <= ZOOM_MIN + 0.001}
        onClick={() => onChange(stepZoom(effective, -1))}
      >
        <Minus size={13} />
      </button>
      <Popover
        up
        align="right"
        className="w-44"
        title="Zoom level"
        trigger={() => (
          <span className="inline-block min-w-[3.25rem] rounded px-1 text-center hover:bg-[var(--panel-2)] hover:text-[var(--text)]">
            {zoom === 'fit' ? `Fit ${pct(effective)}` : pct(effective)}
          </span>
        )}
      >
        {(close) => (
          <>
            <button
              className={`ui-menu-item ${zoom === 'fit' ? 'selected' : ''}`}
              onClick={() => {
                onChange('fit')
                close()
              }}
            >
              Fit to width
            </button>
            {ZOOM_PRESETS.map((z) => (
              <button
                key={z}
                className={`ui-menu-item ${zoom === z ? 'selected' : ''}`}
                onClick={() => {
                  onChange(z)
                  close()
                }}
              >
                <span className="flex w-full justify-between">
                  {pct(z)}
                  {z === 1 && <span className="text-[var(--muted)]">{MOD} + 0</span>}
                </span>
              </button>
            ))}
          </>
        )}
      </Popover>
      <button
        type="button"
        className="ui-icon-btn !h-6 !w-6"
        title={`Zoom in (${MOD} + +)`}
        aria-label="Zoom in"
        disabled={effective >= ZOOM_MAX - 0.001}
        onClick={() => onChange(stepZoom(effective, 1))}
      >
        <Plus size={13} />
      </button>
    </div>
  )
}
