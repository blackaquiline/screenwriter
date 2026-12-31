import qrcode from 'qrcode-generator'

/** A QR code as inline SVG, made here so the secret in it never goes to another service. */
export function qrSvg(text: string): string {
  const qr = qrcode(0, 'M') // 0 picks the smallest size that fits
  qr.addData(text)
  qr.make()
  const n = qr.getModuleCount()
  let path = ''
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`
  return `<svg viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="crispEdges" aria-hidden="true"><path fill="#fff" d="M-2-2h${n + 4}v${n + 4}h-${n + 4}z"/><path fill="#000" d="${path}"/></svg>`
}
