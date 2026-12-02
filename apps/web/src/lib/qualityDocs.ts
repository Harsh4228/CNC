// Printable quality reports (print / "Save as PDF" from the browser), laid out like the shop's paper forms:
//   - SETTING APPROVAL REPORT (F QA 11), portrait: one setup — header, machine settings, product characteristics
//     with N observations, inspection / approval footer
//   - INPROCESS INSPECTION REPORT PIECE WISE (F QA 13), landscape: one setup — characteristics × pieces in blocks of
//     10, each block closed by a SIGN row
//   - FINAL INSPECTION REPORT, landscape: the work order — every drawing dimension × every piece, same layout
// Blank (to fill in by hand) or with the readings recorded (out of limits in red). Several reports share one
// document (a work order's pack); each keeps its own page orientation.
import { formatDateTime } from '@/lib/utils'

export const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

type Reading = { value: string; ng: boolean } | null

/** GET /production/work-orders/:id/inspection-sheet */
export interface InspectionSheet {
  kind: 'setting' | 'all' | 'final'
  header: {
    woNo: string; woDate?: string | null; woQty: number; lotNo: string | null; released: boolean; itemCode: string; itemName: string
    partNo: string; material: string; customer?: string; drawingNo: string | null; drawingRev?: string | null; dieNo?: string | null
    heatLot: string | null; setupNo?: number | null; operation: string; jcNo: string; machine: string | null; operator?: string | null
    /** Lots of the work order (several: the piece serials are the column heads) */
    lotCount?: number
  }
  machineSettings: { seqNo: number; tooling: string; rpm: string; feed: string; coolantRatio: string; checkPressure?: string; remarks: string }[]
  /** signedBy: the operator ID (employee code) who measured the piece */
  pieces: { no: number; serial: string; status: string | null; signedBy?: string | null }[]
  characteristics: { seqNo: number; characteristic: string; specification: string; upper: number | null; lower: number | null; instrument: string; values: Reading[] }[]
  warnings: string[]
}

/** A saved F-QA-11 report (GET /quality/setting-approvals/:id); null = a blank form */
export interface SettingApprovalDoc {
  approvalNo: string; date?: string; status: string
  itemCode?: string; itemName?: string; partNo?: string; material?: string; heatNo?: string; lotNo?: string
  machineCode?: string; machineName?: string; operatorName?: string
  remarks?: string; rejectionReason?: string
  inspectorApprovedAt?: string; qualityApprovedAt?: string; rejectedAt?: string
  inspectorName?: string | null; qualityName?: string | null; rejectedByName?: string | null
  machineParams: any[]; productParams: any[]
}

export const SETTING_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Pending',
  INSPECTOR_APPROVED: 'Inspector Approved',
  QUALITY_APPROVED: 'Quality Approved',
  REJECTED: 'Rejected',
}

/** Who / what prints: shown on every form */
export interface PrintContext { company: string; printedBy?: string | null }

/** Observation columns of a saved F-QA-11 report */
export const SA_OBS = 8
/** Observations on a blank setting approval form */
const BLANK_OBS = 5
/** Rows of the machine settings table on the form */
const MACHINE_ROWS = 16
/** At least this many characteristic rows, so a blank form has room to write */
const MIN_CHAR_ROWS = 10
/** Pieces per block of columns on a piece-wise report */
const PER_BLOCK = 10

