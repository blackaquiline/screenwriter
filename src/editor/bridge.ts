import type { CastColor } from '../lib/types'

/**
 * Live settings read by the editor's decoration plugins. React writes here, then
 * dispatches a transaction with REFRESH_META so the plugins recompute.
 */
export const bridge: {
  cast: Record<string, CastColor>
  autoColor: boolean
  autoColorInText: boolean
  sceneNumbers: boolean
} = {
  cast: {},
  autoColor: true,
  autoColorInText: true,
  sceneNumbers: false,
}

export const REFRESH_META = 'sw-refresh'
