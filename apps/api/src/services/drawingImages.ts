/**
 * Renders drawing PDFs to PNG for the AI: a full-page overview plus overlapping zoomed tiles.
 *
 * Why tiles: models downscale each image (gpt-4o to ~768 px on the short side, Claude to ~1.5k px on
 * the long side). A whole A3/A4 sheet then turns small dimension text, tolerances and table cells
 * into a few blurry pixels. Tiles keep ~2-3× more pixels per character.
 */
const RENDER_LONG_EDGE = 3300   // px for the whole page before tiling (~280 dpi on A4, ~200 dpi on A3)
const OVERVIEW_LONG_EDGE = 2000
const OVERLAP = 0.1

export interface RenderedPage { page: number; overview: string; tiles: string[] }  // base64 PNG (no data: prefix)

let loader: Promise<typeof import('pdfjs-dist/legacy/build/pdf.mjs')> | null = null
const pdfjs = () => (loader ??= import('pdfjs-dist/legacy/build/pdf.mjs').then(m => {
  m.GlobalWorkerOptions.workerSrc = import.meta.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')
  return m
}))

export async function renderPdfForAi(data: Uint8Array, opts: { maxPages?: number; tiles?: boolean } = {}): Promise<RenderedPage[]> {
  const lib = await pdfjs()
  const worker = import.meta.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')
  const task = lib.getDocument({ data, standardFontDataUrl: worker.replace('/legacy/build/pdf.worker.mjs', '/standard_fonts/'), verbosity: 0 })
  const pdf = await task.promise
  const factory = (pdf as any).canvasFactory
  const out: RenderedPage[] = []
  try {
    for (let n = 1; n <= Math.min(pdf.numPages, opts.maxPages ?? 4); n++) {
      const page = await pdf.getPage(n)
      const base = page.getViewport({ scale: 1 })
      const scale = RENDER_LONG_EDGE / Math.max(base.width, base.height)
      const vp = page.getViewport({ scale })
      const W = Math.ceil(vp.width); const H = Math.ceil(vp.height)
      const full = factory.create(W, H)
      await page.render({ canvas: full.canvas, viewport: vp } as any).promise

      // Overview (downscaled copy)
      const k = OVERVIEW_LONG_EDGE / Math.max(W, H)
      const ov = factory.create(Math.round(W * k), Math.round(H * k))
      ov.context.drawImage(full.canvas, 0, 0, Math.round(W * k), Math.round(H * k))
      const overview = (ov.canvas.toBuffer('image/png') as Buffer).toString('base64')

      // Tiles: 3×2 on landscape sheets, 2×3 on portrait, each overlapping its neighbours
      const tiles: string[] = []
      if (opts.tiles !== false) {
        const [cols, rows] = W >= H ? [3, 2] : [2, 3]
        const tw = Math.ceil((W / cols) * (1 + OVERLAP)); const th = Math.ceil((H / rows) * (1 + OVERLAP))
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const x = Math.min(Math.max(0, Math.round((c * W) / cols - (W / cols) * OVERLAP / 2)), W - tw)
            const y = Math.min(Math.max(0, Math.round((r * H) / rows - (H / rows) * OVERLAP / 2)), H - th)
            const t = factory.create(tw, th)
            t.context.drawImage(full.canvas, x, y, tw, th, 0, 0, tw, th)
            tiles.push((t.canvas.toBuffer('image/png') as Buffer).toString('base64'))
          }
        }
      }
      out.push({ page: n, overview, tiles })
      page.cleanup()
    }
  } finally {
    await task.destroy()
  }
  return out
}
