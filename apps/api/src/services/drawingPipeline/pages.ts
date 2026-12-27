/**
 * Drawing file → page rasters (PDF pages at LLM_RENDER_DPI, default 300) → images for one provider:
 * a full-page overview plus overlapping square tiles sized to what that provider reads without downscaling.
 *
 * A 300 dpi A3 sheet is ~4960×3508 px; every provider downsizes images far below that, so the page is cut into
 * tiles instead. When the tile budget (count / bytes) is exceeded the page is scaled down first — the effective
 * dpi actually sent is recorded per page.
 */
import { standardFontDataUrl } from '@/services/pdfFonts'
import * as fs from 'fs'
import * as path from 'path'
import { createRequire } from 'module'
import { fileURLToPath } from 'url'
import { AppError } from '@/middleware/errorHandler'
import type { ImageProfile, LlmImage } from '@/services/llm/types'

const OVERLAP = 0.1
const MAX_PAGE_PIXELS = 40_000_000   // memory guard (A2 at 300 dpi ≈ 35 MP)
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])

export interface DrawingPage {
  page: number
  /** Full-resolution raster, PNG */
  png: Buffer
  width: number
  height: number
  /** Render resolution (null for image uploads — unknown) */
  dpi: number | null
}

export interface DrawingPages { pages: DrawingPage[]; pageCount: number; source: 'pdf' | 'image' }

export interface PageImageMeta { page: number; dpi: number | null; effectiveDpi: number | null; grid: string; tiles: number }

export interface ProviderImages { images: LlmImage[]; meta: PageImageMeta[]; guide: string; bytes: number }

const pdfjsUrl = () => import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs')

// @napi-rs/canvas is installed as pdfjs' own dependency — load it from there (no extra package)
let canvasLib: any = null
export function canvas() {
  if (canvasLib) return canvasLib
  try {
    const entry = pdfjsUrl()
    canvasLib = createRequire(entry.startsWith('file:') ? fileURLToPath(entry) : entry)('@napi-rs/canvas')
  } catch (err) {
    throw new AppError(`Image library not available (${(err as Error).message}). Reinstall the API packages (bun install).`, 500)
  }
  return canvasLib
}

const envInt = (name: string, def: number) => {
  const n = parseInt(process.env[name] ?? '', 10)
  return Number.isFinite(n) && n > 0 ? n : def
}

/** Renders the drawing once; the result is reused for every provider of a run. */
export async function loadDrawingPages(filePath: string, opts: { dpi?: number; maxPages?: number } = {}): Promise<DrawingPages> {
  const ext = path.extname(filePath).toLowerCase()
  const buf = await fs.promises.readFile(filePath).catch(() => { throw new AppError('Drawing file is missing on the server. Upload it again.', 404) })
  const dpi = opts.dpi ?? envInt('LLM_RENDER_DPI', 300)
  const maxPages = opts.maxPages ?? envInt('LLM_MAX_PAGES', 4)

  if (IMAGE_EXT.has(ext)) {
    const img = await canvas().loadImage(buf)
    const c = canvas().createCanvas(img.width, img.height)
    c.getContext('2d').drawImage(img, 0, 0)
    return { pages: [{ page: 1, png: c.toBuffer('image/png'), width: img.width, height: img.height, dpi: null }], pageCount: 1, source: 'image' }
  }
  if (ext !== '.pdf') throw new AppError(`Drawings can be read from PDF, PNG, JPG or WEBP — "${ext}" is not supported.`, 400)

  const lib = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const worker = import.meta.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')
  lib.GlobalWorkerOptions.workerSrc = worker
  const task = lib.getDocument({ data: new Uint8Array(buf), standardFontDataUrl: standardFontDataUrl(), verbosity: 0 })
  const pdf = await task.promise
  const factory = (pdf as any).canvasFactory
  const pages: DrawingPage[] = []
  try {
    for (let n = 1; n <= Math.min(pdf.numPages, maxPages); n++) {
      const page = await pdf.getPage(n)
      const base = page.getViewport({ scale: 1 })            // 72 units per inch
      let scale = dpi / 72
      if (base.width * base.height * scale * scale > MAX_PAGE_PIXELS) scale = Math.sqrt(MAX_PAGE_PIXELS / (base.width * base.height))
      const vp = page.getViewport({ scale })
      const W = Math.ceil(vp.width); const H = Math.ceil(vp.height)
      const full = factory.create(W, H)
      // White background: transparent PDF areas would otherwise turn black in JPEG
      full.context.fillStyle = '#ffffff'
      full.context.fillRect(0, 0, W, H)
      await page.render({ canvas: full.canvas, viewport: vp } as any).promise
      pages.push({ page: n, png: full.canvas.toBuffer('image/png') as Buffer, width: W, height: H, dpi: Math.round(scale * 72) })
      factory.destroy?.(full)
      page.cleanup()
    }
  } finally {
    await task.destroy()
  }
  return { pages, pageCount: pdf.numPages, source: 'pdf' }
}

