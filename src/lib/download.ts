/**
 * Save a generated file. Inside a Claude artifact preview, browser downloads are blocked,
 * so the platform's downloads capability is used when it is there.
 */
export async function download(name: string, blob: Blob) {
  const host = (window as unknown as { claude?: { use: (n: string) => Promise<unknown> } }).claude
  if (host?.use) {
    const dl = (await host.use('downloads')) as { save: (r: { filename: string; data: Blob }) => Promise<unknown> } | null
    if (dl) {
      // The preview host only accepts common extensions, so .fountain travels as .fountain.txt there.
      const filename = name.endsWith('.fountain') ? `${name}.txt` : name
      try {
        await dl.save({ filename, data: blob })
      } catch (e) {
        if ((e as { code?: string }).code !== 'declined') alertFallback(e)
      }
      return
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

function alertFallback(e: unknown) {
  console.error('Download failed', e)
}

export const safeName = (s: string, fallback = 'screenplay') => (s || fallback).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || fallback
