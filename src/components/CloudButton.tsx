import { useEffect, useState } from 'react'
import { Cloud, CloudAlert, CloudCheck, CloudOff, RefreshCw } from 'lucide-react'
import { Popover } from './Popover'
import { CLOUD_ENABLED, flush, getCloudStatus, onCloudStatus, type CloudStatus } from '../lib/cloud'

const size = (b: number) => (b < 1024 * 1024 ? `${Math.max(b ? 1 : 0, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`)

function ago(t?: number) {
  if (!t) return 'not yet'
  const s = Math.round((Date.now() - t) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  return new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

/** Top-bar button showing whether scripts are saved to the site (signed-in only). */
export function CloudButton({ scriptId, onChange }: { scriptId?: string; onChange?: () => void }) {
  const [st, setSt] = useState<CloudStatus>(getCloudStatus)
  const [, tick] = useState(0)
  useEffect(() => onCloudStatus(setSt), [])
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000)
    return () => clearInterval(t)
  }, [])
  useEffect(() => {
    if (st.state === 'saved') onChange?.()
  }, [st.state, st.lastSync, onChange])
  if (!CLOUD_ENABLED) return null

  const busy = st.state === 'syncing'
  const problem = st.state === 'error' || st.state === 'full' || st.state === 'limit'
  const Icon = busy ? RefreshCw : st.state === 'offline' ? CloudOff : problem ? CloudAlert : st.state === 'saved' ? CloudCheck : Cloud
  const label = busy ? 'Saving…' : st.state === 'offline' ? 'Offline' : problem ? 'Not saved' : 'Saved'
  const thisOne = !!scriptId && st.cloudIds?.includes(scriptId)

  return (
    <Popover
      align="right"
      className="w-72"
      title="Saved to the site"
      trigger={() => (
        <span className={`ui-btn ${problem ? '!text-[#e5484d]' : ''}`}>
          <Icon size={15} className={busy ? 'animate-spin' : ''} /> <span className="hidden xl:inline">{label}</span>
        </span>
      )}
    >
      {() => (
        <div className="p-2 text-[13px] leading-snug">
          <div className="mb-1 font-semibold">Saved to your account</div>
          <p className="mb-2 text-[var(--muted)]">
            Your scripts and documents are saved in this browser and sent to the site about once a minute, so you can open them on any computer where you sign in.
          </p>
          {st.message && <p className={`mb-2 rounded-md px-2 py-1.5 ${problem || st.state === 'offline' ? 'bg-[#e5484d1a] text-[#e5484d]' : 'bg-[var(--panel-2)]'}`}>{st.message}</p>}
          <div className="mb-2 space-y-0.5 text-[var(--muted)]">
            <div>
              Last saved to the site: <b className="text-[var(--text)]">{ago(st.lastSync)}</b>
            </div>
            {scriptId && <div>This file: {thisOne ? 'on the site' : 'not on the site yet'}</div>}
            {st.usage && st.limits && (
              <div>
                Using {st.usage.scripts} of {st.limits.maxScripts} files, {size(st.usage.bytes)} of {size(st.limits.maxUserBytes)}
                {st.usage.binned > 0 && ` (${size(st.usage.bytes)} includes ${st.usage.binned} in the recycle bin)`}
              </div>
            )}
          </div>
          <button className="ui-btn w-full justify-center border border-[var(--border)]" disabled={busy} onClick={() => void flush({ manual: true })}>
            <RefreshCw size={14} className={busy ? 'animate-spin' : ''} /> Save to site now
          </button>
        </div>
      )}
    </Popover>
  )
}
