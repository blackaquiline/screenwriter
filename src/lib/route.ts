import { FREE_MODE, ME } from './storage'

/**
 * What the signed-in app shows is in the address: nothing for Home, #in=<id> for a project or
 * folder on it, #file=<id> for an open file. So Back and refresh do what people expect.
 * The free version has no Home page and keeps its address as it is.
 */
export const HOME_ENABLED = !FREE_MODE && !!ME

export type Route = { file?: string; in?: string }

export function parseRoute(hash: string): Route {
  const m = /^#(file|in)=([a-z0-9]+)$/i.exec(hash)
  return m ? { [m[1]]: m[2] } : {}
}

const urlOf = (r: Route) => location.pathname + location.search + (r.file ? `#file=${r.file}` : r.in ? `#in=${r.in}` : '')

const listeners = new Set<() => void>()
/** Runs when the address changes: a move inside the app, Back, or Forward. */
export function onRoute(fn: () => void) {
  listeners.add(fn)
  window.addEventListener('popstate', fn)
  return () => {
    listeners.delete(fn)
    window.removeEventListener('popstate', fn)
  }
}

export function go(r: Route) {
  history.pushState(null, '', urlOf(r))
  listeners.forEach((l) => l())
}

/** Make the address match the file an editor is showing. Also clears a marker link once it has been followed. */
export function showFileInUrl(id: string) {
  history.replaceState(null, '', urlOf(HOME_ENABLED ? { file: id } : {}))
}

let guard: (() => boolean) | null = null
/** The open editor's last chance to save before it closes. It returns false if it couldn't, to stay open. */
export function setLeaveGuard(fn: () => boolean) {
  guard = fn
  return () => {
    if (guard === fn) guard = null
  }
}
export const mayLeave = () => !guard || guard()
