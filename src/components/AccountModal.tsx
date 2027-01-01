import { ChevronDown, CircleUserRound, CloudUpload, Files, LoaderCircle, LogIn, LogOut, MonitorX, UserCog, Users, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { FREE_MODE, IS_ADMIN, ME, readMe } from '../lib/storage'
import { Popover } from './Popover'
import { ScriptsHome, type FilesProps } from './ScriptsHome'
import { SignOutModal } from './SignOutModal'

type Section = 'files' | 'account' | 'admin' | 'signin'

const SECTIONS: { id: Section; label: string; icon: typeof Files }[] = [
  { id: 'files', label: 'Files', icon: Files },
  // The server decides who may open /account and /admin. Leaving a tab out only keeps things tidy.
  ...(!FREE_MODE && ME && window.self === window.top ? [{ id: 'account' as const, label: 'Account settings', icon: UserCog }] : []),
  ...(IS_ADMIN && window.self === window.top ? [{ id: 'admin' as const, label: 'Manage accounts', icon: Users }] : []),
  ...(FREE_MODE ? [{ id: 'signin' as const, label: 'Sign in', icon: LogIn }] : []),
]

/** Set just before the reload that follows a new username, so this window opens again with the result. */
const REOPEN_KEY = 'sw:account-reopen'
const reopening = (() => {
  try {
    const on = !!ME && sessionStorage.getItem(REOPEN_KEY) === '1'
    sessionStorage.removeItem(REOPEN_KEY)
    return on
  } catch {
    return false
  }
})()
let reopened = false
/** True until the window has been shown again after that reload. */
export const accountReopening = () => reopening && !reopened

export function AccountButton({ onClick }: { onClick: () => void }) {
  return (
    <button className="ui-btn ml-1" title={FREE_MODE ? 'Your files and signing in' : `Your files and settings${ME ? ` (${ME.name})` : ''}`} aria-haspopup="dialog" onClick={onClick}>
      <CircleUserRound size={16} /> Account
    </button>
  )
}

/** One window for the file list, account settings and, for the admin, everyone's accounts. The Home page is a file list itself, so it leaves that out. */
export function AccountModal({ files, onDrive, onClose }: { files?: FilesProps; /** Opens the Google Drive backup window in place of this one. */ onDrive: () => void; onClose: () => void }) {
  const [renamed] = useState(accountReopening)
  const [section, setSection] = useState<Section>(renamed || !files ? 'account' : 'files')
  /** Settings pages stay loaded once opened, so switching tabs doesn't lose what's typed or shown there. */
  const [visited, setVisited] = useState<ReadonlySet<Section>>(new Set([section]))
  const [warning, setWarning] = useState<(() => void) | null>(null)
  /** Showing "Sign out and remove my files". */
  const [removing, setRemoving] = useState(false)
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    reopened = true
    // Take the cursor out of the script, so typing doesn't change it behind this window.
    const before = document.activeElement as HTMLElement | null
    panel.current?.focus()
    return () => before?.focus?.({ preventScroll: true })
  }, [])

  const frames = () => [...(panel.current?.querySelectorAll('iframe') ?? [])].map((f) => frameDoc(f)).filter((d) => !!d)
  /** Backup codes are shown only once, so check before anything that would take them away. */
  const leave = useCallback((go: () => void) => {
    if (frames().some((d) => d.getElementById('codes'))) setWarning(() => go)
    else go()
  }, [])
  // Escape on the sign-out question closes only that.
  const close = useCallback(() => !removing && leave(onClose), [removing, leave, onClose])

  useEffect(() => {
    if (section === 'files') return // the file list handles Escape itself
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [section, close])

  const onBackdrop = () => {
    // A stray click shouldn't throw away a half-filled form.
    const typed = frames().some((d) => [...d.querySelectorAll<HTMLInputElement>('input:not([type=hidden])')].some((i) => i.value !== i.defaultValue))
    if (!typed) close()
  }

  const frame = (id: Section, src: string, title: string) =>
    visited.has(id) && (
      <div key={id} className="h-full" hidden={section !== id}>
        <PageFrame src={src} title={title} onEscape={close} />
      </div>
    )

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/30 p-2 sm:p-4" onMouseDown={onBackdrop}>
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Account"
        className="flex h-[min(860px,92vh)] w-full max-w-[1120px] flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--app)] shadow-2xl outline-none"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="flex flex-none items-center gap-1 border-b border-[var(--border)] bg-[var(--panel)] px-2 py-2 sm:px-3">
          <nav className="flex min-w-0 flex-1 flex-wrap gap-1" aria-label="Account sections">
            {SECTIONS.filter((s) => files || s.id !== 'files').map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                aria-current={section === id ? 'page' : undefined}
                className={`ui-btn font-medium ${section === id ? 'active' : ''}`}
                onClick={() => {
                  setSection(id)
                  setVisited((v) => new Set(v).add(id))
                }}
              >
                <Icon size={15} /> {label}
              </button>
            ))}
            {!FREE_MODE && (
              <button className="ui-btn font-medium" aria-haspopup="dialog" onClick={() => leave(onDrive)}>
                <CloudUpload size={15} /> Google Drive backup
              </button>
            )}
          </nav>
          {ME && window.self === window.top && (
            <>
              <span className="mr-1 hidden max-w-48 truncate text-[12.5px] text-[var(--muted)] md:inline">Signed in as {ME.name}</span>
              <Popover
                align="right"
                className="w-64"
                title="Sign out"
                trigger={() => (
                  <span className="ui-btn">
                    <LogOut size={14} /> <span className="sr-only sm:not-sr-only">Sign out</span>
                    <ChevronDown size={14} className="text-[var(--muted)]" />
                  </span>
                )}
              >
                {(shut) => (
                  <>
                    <button className="ui-menu-item" onClick={() => leave(() => location.assign('/logout'))}>
                      <span className="flex items-center gap-2">
                        <LogOut size={14} /> Sign out
                      </span>
                    </button>
                    <button
                      className="ui-menu-item"
                      title="For shared computers"
                      onClick={() => {
                        shut()
                        leave(() => {
                          setWarning(null)
                          setRemoving(true)
                        })
                      }}
                    >
                      <span className="flex items-center gap-2">
                        <MonitorX size={14} /> Sign out and remove my files
                      </span>
                    </button>
                  </>
                )}
              </Popover>
            </>
          )}
          <button className="ui-icon-btn" title="Back to writing (Esc)" aria-label="Close" onClick={close}>
            <X size={17} />
          </button>
        </header>
        {warning && (
          <div role="alert" className="flex flex-none flex-wrap items-center gap-2 border-b border-[var(--border)] bg-[#e5484d1a] px-4 py-2 text-[13px]">
            <span className="flex-1">Your new backup codes are in Account settings. They won't be shown again. Did you save them?</span>
            <button
              className="ui-btn border border-[var(--border)]"
              onClick={() => {
                setWarning(null)
                setSection('account')
              }}
            >
              Go back to them
            </button>
            <button className="ui-btn !bg-[#e5484d] !text-white" onClick={warning}>
              I saved them, continue
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1">
          {files && section === 'files' && <ScriptsHome {...files} onOpen={(s) => leave(() => files.onOpen(s))} onNew={(k, into) => leave(() => files.onNew(k, into))} onImport={(into) => leave(() => files.onImport(into))} onClose={close} />}
          {frame('account', renamed ? '/account?done=rename' : '/account', 'Account settings')}
          {frame('admin', '/admin', 'Manage accounts')}
          {section === 'signin' && <FreeSignIn />}
        </div>
        {removing && <SignOutModal onClose={() => setRemoving(false)} />}
      </div>
    </div>
  )
}

