/**
 * PDF Drawing Extraction Service
 *
 * Extracts structured data from vector engineering drawing PDFs using pdfjs-dist.
 * Works without OCR — reads text directly from the PDF's vector layer.
 *
 * What it extracts:
 *  - Title block (document no, drawing no, title, drawn/checked/approved, issue date, material, scale)
 *  - Balloon numbers (circled integers placed on drawing features)
 *  - Dimension annotations (ØA, ØB, H, H1, TL, PCD, R, etc.)
 *  - GD&T callouts (e.g. "1.0 B", "0.3 A")
 *  - Tolerances (±0.5, -0.5, -1.0)
 *  - Notes and general notes
 *
 * Limitation: raster-embedded content (e.g. dimension value tables in some SOLIDWORKS
 * Inspection PDFs) is not extractable as text — those values must be entered manually.
 */

import { standardFontDataUrl } from '@/services/pdfFonts'
import * as pdfjsLib from 'pdfjs-dist'
import * as fs from 'fs'

// ─── pdfjs setup (Bun/Node.js, no browser worker needed) ─────────────────────

const _workerSrc = import.meta.resolve('pdfjs-dist/build/pdf.worker.mjs')
const _standardFontDataUrl = standardFontDataUrl()
pdfjsLib.GlobalWorkerOptions.workerSrc = _workerSrc

// ─── Types ────────────────────────────────────────────────────────────────────

export interface RawTextItem {
  str: string
  x: number
  y: number   // flipped: 0 = top of page, increases downward
  pageNum: number
}

export interface ExtractedTitleBlock {
  documentNo?: string
  drawingNo?: string
  title?: string
  drawnBy?: string
  checkedBy?: string
  approvedBy?: string
  issueDate?: string
  issueNo?: string
  material?: string
  scale?: string
  company?: string
}

export interface ExtractedDimension {
  balloonNo?: string
  dimensionName: string
  dimensionType: 'DIAMETER' | 'RADIUS' | 'LENGTH' | 'ANGLE' | 'THREAD' | 'GDT' | 'DEPTH' | 'CHAMFER' | 'OTHER'
  nominalValue?: string
  tolerancePlus?: string
  toleranceMinus?: string
  unit: string
  gdtSymbol?: string
  datumReference?: string
  notes?: string
}

export interface PdfExtractResult {
  titleBlock: ExtractedTitleBlock
  dimensions: ExtractedDimension[]
  balloonNumbers: string[]
  notes: string[]
  generalTolerance?: string
  unit: string
  pageCount: number
}

// ─── Raw text export (for AI extraction) ────────────────────────────────────────

/**
 * The PDF text layer laid out as rows: items on the same baseline are joined left→right with " | ",
 * rows run top→bottom. Keeps size tables and title blocks readable (row/column intact) for the AI.
 */
export async function getRawPdfText(filePath: string): Promise<string> {
  const buffer = await fs.promises.readFile(filePath)
  const pdf = await pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    standardFontDataUrl: _standardFontDataUrl,
    useSystemFonts: true,
    verbosity: 0,
  }).promise

  const out: string[] = []
  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum)
    const vp = page.getViewport({ scale: 1 })
    const tc = await page.getTextContent()
    const items = tc.items
      .filter((i): i is typeof i & { str: string; transform: number[]; height: number } => 'str' in i && i.str.trim().length > 0)
      .map(i => {
        // Apply the page viewport so rotated pages come out in reading orientation
        const [a, b, , , e, f] = pdfjsLib.Util.transform(vp.transform, i.transform)
        return { str: i.str.trim(), x: e, y: f, h: Math.max(4, Math.hypot(a, b) || i.height || 8) }
      })
      .sort((a, b) => a.y - b.y || a.x - b.x)

    // Group into rows: same row when baselines are within 40% of the text height
    const rows: Array<{ y: number; h: number; cells: typeof items }> = []
    for (const it of items) {
      const row = rows.find(r => Math.abs(r.y - it.y) <= Math.min(r.h, it.h) * 0.4)
      if (row) row.cells.push(it)
      else rows.push({ y: it.y, h: it.h, cells: [it] })
    }
    out.push(`--- Page ${pageNum} (${Math.round(vp.width)}x${Math.round(vp.height)} pt) ---`)
    for (const r of rows.sort((a, b) => a.y - b.y)) {
      out.push(r.cells.sort((a, b) => a.x - b.x).map(c => c.str).join(' | '))
    }
  }
  return out.join('\n')
}

// ─── Main entry point ─────────────────────────────────────────────────────────