const CSS = `
  @page{size:A4 landscape;margin:8mm}
  @page portrait{size:A4 portrait;margin:8mm}
  body{font-family:Arial,sans-serif;color:#000;margin:0;padding:10px}
  .part{break-after:page;page-break-after:always}.part:last-child{break-after:auto;page-break-after:auto}
  .portrait{page:portrait}
  table{width:100%;border-collapse:collapse}
  th,td{border:1px solid #000;padding:2px 4px;vertical-align:middle}
  th{font-weight:bold;text-align:center}
  .c{text-align:center}.ng{background:#fde2e2;color:#b00;font-weight:bold}
  .lb{font-weight:bold;font-size:0.92em;white-space:nowrap}
  .title td{border:1.5px solid #000}.title .co{font-weight:bold;font-size:13px;width:22%}
  .title .t{font-size:17px;font-weight:bold;text-align:center;letter-spacing:.3px}.title .f{width:16%;text-align:center;font-weight:bold}
  .sec{font-weight:bold;text-align:center;background:#f2f2f2}
  .box{display:inline-block;width:10px;height:10px;border:1px solid #000;vertical-align:-1px;margin:0 3px 0 10px}
  .warn{color:#8a5a00;font-size:9px;margin:3px 0}
  .note{font-size:9px}

  .fqa11{font-size:10px}.fqa11 td{height:15px}
  .pw{font-size:9.5px}.pw td{height:16px}
  .pw .grid-t{table-layout:fixed}.pw .grid-t td{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.pw .pc{width:5.2%;text-align:center}.pw .num td{font-weight:bold;text-align:center;background:#f7f7f7}
  .pw .sign td{height:20px}

  .cover{font-size:12px}.cover h1{font-size:20px;margin:0 0 4px}.cover .co{font-size:13px;font-weight:bold;color:#444}
  .cover table{margin-top:14px}.cover th,.cover td{border:1px solid #999;padding:5px 7px;text-align:left}
  .cover .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:6px 16px;margin-top:14px}.cover .lbl{font-size:9px;color:#777;text-transform:uppercase}.cover .val{font-weight:bold}
  .cover .warn{font-size:11px;margin-top:8px}
  @media print{body{padding:0}}`

