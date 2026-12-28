// Ballooning — reading what each mark found on the picture says (blobs.ts finds where text is; this reads it).
// Each mark is cut out, turned upright if it stands, enlarged, and put on a numbered contact sheet; the AI transcribes
// the cells. A tight, enlarged crop is read far more reliably than small text in a whole page, and what comes back is a
// text with the mark's own place — as good as a text layer for matching a dimension to where it is printed.
import { z } from 'zod'
import { callJson, isAiConfigured, S } from '@/services/ai/core'
import { canvas, type DrawingPages } from '@/services/drawingPipeline/pages'
import type { TextItem } from './rules'

const SHEET_W = 1500
const LABEL_W = 50
const SHORT_SIDE = 44        // px the thin side of a crop is enlarged to
const MAX_CELL = 430         // px: the longest crop on a sheet
const ROW_H = 58
const PER_SHEET = 60
const MAX_MARKS = 2000
const PARALLEL = 3

const answerZ = z.object({ cells: z.array(z.object({ n: z.number().int(), text: z.string() })) })
const answerSchema = S.obj({ cells: S.arr(S.obj({ n: S.int, text: S.str })) })

const SYSTEM = `You read small crops cut from an engineering drawing, for a quality balloon tool. The image is a contact sheet: each row holds numbered cells ("1", "2", …), and next to each number is one crop, enlarged. A crop is a printed dimension, a tolerance, a note or a symbol; it may be upside down.
For each number, transcribe the crop exactly as printed: digits, decimal points, ± + − signs, Ø ⌀ R M × x ° ( ) / ~ and letters (for example "Ø487.03 ±0.2", "18.8 ±0.1", "R2.5", "1x45°", "M16x1.5-6g", "Ø(158) AS CAST", "0.25"). Keep a leading decimal point (".250"). Several lines in one crop: join them with a space.
If a crop is not text (an arrow, a line, a symbol, a frame, dirt) or you cannot read it, give an empty string. Never guess a digit.`

export interface Cell { mark: TextItem; sx: number; sy: number; sw: number; sh: number; turn: boolean; dw: number; dh: number }
export type Pages = Map<number, { img: unknown; w: number; h: number }>

/** The crop of each mark: its box with a little room, standing text to be laid down, the enlargement */
export function cellsFor(marks: TextItem[], pages: Pages): Cell[] {
  const cells: Cell[] = []
  for (const m of marks) {
    const p = pages.get(m.page)
    if (!p) continue
    const pad = 6
    const w = Math.max(6, (m.bwf ?? 0.01) * p.w + 2 * pad); const h = Math.max(6, (m.bhf ?? 0.01) * p.h + 2 * pad)
    const sx = Math.max(0, Math.min(p.w - 1, m.x * p.w - w / 2)); const sy = Math.max(0, Math.min(p.h - 1, m.y * p.h - h / 2))
    const sw = Math.min(w, p.w - sx); const sh = Math.min(h, p.h - sy)
    const turn = sh > 1.4 * sw                        // standing text: laid down (read bottom to top → left to right)
    const long = Math.max(sw, sh); const short = Math.min(sw, sh)
    const s = Math.max(1, Math.min(3.5, SHORT_SIDE / short, MAX_CELL / long))
    cells.push({ mark: m, sx, sy, sw, sh, turn, dw: (turn ? sh : sw) * s, dh: (turn ? sw : sh) * s })
  }
  return cells
}

/** One contact sheet (JPEG): numbered cells, each with its crop enlarged */
export function drawSheet(sheet: Cell[], pages: Pages): Buffer {
  const lib = canvas()
  // Flow the cells into rows
  let x = 0; let y = 0
  const at: { x: number; y: number }[] = []
  for (const c of sheet) {
    const need = LABEL_W + c.dw + 16
    if (x + need > SHEET_W) { x = 0; y += ROW_H }
    at.push({ x, y }); x += need
  }
  const cv = lib.createCanvas(SHEET_W, y + ROW_H + 8)
  const g = cv.getContext('2d')
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, cv.width, cv.height)
  g.font = 'bold 24px sans-serif'; g.textBaseline = 'middle'
  sheet.forEach((c, k) => {
    const { x: cx, y: cy } = at[k]
    const p = pages.get(c.mark.page)!
    g.fillStyle = '#1d4ed8'; g.fillText(String(k + 1), cx + 4, cy + ROW_H / 2)
    g.save()
    if (c.turn) {
      // The crop's bottom goes to the left: text that reads upward now reads to the right
      g.translate(cx + LABEL_W + c.dw, cy + (ROW_H - c.dh) / 2)
      g.rotate(Math.PI / 2)
      g.drawImage(p.img as never, c.sx, c.sy, c.sw, c.sh, 0, 0, c.dh, c.dw)
    } else {
      g.drawImage(p.img as never, c.sx, c.sy, c.sw, c.sh, cx + LABEL_W, cy + (ROW_H - c.dh) / 2, c.dw, c.dh)
    }
    g.restore()
    g.strokeStyle = '#d1d5db'; g.lineWidth = 1
    g.beginPath(); g.moveTo(cx, cy + ROW_H - 1); g.lineTo(cx + LABEL_W + c.dw + 12, cy + ROW_H - 1); g.stroke()
  })
  return cv.toBuffer('image/jpeg', 90) as Buffer
}

/** Fills in `text` of the marks it can read; returns how many were read. Never throws. */
export async function readMarks(doc: DrawingPages, marks: TextItem[]): Promise<number> {
  if (!marks.length || marks.length > MAX_MARKS || !isAiConfigured()) return 0
  const lib = canvas()
  try {
    const pages: Pages = new Map()
    for (const p of doc.pages) pages.set(p.page, { img: await lib.loadImage(p.png), w: p.width, h: p.height })
    const cells = cellsFor(marks, pages)
    const sheets: Cell[][] = []
    for (let i = 0; i < cells.length; i += PER_SHEET) sheets.push(cells.slice(i, i + PER_SHEET))
    let read = 0
    const readSheet = async (sheet: Cell[]) => {
      const answer = await callJson({
        task: 'balloon read marks', system: SYSTEM,
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: drawSheet(sheet, pages).toString('base64') } },
          { type: 'text', text: `Transcribe cells 1 to ${sheet.length}.` },
        ],
        jsonSchema: answerSchema, zod: answerZ, maxTokens: 8000, effort: 'low',
      })
      for (const a of answer.cells) {
        const c = sheet[a.n - 1]
        if (c && a.text.trim()) { c.mark.text = a.text.trim(); read++ }
      }
    }
    for (let i = 0; i < sheets.length; i += PARALLEL) {
      await Promise.all(sheets.slice(i, i + PARALLEL).map(s => readSheet(s).catch((err: unknown) => {
        console.warn('[balloons] reading marks failed:', (err as Error)?.message)
      })))
    }
    return read
  } catch (err) {
    console.warn('[balloons] reading marks failed:', (err as Error)?.message)
    return 0
  }
}
