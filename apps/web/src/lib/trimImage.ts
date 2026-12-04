// A logo for printing: cut away the white (or transparent) margin around the artwork so the logo prints at a useful
// size, and keep it small enough to store in the settings (at most 1200 px wide, PNG). SVGs are kept as they are.

/** Is this pixel "background": transparent, or near white */
export const isBackground = (r: number, g: number, b: number, a: number) => a < 16 || (r > 240 && g > 240 && b > 240)

/** The box around everything that is not background in RGBA pixel data; null when the image is blank */
export const contentBox = (data: Uint8ClampedArray, width: number, height: number) => {
  let top = height, left = width, right = -1, bottom = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      if (isBackground(data[i], data[i + 1], data[i + 2], data[i + 3])) continue
      if (x < left) left = x
      if (x > right) right = x
      if (y < top) top = y
      if (y > bottom) bottom = y
    }
  }
  return right < 0 ? null : { x: left, y: top, w: right - left + 1, h: bottom - top + 1 }
}

const load = (src: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const img = new Image()
  img.onload = () => resolve(img)
  img.onerror = () => reject(new Error('Could not read the image'))
  img.src = src
})

/** Trimmed logo as a PNG data URL (SVG data URLs are returned unchanged) */
export const trimLogo = async (dataUrl: string, maxWidth = 1200): Promise<string> => {
  if (dataUrl.startsWith('data:image/svg')) return dataUrl
  const img = await load(dataUrl)
  const src = document.createElement('canvas')
  src.width = img.naturalWidth
  src.height = img.naturalHeight
  const sctx = src.getContext('2d')
  if (!sctx) return dataUrl
  sctx.drawImage(img, 0, 0)
  const box = contentBox(sctx.getImageData(0, 0, src.width, src.height).data, src.width, src.height)
  if (!box) return dataUrl
  // A little air around the artwork
  const pad = Math.round(Math.max(box.w, box.h) * 0.02)
  const x = Math.max(0, box.x - pad), y = Math.max(0, box.y - pad)
  const w = Math.min(src.width - x, box.w + pad * 2), h = Math.min(src.height - y, box.h + pad * 2)
  const scale = Math.min(1, maxWidth / w)
  const out = document.createElement('canvas')
  out.width = Math.round(w * scale)
  out.height = Math.round(h * scale)
  out.getContext('2d')?.drawImage(src, x, y, w, h, 0, 0, out.width, out.height)
  return out.toDataURL('image/png')
}