/** The page in a frame, or null while it can't be read (for example the browser's own "no connection" page). */
function frameDoc(f: HTMLIFrameElement | null): Document | null {
  try {
    const d = f?.contentDocument
    return d && d.location.protocol.startsWith('http') ? d : null
  } catch {
    return null
  }
}

/**
 * Shows one of the site's own pages (worker/account.ts, worker/admin.ts), so this window and those pages
 * always offer the same things and the server keeps checking who may use them.
 */
function PageFrame({ src, title, onEscape }: { src: string; title: string; onEscape: () => void }) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [attempt, setAttempt] = useState(0)
  const ref = useRef<HTMLIFrameElement>(null)
  const escape = useRef(onEscape)
  useEffect(() => {
    escape.current = onEscape
  }, [onEscape])

  const onLoad = () => {
    const doc = frameDoc(ref.current)
    if (!doc) return setState('failed')
    const now = readMe()
    if (now && ME && now.name !== ME.name) {
      // The username just changed. This browser keeps files under that name, so start the app again to move them over.
      // The editor saves any last typing as the page unloads.
      try {
        sessionStorage.setItem(REOPEN_KEY, '1')
      } catch {
        /* the reload matters more than opening this window again */
      }
      location.reload()
      return
    }
    // Key presses inside a frame don't reach the app.
    doc.addEventListener('keydown', (e) => e.key === 'Escape' && escape.current())
    setState('ready')
  }

  return (
    <div className="relative h-full">
      {state !== 'ready' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-[13px] text-[var(--muted)]" role="status">
          {state === 'loading' ? (
            <LoaderCircle size={18} className="animate-spin" aria-label="Loading" />
          ) : (
            <>
              This couldn't be loaded. Check your connection.
              <button
                className="ui-btn border border-[var(--border)]"
                onClick={() => {
                  setState('loading')
                  setAttempt((n) => n + 1)
                }}
              >
                Try again
              </button>
            </>
          )}
        </div>
      )}
      <iframe key={attempt} ref={ref} src={src} title={title} onLoad={onLoad} className={`block h-full w-full border-0 ${state === 'ready' ? '' : 'invisible'}`} />
    </div>
  )
}

/** The free version has no account, so this explains what signing in changes. */
function FreeSignIn() {
  return (
    <div className="thin-scroll h-full overflow-auto p-6">
      <div className="mx-auto max-w-md rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5 text-[13.5px] leading-relaxed">
        <h2 className="mb-2 text-[15px] font-semibold">You're using the free version</h2>
        <p>Your files are kept in this browser only. With an account they are also saved to the site, so you can open them on any computer.</p>
        <p className="mt-2 text-[var(--muted)]">Files you made here don't move to your account by themselves. Export the ones you want, then import them after you sign in.</p>
        <a className="ui-btn mt-4 !h-9 w-full justify-center !bg-[var(--accent)] !text-white" href="/login">
          <LogIn size={14} /> Sign in
        </a>
        <p className="mt-3 text-center text-[12.5px] text-[var(--muted)]">For a free account, contact the admin.</p>
      </div>
    </div>
  )
}
