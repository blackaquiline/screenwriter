import { Coffee, Home, LogIn, LogOut, Moon, Sun, UserCog, Users } from 'lucide-react'
import { FREE_MODE, IS_ADMIN, ME, type Theme } from '../lib/storage'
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

/** Accounts, home page and sign out, at the end of the Tools menu. */
export function AccountLinks() {
  if (window.self !== window.top) return null
  const link = (href: string, icon: React.ReactNode, label: string) => (
    <a className="ui-menu-item" href={href}>
      <span className="flex items-center gap-2">
        {icon} {label}
      </span>
    </a>
  )
  return (
    <>
      <div className="my-1 h-px bg-[var(--border)]" />
      {IS_ADMIN && link('/admin', <Users size={14} />, 'Manage accounts')}
      {!FREE_MODE && ME && link('/account', <UserCog size={14} />, 'Account settings')}
      {link('/home', <Home size={14} />, 'Home page')}
      {link(FREE_MODE ? '/login' : '/logout', FREE_MODE ? <LogIn size={14} /> : <LogOut size={14} />, FREE_MODE ? 'Sign in' : ME ? `Sign out (${ME.name})` : 'Sign out')}
    </>
  )
}
