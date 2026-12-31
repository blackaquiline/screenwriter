import { Coffee, Home, Moon, Sun } from 'lucide-react'
import type { Theme } from '../lib/storage'
import { Popover } from './Popover'

/** Menus the script and document editors share. */

export function ThemeMenu({ theme, onChange }: { theme: Theme; onChange: (t: Theme) => void }) {
  const icon = theme === 'dark' ? <Moon size={16} /> : theme === 'sepia' ? <Coffee size={16} /> : <Sun size={16} />
  return (
    <Popover align="right" className="w-40" title="Theme" trigger={() => <span className="ui-icon-btn">{icon}</span>}>
      {(close) =>
        (['light', 'dark', 'sepia'] as Theme[]).map((t) => (
          <button
            key={t}
            className={`ui-menu-item capitalize ${theme === t ? 'selected' : ''}`}
            onClick={() => {
              onChange(t)
              close()
            }}
          >
            {t === 'sepia' ? 'Sepia paper' : `${t} mode`}
          </button>
        ))
      }
    </Popover>
  )
}

/** The site's home page, at the end of the Tools menu. Account settings and signing out are in the Account window. */
export function HomeLink() {
  if (window.self !== window.top) return null
  return (
    <>
      <div className="my-1 h-px bg-[var(--border)]" />
      <a className="ui-menu-item" href="/home">
        <span className="flex items-center gap-2">
          <Home size={14} /> Home page
        </span>
      </a>
    </>
  )
}