export async function extractFromPdf(filePath: string): Promise<PdfExtractResult> {
  const buffer = await fs.promises.readFile(filePath)

  const pdf = await pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    standardFontDataUrl: _standardFontDataUrl,
    useSystemFonts: true,
    verbosity: 0,
  }).promise

  const pageCount = pdf.numPages
  const allItems: RawTextItem[] = []

  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    const page = await pdf.getPage(pageNum)
    const vp = page.getViewport({ scale: 1 })
    const tc = await page.getTextContent()

    for (const item of tc.items) {
      if ('str' in item && item.str.trim().length > 0) {
        allItems.push({
          str: item.str.trim(),
          x: +item.transform[4].toFixed(1),
          // PDF origin is bottom-left; flip to top-left for easier row-grouping
          y: +(vp.height - item.transform[5]).toFixed(1),
          pageNum,
        })
      }
    }
  }

  // Use page 1 for main drawing analysis
  const page1 = allItems.filter(i => i.pageNum === 1)

  const titleBlock = parseTitleBlock(page1)
  const { dimensions, balloonNumbers } = parseDimensions(page1)
  const notes = parseNotes(page1)
  const generalTolerance = extractGeneralTolerance(page1)

  return {
    titleBlock,
    dimensions,
    balloonNumbers,
    notes,
    generalTolerance,
    unit: 'mm',
    pageCount,
  }
}

// ─── Title block parser ───────────────────────────────────────────────────────

function parseTitleBlock(items: RawTextItem[]): ExtractedTitleBlock {
  const result: ExtractedTitleBlock = {}

  /**
   * Find keyword item, then find value item with same X ± toleranceX
   * and Y within (below = higher y value in our flipped system).
   */
  // xTol=10 is intentionally tight — title block cells are column-aligned within 2-3px
  function findValueBelow(keyword: string, yOffset = 30, yMax = 120, xTol = 10): string | undefined {
    const kw = items.find(i => i.str.trim().toUpperCase() === keyword.toUpperCase())
    if (!kw) return undefined
    return items
      .filter(i =>
        i.str !== kw.str &&
        Math.abs(i.x - kw.x) < xTol &&
        i.y > kw.y + yOffset &&
        i.y < kw.y + yMax &&
        i.str.trim().length > 0
      )
      .sort((a, b) => a.y - b.y)[0]?.str
  }

  // Document No — usually a long string starting with "Document No"
  const docNoItem = items.find(i => /^Document No/i.test(i.str))
  if (docNoItem) {
    result.documentNo = docNoItem.str.replace(/^Document No\.?:?-?\s*/i, '').trim() || undefined
  }

  // Drawing No — pattern like MC-198, DRG-001, PJ-556 in bottom-right corner
  // Look for large standalone code near high-Y (bottom) of page
  const drawingNoItem = items.find(i =>
    /^[A-Z]{1,4}-\d{2,6}$/.test(i.str.trim()) && i.y > 400
  )
  result.drawingNo = drawingNoItem?.str

  // Title — find TITLE: then look for text below/right that isn't a keyword
  const titleKw = items.find(i => /^TITLE:?$/i.test(i.str.trim()))
  if (titleKw) {
    const excludeKeywords = new Set(['DRAWN', 'CHECKED', 'APPROVED', 'MATERIAL', 'SCALE', 'QUANTITY',
      'DATE', 'TITLE', 'ALL', 'DIMENSION', 'ARE', 'IN', 'MM.', 'MM'])
    const titleParts = items
      .filter(i =>
        i.y > titleKw.y + 20 &&
        i.y < titleKw.y + 100 &&
        i.x > titleKw.x - 10 &&
        i.x < titleKw.x + 350 &&   // title box is left-centre, not far-right
        i.str.trim().length > 2 &&
        !excludeKeywords.has(i.str.trim().toUpperCase()) &&
        !/^\(Page\s+\d+\/\d+\)$/.test(i.str.trim()) &&
        !/^Issue\s+(Date|No)/i.test(i.str.trim()) &&
        !/^\*Note/i.test(i.str.trim()) &&
        !/^bearing\s+surfaces/i.test(i.str.trim())
      )
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .slice(0, 1)
    if (titleParts.length > 0) {
      result.title = titleParts.map(i => i.str).join(' ').trim()
    }
  }

  // DRAWN / CHECKED / APPROVED — look for the keyword then value below it
  result.drawnBy = findValueBelow('DRAWN')
  result.checkedBy = findValueBelow('CHECKED')
  result.approvedBy = findValueBelow('APPROVED')

  // Issue Date — inline: "Issue Date : 21/09/2021"
  const issueDateItem = items.find(i => /^Issue Date/i.test(i.str))
  if (issueDateItem) {
    result.issueDate = issueDateItem.str.replace(/^Issue Date\s*:?\s*/i, '').trim() || undefined
  }

  // Issue No — inline: "Issue No.:00"
  const issueNoItem = items.find(i => /^Issue No/i.test(i.str))
  if (issueNoItem) {
    result.issueNo = issueNoItem.str.replace(/^Issue No\.?:?\s*/i, '').trim() || undefined
  }

  // Material
  result.material = findValueBelow('MATERIAL')

  // Scale
  result.scale = findValueBelow('SCALE')

  // Company — "Pvt. Ltd." or "Pvt Ltd" or "Industries" in header/border area
  const companyItem = items.find(i =>
    (i.str.includes('Pvt. Ltd.') || i.str.includes('Pvt Ltd') || i.str.includes('Industries Pvt')) &&
    i.str.length > 5
  )
  result.company = companyItem?.str

  return result
}

