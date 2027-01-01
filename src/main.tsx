import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import Root from './Root.tsx'
import { startAutoBackup } from './lib/backup'
import { binChanged, CLOUD_ENABLED, initialSync, startAutoSync } from './lib/cloud'

const root = document.getElementById('root')!

async function start() {
  if (CLOUD_ENABLED) {
    // Bring in scripts saved from other computers first, but never wait more than a few seconds.
    root.innerHTML = '<p style="font:14px system-ui;color:#888;text-align:center;margin-top:40vh">Loading your files…</p>'
    await Promise.race([initialSync(), new Promise((r) => setTimeout(r, 5000))])
    root.innerHTML = ''
  } else {
    try {
      binChanged() // empties what has been in the recycle bin long enough
    } catch (e) {
      console.error('The recycle bin could not be emptied', e)
    }
  }
  createRoot(root).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  )
  startAutoSync()
  startAutoBackup()
}
void start()