/** Number of overlapping tiles of size t along a length. */
const along = (len: number, t: number) => (len <= t ? 1 : Math.ceil((len - t) / (t * (1 - OVERLAP))) + 1)

function encode(c: any, maxBytes: number, forceJpeg: boolean): { data: Buffer; mediaType: 'image/png' | 'image/jpeg' } {
  if (!forceJpeg) {
    const png = c.toBuffer('image/png') as Buffer
    if (png.length <= maxBytes) return { data: png, mediaType: 'image/png' }
  }
  for (const q of [92, 85, 75]) {
    const jpg = c.toBuffer('image/jpeg', q) as Buffer
    if (jpg.length <= maxBytes) return { data: jpg, mediaType: 'image/jpeg' }
  }
  throw new AppError('A drawing image is too large for the AI provider even as JPEG. Lower LLM_RENDER_DPI.', 413)
}

/** Overview + tiles of every page, fitted to the provider's limits. */
export async function imagesForProvider(doc: DrawingPages, profile: ImageProfile, opts: { maxTilesPerPage?: number } = {}): Promise<ProviderImages> {
  const lib = canvas()
  const perPage = Math.max(0, Math.min(
    opts.maxTilesPerPage ?? envInt('LLM_MAX_TILES_PER_PAGE', profile.maxTilesPerPage),
    Math.floor(profile.maxImages / doc.pages.length) - 1,
  ))
  const decoded = await Promise.all(doc.pages.map(p => lib.loadImage(p.png)))

  for (let shrink = 1, forceJpeg = false, round = 0; round < 4; round++, shrink *= 0.8, forceJpeg = true) {
    const images: LlmImage[] = []
    const meta: PageImageMeta[] = []
    let bytes = 0
    doc.pages.forEach((p, i) => {
      const img = decoded[i]
      const label = `Page ${p.page}/${doc.pageCount}`
      // Overview
      const k = Math.min(1, profile.overviewEdge / Math.max(p.width, p.height))
      const ov = lib.createCanvas(Math.round(p.width * k), Math.round(p.height * k))
      ov.getContext('2d').drawImage(img, 0, 0, ov.width, ov.height)
      const o = encode(ov, profile.maxImageBytes, forceJpeg)
      images.push({ label: `${label} — full page (overview)`, mediaType: o.mediaType, data: o.data.toString('base64'), width: ov.width, height: ov.height })
      bytes += o.data.length

      // Tiles: largest scale (≤ 1, i.e. never upscaled) whose grid fits the budget
      const T = profile.tileEdge
      let s = Math.min(1, shrink)
      if (Math.max(p.width, p.height) * s <= T) s = Math.min(1, T / Math.max(p.width, p.height))
      while (perPage && along(p.width * s, T) * along(p.height * s, T) > perPage && s > 0.15) s *= 0.92
      const cols = along(p.width * s, T)
      const rows = along(p.height * s, T)
      const single = cols * rows === 1 && k === 1   // the overview already is the full-resolution page
      if (perPage && !single) {
        const W = p.width * s; const H = p.height * s
        const tw = Math.min(T, Math.round(W)); const th = Math.min(T, Math.round(H))
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const x = cols === 1 ? 0 : Math.round((c * (W - tw)) / (cols - 1))
            const y = rows === 1 ? 0 : Math.round((r * (H - th)) / (rows - 1))
            const t = lib.createCanvas(tw, th)
            t.getContext('2d').drawImage(img, x / s, y / s, tw / s, th / s, 0, 0, tw, th)
            const e = encode(t, profile.maxImageBytes, forceJpeg)
            const pct = (a: number, total: number) => Math.round((a / total) * 100)
            images.push({
              label: `${label} — zoomed tile row ${r + 1}/${rows}, column ${c + 1}/${cols} (covers ${pct(x, W)}–${pct(x + tw, W)}% across, ${pct(y, H)}–${pct(y + th, H)}% down)`,
              mediaType: e.mediaType, data: e.data.toString('base64'), width: tw, height: th,
            })
            bytes += e.data.length
          }
        }
      }
      meta.push({ page: p.page, dpi: p.dpi, effectiveDpi: p.dpi ? Math.round(p.dpi * s) : null, grid: single || !perPage ? 'overview only' : `${cols}×${rows}`, tiles: single || !perPage ? 0 : cols * rows })
    })
    if (bytes <= profile.maxTotalBytes) {
      const guide = meta.map(m => `page ${m.page}: 1 full-page overview${m.tiles ? ` + ${m.tiles} zoomed tiles (${m.grid}${m.effectiveDpi ? `, ≈${m.effectiveDpi} dpi` : ''})` : ''}`).join('; ')
        + (doc.pageCount > doc.pages.length ? `. Only the first ${doc.pages.length} of ${doc.pageCount} pages are attached.` : '.')
      return { images, meta, guide, bytes }
    }
  }
  throw new AppError('The drawing images are too large for the AI provider. Lower LLM_RENDER_DPI or LLM_MAX_TILES_PER_PAGE.', 413)
}