// ─── Dimension parser ─────────────────────────────────────────────────────────

function parseDimensions(items: RawTextItem[]): {
  dimensions: ExtractedDimension[]
  balloonNumbers: string[]
} {
  const dimensions: ExtractedDimension[] = []

  /**
   * Drawing area bounds — exclude the border zone strip (zone labels A-H, 1-6).
   * Border items sit at extreme Y values and X < 30 or X > 555.
   * Items with y < -220 are above the page (header overrun).
   */
  const AREA_Y_MIN = -220
  const AREA_Y_MAX = 200
  const AREA_X_MIN = 30
  const AREA_X_MAX = 555

  const drawingItems = items.filter(i =>
    i.y > AREA_Y_MIN && i.y < AREA_Y_MAX &&
    i.x > AREA_X_MIN && i.x < AREA_X_MAX
  )

  // ── 1. Balloon numbers ─────────────────────────────────────────────────────
  // Pure integers 1-99 in the drawing area are balloon callout numbers.
  // Exclude: leading-zero strings ("01", "02" = revision log markers),
  //          and zone/border grid numbers (already filtered by AREA bounds above).
  const balloonSet = new Set<number>()
  for (const item of drawingItems) {
    // Require non-zero first digit (excludes "01", "02" revision markers)
    if (/^[1-9]\d?$/.test(item.str)) {
      const n = parseInt(item.str, 10)
      if (n >= 1 && n <= 99) balloonSet.add(n)
    }
  }
  const balloonNumbers = [...balloonSet].sort((a, b) => a - b).map(String)

  // ── 2. GD&T callouts ──────────────────────────────────────────────────────
  // Pattern: "<value> <datum>" e.g. "1.0 B", "0.3 A", "0.1 A-B"
  const gdtPattern = /^(\d+\.?\d*)\s+([A-Z](?:-[A-Z])?)$/
  for (const item of drawingItems) {
    const m = item.str.match(gdtPattern)
    if (m) {
      const value = m[1]
      const datum = m[2]

      // Find the closest balloon number to associate
      const nearestBalloon = findNearestBalloon(item, drawingItems, 40)

      dimensions.push({
        balloonNo: nearestBalloon,
        dimensionName: `GD&T`,
        dimensionType: 'GDT',
        nominalValue: value,
        unit: 'mm',
        datumReference: datum,
        notes: `Datum: ${datum}`,
      })
    }
  }

  // ── 3. Diameter/length/angle dimension labels ──────────────────────────────
  const KNOWN_DIM_LABELS: Array<{ name: string; type: ExtractedDimension['dimensionType'] }> = [
    { name: 'ØA', type: 'DIAMETER' },
    { name: 'ØB', type: 'DIAMETER' },
    { name: 'ØC', type: 'DIAMETER' },
    { name: 'ØD', type: 'DIAMETER' },
    { name: 'ØE', type: 'DIAMETER' },
    { name: 'ØF', type: 'DIAMETER' },
    { name: 'PCD', type: 'LENGTH' },
    { name: 'OD', type: 'DIAMETER' },
    { name: 'TL', type: 'LENGTH' },
    { name: 'H1', type: 'LENGTH' },
    { name: 'H', type: 'LENGTH' },
    { name: 'R', type: 'RADIUS' },
    { name: 'a°', type: 'ANGLE' },
  ]

  for (const label of KNOWN_DIM_LABELS) {
    // May appear multiple times at different positions (e.g. in detail views)
    const labelItems = drawingItems.filter(i => i.str === label.name)
    if (labelItems.length === 0) continue

    // Use first occurrence to determine tolerance
    const firstOccurrence = labelItems[0]

    // Find tolerance annotations near this label (within 60px horizontally, 15px vertically)
    const nearbyItems = drawingItems.filter(i =>
      Math.abs(i.y - firstOccurrence.y) < 15 &&
      Math.abs(i.x - firstOccurrence.x) < 80 &&
      i.str !== label.name
    )

    let tolerancePlus: string | undefined
    let toleranceMinus: string | undefined

    for (const ni of nearbyItems) {
      const s = ni.str
      if (/^±\d/.test(s)) {
        const v = s.replace('±', '')
        tolerancePlus = `+${v}`
        toleranceMinus = `-${v}`
      } else if (/^-\d/.test(s) && parseFloat(s) < 0) {
        toleranceMinus = s
      } else if (/^\+\d/.test(s)) {
        tolerancePlus = s
      }
    }

    const nearestBalloon = findNearestBalloon(firstOccurrence, drawingItems, 50)

    // Avoid exact duplicate entries
    if (!dimensions.find(d => d.dimensionName === label.name && d.dimensionType === label.type)) {
      dimensions.push({
        balloonNo: nearestBalloon,
        dimensionName: label.name,
        dimensionType: label.type,
        unit: label.type === 'ANGLE' ? '°' : 'mm',
        tolerancePlus,
        toleranceMinus,
      })
    }
  }

  // ── 4. Dynamic Ø labels (e.g. Ø32, Ø10.5) ─────────────────────────────────
  // Handles cases where diameter value is embedded in the label
  const diamValuePattern = /^Ø(\d+(?:\.\d+)?)([hHgGfFeEkKnNpPrRsStTuUvVxXzZ]\d+)?$/
  for (const item of drawingItems) {
    if (diamValuePattern.test(item.str) && !KNOWN_DIM_LABELS.find(l => l.name === item.str)) {
      const m = item.str.match(diamValuePattern)!
      const nominal = m[1]
      const fit = m[2]  // ISO fit code like h6, H7

      const nearestBalloon = findNearestBalloon(item, drawingItems, 40)

      // Find nearby tolerance
      const near = drawingItems.filter(i =>
        Math.abs(i.y - item.y) < 15 && Math.abs(i.x - item.x) < 60 && i.str !== item.str
      )
      let tPlus: string | undefined, tMinus: string | undefined
      for (const ni of near) {
        if (/^±\d/.test(ni.str)) { tPlus = '+' + ni.str.slice(1); tMinus = '-' + ni.str.slice(1) }
        else if (/^-\d/.test(ni.str)) tMinus = ni.str
        else if (/^\+\d/.test(ni.str)) tPlus = ni.str
      }

      dimensions.push({
        balloonNo: nearestBalloon,
        dimensionName: item.str,
        dimensionType: 'DIAMETER',
        nominalValue: nominal,
        tolerancePlus: tPlus,
        toleranceMinus: tMinus,
        unit: 'mm',
        notes: fit ? `ISO fit: ${fit}` : undefined,
      })
    }
  }

  // ── 5. Radius labels (R1.5, R2, etc.) ─────────────────────────────────────
  const radiusPattern = /^R(\d+(?:\.\d+)?)$/
  for (const item of drawingItems) {
    if (radiusPattern.test(item.str)) {
      const m = item.str.match(radiusPattern)!
      const nearestBalloon = findNearestBalloon(item, drawingItems, 40)
      // Avoid double-adding plain "R" label from KNOWN_DIM_LABELS
      if (item.str !== 'R') {
        dimensions.push({
          balloonNo: nearestBalloon,
          dimensionName: item.str,
          dimensionType: 'RADIUS',
          nominalValue: m[1],
          unit: 'mm',
        })
      }
    }
  }

  // ── 6. K min., T min., No. of Holes ───────────────────────────────────────
  for (const item of drawingItems) {
    if (/^K\s*min\.?$/i.test(item.str)) {
      dimensions.push({ dimensionName: 'K (Min)', dimensionType: 'LENGTH', unit: 'mm' })
    } else if (/^Tmin\.?$/i.test(item.str) || /^T\s*min\.?$/i.test(item.str)) {
      dimensions.push({ dimensionName: 'T (Min)', dimensionType: 'LENGTH', unit: 'mm' })
    } else if (/^No\.?\s*of\s*Holes?$/i.test(item.str)) {
      // Find nearby LxØd text for drill spec
      const lxd = drawingItems.find(i => /^LxØd$/i.test(i.str))
      dimensions.push({
        dimensionName: 'No. of Holes (L×Ød)',
        dimensionType: 'THREAD',
        unit: 'mm',
        notes: lxd ? 'Format: Length × Diameter' : undefined,
      })
    }
  }

  // ── 7. Angle annotations ──────────────────────────────────────────────────
  const anglePattern = /^(\d+(?:\.\d+)?)\s*°$/
  for (const item of drawingItems) {
    const m = item.str.match(anglePattern)
    if (m) {
      const val = m[1]
      // 90° is a reference angle (commonly repeated), still add it as a dimension
      const nearestBalloon = findNearestBalloon(item, drawingItems, 40)
      if (!dimensions.find(d => d.dimensionType === 'ANGLE' && d.nominalValue === val)) {
        dimensions.push({
          balloonNo: nearestBalloon,
          dimensionName: `${val}°`,
          dimensionType: 'ANGLE',
          nominalValue: val,
          unit: '°',
        })
      }
    }
  }

  // ── 8. Thread annotations (M20×1.5, G1/4", etc.) ─────────────────────────
  const threadPattern = /^(M\d+(?:×\d+(?:\.\d+)?)?(?:-\dH)?|G\d+\/\d+"?|UNC|NPT)$/i
  for (const item of drawingItems) {
    if (threadPattern.test(item.str)) {
      const nearestBalloon = findNearestBalloon(item, drawingItems, 40)
      dimensions.push({
        balloonNo: nearestBalloon,
        dimensionName: item.str,
        dimensionType: 'THREAD',
        nominalValue: item.str,
        unit: 'mm',
      })
    }
  }

  return { dimensions, balloonNumbers }
}

// ─── Notes parser ─────────────────────────────────────────────────────────────

function parseNotes(items: RawTextItem[]): string[] {
  const notes: string[] = []

  // "*Note" style notes
  for (const item of items) {
    if (/^\*Note/i.test(item.str) && item.str.length > 7) {
      notes.push(item.str)
    }
  }

  // Multi-line *Note A continuation (text items that follow with matching X)
  const noteAItem = items.find(i => i.str === '*Note A')
  if (noteAItem) {
    const continuations = items
      .filter(i =>
        i.y > noteAItem.y + 5 && i.y < noteAItem.y + 60 &&
        Math.abs(i.x - noteAItem.x) < 200 &&
        i.str !== '*Note A' && i.str.length > 10
      )
      .sort((a, b) => a.y - b.y)
    for (const c of continuations) notes.push(c.str)
  }

  // "N.B." general note
  const nbItem = items.find(i => /^N\.B\./i.test(i.str))
  if (nbItem) notes.push(nbItem.str)

  // Numbered notes in the Specs / Notes block (look for "All dimensions are in mm" pattern)
  for (const item of items) {
    if (
      /^All\s+dimension/i.test(item.str) ||
      /^Flange\s+Dimensions/i.test(item.str) ||
      /^Body\s+Material/i.test(item.str) ||
      /^Tolerances?:/i.test(item.str) ||
      /^Surface\s+Finish/i.test(item.str) ||
      /^Heat\s+Treatment/i.test(item.str)
    ) {
      notes.push(item.str)
    }
  }

  return [...new Set(notes)].filter(n => n.length > 4)
}

// ─── General tolerance extractor ─────────────────────────────────────────────

function extractGeneralTolerance(items: RawTextItem[]): string | undefined {
  const tolItem = items.find(i =>
    /general.{0,20}toler/i.test(i.str) ||
    /iso\s*2768/i.test(i.str) ||
    /^±\d+\.\d+\s+unless/i.test(i.str)
  )
  return tolItem?.str
}

// ─── Helper: find nearest balloon number to a text item ──────────────────────

function findNearestBalloon(
  target: RawTextItem,
  all: RawTextItem[],
  maxDist: number,
): string | undefined {
  let nearest: RawTextItem | undefined
  let nearestDist = Infinity

  for (const item of all) {
    if (!/^\d{1,2}$/.test(item.str)) continue
    const n = parseInt(item.str, 10)
    if (n < 1 || n > 99) continue

    const dist = Math.sqrt(
      Math.pow(item.x - target.x, 2) + Math.pow(item.y - target.y, 2)
    )
    if (dist < nearestDist && dist <= maxDist) {
      nearestDist = dist
      nearest = item
    }
  }

  return nearest?.str
}