/** One whole document out of parts; opens the print dialog */
export function qualityDocument(title: string, parts: string[]) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>
  ${parts.join('')}
  <script>window.onload=()=>window.print()</script></body></html>`
}

const fmtDate = (d?: string | null) => (d ? new Date(d).toLocaleDateString('en-GB').replace(/\//g, '-') : '')
const field = (label: string, value: unknown, colspan = 1) => `<td colspan="${colspan}"><span class="lb">${esc(label)}:</span> ${esc(value ?? '')}</td>`
const pad = <T,>(rows: T[], min: number, blank: (i: number) => T) => [...rows, ...Array.from({ length: Math.max(0, min - rows.length) }, (_, i) => blank(rows.length + i))]
const lim = (v: number | null | undefined) => (v == null ? '' : String(v))
const cell = (r: Reading | undefined) => `<td class="c${r?.ng ? ' ng' : ''}">${esc(r?.value ?? '')}</td>`

/** "T1 CODE — Name (INSERT GRADE)" → tooling + insert type */
const splitInsert = (tooling: string) => {
  const m = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(tooling ?? '')
  return m ? { tooling: m[1], insert: m[2] } : { tooling: tooling ?? '', insert: '' }
}

// ── F QA 11 — setting approval ───────────────────────────────────────────────

interface Fqa11 {
  header: {
    part: string; date: string; drgNo: string; revNo: string; dieNo: string; material: string; batch: string
    machine: string; setter: string; setup: string; operator: string; inspector: string; woNo: string
  }
  machines: { tooling: string; insert: string; rpm: string; feed: string; coolant: string; chuck: string; remarks: string }[]
  chars: { characteristic: string; specification: string; upper: string; lower: string; instrument: string; values: Reading[] }[]
  obs: number
  status?: string; remarks?: string
  inspector?: { name?: string | null; at?: string | null }; quality?: { name?: string | null; at?: string | null }
}

function fqa11(d: Fqa11, ctx: PrintContext) {
  const h = d.header
  const machines = pad(d.machines, MACHINE_ROWS, () => ({ tooling: '', insert: '', rpm: '', feed: '', coolant: '', chuck: '', remarks: '' }))
  const chars = pad(d.chars, MIN_CHAR_ROWS, () => ({ characteristic: '', specification: '', upper: '', lower: '', instrument: '', values: [] as Reading[] }))
  const box = (label: string, on = false) => `<span class="box"${on ? ' style="background:#000"' : ''}></span>${label}`
  const status = d.status ?? ''
  return `<section class="part portrait fqa11">
  <table class="title"><tr><td class="co">${esc(ctx.company)}</td><td class="t">SETTING APPROVAL REPORT</td><td class="f">F QA 11</td></tr></table>
  <table>
    <tr>${field('PART NO/NAME', h.part, 3)}${field('DATE', h.date)}${field('SHIFT/DAY', '')}</tr>
    <tr>${field('DRG.NO', h.drgNo)}${field('REV NO', h.revNo)}${field('DIE NO', h.dieNo)}${field('MATERIAL', h.material, 2)}</tr>
    <tr>${field('BATCH NO/QTY', h.batch, 3)}${field('SETTING TIME', '', 2)}</tr>
    <tr>${field('MACHINE NAME/NO', h.machine, 3)}${field('CYCLE TIME', '', 2)}</tr>
    <tr>${field('SETTER NAME', h.setter, 3)}${field('SET UP', h.setup, 2)}</tr>
    <tr>${field('OPERATOR NAME', h.operator, 3)}${field('FIXTURE NO', '', 2)}</tr>
    <tr>${field('INSPECTOR NAME', h.inspector, 3)}${field('W.O. NO', h.woNo, 2)}</tr>
  </table>
  <table>
    <tr><td colspan="8" class="sec">MACHINE SETTING PARAMETER/PROCESS CHARACTERISTICS</td></tr>
    <tr><th style="width:5%">Sr. No.</th><th style="width:22%">TOOLING</th><th style="width:13%">INSERT TYP</th><th style="width:8%">RPM</th><th style="width:9%">FEED</th><th style="width:11%">COOLANT RATIO</th><th style="width:13%">CHUCK PRESSURE</th><th>Remarks</th></tr>
    ${machines.map((m, i) => `<tr><td class="c">${i + 1}</td><td>${esc(m.tooling)}</td><td>${esc(m.insert)}</td><td class="c">${esc(m.rpm)}</td><td class="c">${esc(m.feed)}</td><td class="c">${esc(m.coolant)}</td><td class="c">${esc(m.chuck)}</td><td>${esc(m.remarks)}</td></tr>`).join('')}
    <tr><td colspan="3"><span class="lb">Inspected By:</span> ${esc(d.inspector?.name ?? '')}</td><td colspan="2"><span class="lb">Date:</span> ${esc(d.inspector?.at ? fmtDate(d.inspector.at) : '')}</td><td><span class="lb">Time:</span></td><td colspan="2">${box('OK')}${box('Not OK')}</td></tr>
  </table>
  <table>
    <tr><td colspan="${6 + d.obs}" class="sec">PRODUCT PARAMETER/PRODUCT CHARACTERISTICS</td></tr>
    <tr><th rowspan="2" style="width:5%">Sr. No.</th><th rowspan="2" style="width:17%">PRODUCT CHARACTERISTICS</th><th rowspan="2" style="width:13%">PRODUCT SPECIFICATION</th><th colspan="2">TOLERANCE IN MM</th><th rowspan="2" style="width:11%">INSTRUMENT</th><th colspan="${d.obs}">OBSERVATION</th></tr>
    <tr><th style="width:7%">UPPER</th><th style="width:7%">LOWER</th>${Array.from({ length: d.obs }, (_, j) => `<th>${j + 1}</th>`).join('')}</tr>
    ${chars.map((c, i) => `<tr><td class="c">${c.characteristic ? i + 1 : ''}</td><td>${esc(c.characteristic)}</td><td class="c">${esc(c.specification)}</td><td class="c">${esc(c.upper)}</td><td class="c">${esc(c.lower)}</td><td class="c">${esc(c.instrument)}</td>${
      Array.from({ length: d.obs }, (_, j) => cell(c.values[j])).join('')}</tr>`).join('')}
  </table>
  <table>
    <tr><td colspan="2"><span class="lb">Inspected By (Inspector):</span> ${esc(d.inspector?.name ?? '')}</td><td><span class="lb">Date:</span> ${esc(d.inspector?.at ? fmtDate(d.inspector.at) : '')}</td><td><span class="lb">Time:</span></td></tr>
    <tr><td colspan="3"><span class="lb">STATUS:</span>${box('Approved', status === 'QUALITY_APPROVED' || status === 'INSPECTOR_APPROVED')}${box('Not Approved', status === 'REJECTED')}${box('Resetting')}</td><td class="c"><span class="lb">PRINTED BY:</span> ${esc(ctx.printedBy ?? '')}</td></tr>
    <tr><td colspan="4"><span class="lb">Approved By:- Quality Incharge</span> ${esc(d.quality?.name ?? '')}${d.quality?.at ? ` · ${esc(formatDateTime(d.quality.at))}` : ''}</td></tr>
    ${d.remarks ? `<tr><td colspan="4"><span class="lb">Remarks:</span> ${esc(d.remarks)}</td></tr>` : ''}
    <tr><td colspan="4" class="note">Note: All the set up pieces which are verified OK to be retained at the workstation clearly identified as "set up OK pieces" till the next set up.</td></tr>
  </table>
  </section>`
}

/** Setting approval of one setup of a work order (blank, or with the trial pieces' readings) */
export function setupApprovalPart(s: InspectionSheet, ctx: PrintContext, blank = false) {
  const h = s.header
  return fqa11({
    header: {
      part: [h.partNo || h.itemCode, h.itemName].filter(Boolean).join(' / '), date: blank ? '' : fmtDate(new Date().toISOString()),
      drgNo: h.drawingNo ?? '', revNo: h.drawingRev ?? '', dieNo: h.dieNo ?? '', material: h.material,
      batch: [h.lotNo, h.woQty].filter((v) => v != null && v !== '').join(' / '), machine: h.machine ?? '', setter: '',
      setup: h.setupNo ? `${h.setupNo} SET UP — ${h.operation}` : h.operation, operator: blank ? '' : h.operator ?? '', inspector: '', woNo: h.woNo,
    },
    machines: s.machineSettings.map((m) => ({ ...splitInsert(m.tooling), rpm: m.rpm, feed: m.feed, coolant: m.coolantRatio, chuck: m.checkPressure ?? '', remarks: m.remarks })),
    chars: s.characteristics.map((c) => ({ characteristic: c.characteristic, specification: c.specification, upper: lim(c.upper), lower: lim(c.lower), instrument: c.instrument, values: blank ? [] : c.values })),
    obs: Math.max(s.pieces.length, 1),
  }, ctx)
}

/**
 * The F-QA-11 form from the setting approval screens: a saved report; (null) the empty form; or with `template` a
 * form prefilled from a routing step (item, tooling, characteristics and limits) left to fill in by hand.
 */
export function settingApprovalPart(sa: SettingApprovalDoc | null, template = false, ctx: PrintContext = { company: '' }) {
  const filled = !!sa && !template
  return fqa11({
    header: {
      part: [sa?.partNo || sa?.itemCode, sa?.itemName].filter(Boolean).join(' / '), date: filled ? fmtDate(sa!.date) : '',
      drgNo: '', revNo: '', dieNo: '', material: sa?.material ?? '', batch: [sa?.lotNo, sa?.heatNo].filter(Boolean).join(' / '),
      machine: filled ? sa!.machineCode || sa!.machineName || '' : '', setter: '', setup: '', operator: filled ? sa!.operatorName ?? '' : '',
      inspector: filled ? sa!.inspectorName ?? '' : '', woNo: filled ? sa!.approvalNo : '',
    },
    machines: (sa?.machineParams ?? []).map((m) => ({ ...splitInsert(m.tooling), rpm: m.rpm ?? '', feed: m.feed ?? '', coolant: m.coolantRatio ?? '', chuck: m.checkPressure ?? '', remarks: m.remarks ?? '' })),
    chars: (sa?.productParams ?? []).map((p) => ({
      characteristic: p.productCharacteristic ?? '', specification: p.productSpecification ?? '', upper: lim(p.toleranceUpperMm), lower: lim(p.toleranceLowerMm),
      instrument: p.instrument ?? '',
      values: filled ? Array.from({ length: SA_OBS }, (_, j) => (p.observations?.[j] == null ? null : { value: String(p.observations[j]), ng: p.observationResults?.[j] === 'NG' })) : [],
    })),
    obs: filled ? SA_OBS : BLANK_OBS,
    status: filled ? sa!.status : undefined,
    remarks: filled ? [sa!.remarks, sa!.rejectionReason ? `Rejected${sa!.rejectedByName ? ` by ${sa!.rejectedByName}` : ''}: ${sa!.rejectionReason}` : ''].filter(Boolean).join(' · ') : undefined,
    inspector: filled ? { name: sa!.inspectorName, at: sa!.inspectorApprovedAt } : undefined,
    quality: filled ? { name: sa!.qualityName, at: sa!.qualityApprovedAt } : undefined,
  }, ctx)
}

// ── F QA 13 / final inspection — piece wise ──────────────────────────────────

/** Table rows that fit one landscape page (piece-number row + characteristics + SIGN row per block) */
const ROWS_PER_PAGE = 26

/**
 * In-process (one setup) or final (whole work order) inspection, piece wise in blocks of 10 pieces. Long reports go
 * over several pages: every page repeats the title, the header and the column heads; a block of 10 pieces is never
 * split, unless the dimensions alone are more than a page (then they continue on the next page); remarks and
 * signatures close the last page. Several lots: the columns show the piece serials (piece numbers repeat per lot).
 */
/** The first n pieces of a sheet (a final inspection report on a sample, e.g. the first 10) */
export function firstPieces(s: InspectionSheet, n: number): InspectionSheet {
  if (!(n > 0) || n >= s.pieces.length) return s
  return { ...s, pieces: s.pieces.slice(0, n), characteristics: s.characteristics.map((c) => ({ ...c, values: c.values.slice(0, n) })) }
}

export function pieceWisePart(s: InspectionSheet, ctx: PrintContext, blank = false) {
  const h = s.header
  const final = s.kind === 'final'
  const title = final ? 'FINAL INSPECTION REPORT' : 'INPROCESS INSPECTION REPORT PIECE WISE'
  const pieces: InspectionSheet['pieces'] = s.pieces.length ? s.pieces : Array.from({ length: PER_BLOCK }, (_, i) => ({ no: i + 1, serial: '', status: null }))
  const chars = s.characteristics.length ? s.characteristics
    : Array.from({ length: 6 }, (_, i) => ({ seqNo: i + 1, characteristic: '', specification: '', upper: null, lower: null, instrument: '', values: [] as Reading[] }))
  // Several lots (piece numbers repeat): the serial is the column head
  const nos = pieces.map((p) => p.no)
  const bySerial = ((h as { lotCount?: number }).lotCount ?? 1) > 1 || new Set(nos).size !== nos.length

  // Pieces in blocks of 10; characteristics in chunks that fit a page
  const blocks: number[] = []
  for (let from = 0; from < pieces.length; from += PER_BLOCK) blocks.push(from)
  const charChunk = Math.max(1, ROWS_PER_PAGE - 2)
  const charParts: number[] = []
  for (let c = 0; c < chars.length; c += charChunk) charParts.push(c)
  const blockRows = (c0: number) => Math.min(charChunk, chars.length - c0) + 2

  // Pages: whole blocks while they fit (dimensions longer than a page: one block part per page)
  const pages: { from: number; c0: number }[][] = []
  for (const from of blocks) {
    for (const c0 of charParts) {
      const last = pages[pages.length - 1]
      const used = last ? last.reduce((n, x) => n + blockRows(x.c0), 0) : Infinity
      if (charParts.length === 1 && last && used + blockRows(c0) <= ROWS_PER_PAGE) last.push({ from, c0 })
      else pages.push([{ from, c0 }])
    }
  }

  const head = `<table>
    <tr>${field('Date', blank ? '' : fmtDate(new Date().toISOString()))}${field('Item Name/No', `${h.itemName} / ${h.partNo || h.itemCode}`, 2)}${field('Customer', h.customer ?? '')}${field('Operation', final ? 'FINAL INSPECTION' : [h.operation, h.machine].filter(Boolean).join(' · '))}</tr>
    <tr>${field('Batch No/Qty', [h.lotNo, h.woQty].filter((v) => v != null && v !== '').join(' / '))}${field('Die No', h.dieNo ?? '')}${field('Drawing No/Rev No', [h.drawingNo, h.drawingRev].filter(Boolean).join(' REV-'))}${field('W.O. No', h.woNo)}${final ? field('Material', h.material) : field('Setup', h.setupNo ? `${h.setupNo} SET UP` : '')}</tr>
  </table>`
  const thead = `<thead><tr><th rowspan="2" style="width:3.5%">Sr. No.</th><th rowspan="2" style="width:12%">Parameter</th><th rowspan="2" style="width:8%">Specification</th><th colspan="2">Tolerance</th><th rowspan="2" style="width:12%">Measuring Instruments</th><th rowspan="2" colspan="${PER_BLOCK}">${bySerial ? 'Piece serial' : 'Part no.'} &amp; Observation on sample</th></tr>
    <tr><th style="width:5%">Upper</th><th style="width:5%">Lower</th></tr></thead>`
  const block = (from: number, c0: number) => {
    const cols = pieces.slice(from, from + PER_BLOCK)
    const empty = PER_BLOCK - cols.length
    const label = (p: typeof pieces[number]) => bySerial && p.serial
      ? `<span style="font-size:7.5px">${esc(p.serial)}</span>`
      : `${esc(p.no)}${h.released && p.serial && p.serial !== String(p.no) ? `<div style="font-weight:normal;font-size:7px">${esc(p.serial)}</div>` : ''}`
    const numbers = `<tr class="num"><td colspan="6">${c0 > 0 ? `<span style="font-weight:normal;font-size:8px">continued — dimensions ${c0 + 1}–${Math.min(c0 + charChunk, chars.length)}</span>` : ''}</td>${cols.map((p) => `<td>${label(p)}</td>`).join('')}${'<td></td>'.repeat(empty)}</tr>`
    const rows = chars.slice(c0, c0 + charChunk).map((c, k) => {
      const i = c0 + k
      return `<tr><td class="c">${c.characteristic ? i + 1 : ''}</td><td>${esc(c.characteristic)}</td><td class="c">${esc(c.specification)}</td><td class="c">${esc(lim(c.upper))}</td><td class="c">${esc(lim(c.lower))}</td><td class="c">${esc(c.instrument)}</td>${
        cols.map((_, j) => cell(blank ? null : c.values[from + j])).join('')}${'<td></td>'.repeat(empty)}</tr>`
    }).join('')
    // SIGN: the operator ID of whoever measured the piece (blank on a blank form)
    const sign = `<tr class="sign"><td colspan="5"></td><td class="c lb">SIGN</td>${cols.map((p) => `<td class="c" style="font-size:7.5px">${blank ? '' : esc(p.signedBy ?? '')}</td>`).join('')}${'<td></td>'.repeat(empty)}</tr>`
    return `<tbody>${numbers}${rows}${sign}</tbody>`
  }
  const footer = `${s.warnings.map((w) => `<p class="warn">⚠ ${esc(w)}</p>`).join('')}
  <table style="margin-top:6px">
    <tr><td colspan="3" style="height:28px;vertical-align:top"><span class="lb">Remarks (If any):</span></td></tr>
    <tr><td style="width:40%"><span class="lb">Checked By:</span></td><td style="width:40%"><span class="lb">Reviewed By:</span></td><td><span class="lb">PRINTED BY:</span> ${esc(ctx.printedBy ?? '')}</td></tr>
  </table>`

  return pages.map((pg, n) => `<section class="part pw">
  <table class="title"><tr><td class="co">${esc(ctx.company)}</td><td class="t">${title}</td><td class="f">${final ? '' : 'F QA 13'}${pages.length > 1 ? `<div style="font-weight:normal;font-size:9px">Page ${n + 1} of ${pages.length}</div>` : ''}</td></tr></table>
  ${head}
  <table class="grid-t">${thead}${pg.map((x) => block(x.from, x.c0)).join('')}</table>
  ${n === pages.length - 1 ? footer : '<p class="note" style="text-align:right">continued on the next page →</p>'}
  </section>`).join('')
}

// ── Pack ─────────────────────────────────────────────────────────────────────

/** First page of a work order's pack: what it is and what follows */
export function coverPart(company: string, wo: { woNo: string; item: string; qty: number; lotNo?: string | null; status?: string }, contents: string[], notes: string[]) {
  return `<section class="part cover">
  <div class="co">${esc(company)}</div><h1>Work order documentation — ${esc(wo.woNo)}</h1>
  <div class="grid">${([['Work order', wo.woNo], ['Item', wo.item], ['Quantity', wo.qty], ['Lot no.', wo.lotNo ?? '—'], ['Status', wo.status ?? '—'], ['Printed', formatDateTime(new Date().toISOString())]] as [string, unknown][])
    .map(([l, v]) => `<div><div class="lbl">${esc(l)}</div><div class="val">${esc(v)}</div></div>`).join('')}</div>
  <table><thead><tr><th style="width:40px">#</th><th style="text-align:left">Document</th></tr></thead><tbody>${contents.map((c, i) => `<tr><td>${i + 1}</td><td>${esc(c)}</td></tr>`).join('')}</tbody></table>
  ${notes.map((n) => `<p class="warn">⚠ ${esc(n)}</p>`).join('')}</section>`
}

/**
 * Opens the print window on the click (a pop-up blocker allows that) and fills it when the HTML is ready.
 * Returns false when pop-ups are blocked.
 */
export async function printInNewWindow(build: () => Promise<string> | string): Promise<boolean> {
  const w = window.open('', '_blank')
  if (!w) return false
  w.document.write('<p style="font-family:Arial;padding:20px">Preparing the documents…</p>')
  try {
    const html = await build()
    w.document.open()
    w.document.write(html)
    w.document.close()
    return true
  } catch (e) {
    w.close()
    throw e
  }
}
