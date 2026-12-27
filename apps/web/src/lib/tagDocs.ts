// Lot and batch tags, printed on A4: six coloured tags a page (2 across, 3 down), laid out like the shop's sheet
// (form F QA 05): the hole circle, company logo, title and form number, the field rows, Inspected by / Approved by.
// A tag is filled from the item, the lot and the batch; what is not known stays an empty box to write in by hand.
import { esc } from '@/lib/qualityDocs'
import type { TagCompany, TagItem, TagBatch, TagQuality, TagProcess } from '@/lib/api/tags'

export type TagKey = 'raw' | 'finish' | 'inprocess' | 'ok' | 'rework' | 'rejection'

/** What a tag can show; a missing value prints as an empty box */
export interface TagValues {
  productName?: string | null; materialGrade?: string | null; idSize?: string | null; poNo?: string | null
  orderQty?: number | string | null; totalQty?: number | string | null; drawingNo?: string | null; revision?: string | null
  /** Our part code (the item code) and the customer's part number */
  partCode?: string | null; customerPartNo?: string | null
  batchNo?: string | null; batchQty?: number | string | null; lotNo?: string | null; lotQty?: number | string | null
  rejectionReason?: string | null; reworkReason?: string | null; ncrNos?: string | null
  /** Material heat / supplier lot, and where the batch is on the shop floor */
  heatNo?: string | null; operation?: string | null; finishedQty?: number | string | null
  machineName?: string | null; operatorName?: string | null; previousProcess?: string | null; nextProcess?: string | null
}

type Field = keyof TagValues | null
/** [label, what it shows, 'tall' for a box of several lines] */
type Cell = [string, Field, 'tall'?]
interface TagType {
  title: string
  /** Page colours: the tag's fill and its text */
  fill: string; ink: string
  /** Rows of label / value cells; cells of one row sit side by side */
  rows: Cell[][]
}

export const FORM_NO = 'F QA 05 (00/10.03.2025)'

const IDS: Cell[][] = [[['Part Code', 'partCode'], ['Cust. Part No.', 'customerPartNo']]]
const BATCH: Cell[][] = [[['Batch No.', 'batchNo'], ['Batch Qty.', 'batchQty']]]

export const TAG_TYPES: Record<TagKey, TagType> = {
  finish: {
    title: 'Finish Machining Parts', fill: '#00b050', ink: '#000000',
    rows: [
      [['Product Name', 'productName']], ...BATCH, ...IDS, [['DRG NO.', 'drawingNo'], ['REV. NO.', 'revision']], [['PO No.', 'poNo'], ['Order Qty.', 'orderQty']],
      [['Material Grade', 'materialGrade'], ['Heat No.', 'heatNo']], [['Material ID Size', 'idSize'], ['Parting TL Size', null]],
      [['Operation', 'operation'], ['Finished Qty.', 'finishedQty']], [['Machine', 'machineName'], ['Operator', 'operatorName']], [['Date', null]],
    ],
  },
  inprocess: {
    title: 'Inprocess Inspection Status', fill: '#ffffff', ink: '#000000',
    rows: [
      [['Product Name', 'productName']], ...BATCH, ...IDS, [['Material Grade', 'materialGrade'], ['Order Qty.', 'orderQty']], [['PO No.', 'poNo'], ['Total Qty.', 'totalQty']],
      [['Previous Process', 'previousProcess'], ['DRG NO.', 'drawingNo']], [['Next Process', 'nextProcess'], ['REV. NO.', 'revision']], [['Date', null]],
    ],
  },
  raw: {
    title: 'Raw Material & Casting OK Parts', fill: '#e36c09', ink: '#000000',
    rows: [
      [['Lot No.', 'lotNo'], ['Lot Qty.', 'lotQty']], ...IDS, [['PO No.', 'poNo'], ['Order Qty.', 'orderQty']], [['Material Grade', 'materialGrade'], ['Heat No.', 'heatNo']],
      [['Material ID Size', 'idSize'], ['Parting TL Size', null]], [['Date', null]],
    ],
  },
  ok: {
    title: 'Ok Parts/Ready To Dispatch', fill: '#1f3864', ink: '#ffffff',
    rows: [
      [['Product Name', 'productName']], ...BATCH, ...IDS, [['Material Grade', 'materialGrade']], [['PO No.', 'poNo'], ['Total Qty.', 'totalQty']],
      [['DRG NO.', 'drawingNo'], ['REV. NO.', 'revision']], [['Size', null]], [['Date', null]],
    ],
  },
  rework: {
    title: 'Rework', fill: '#ffff00', ink: '#000000',
    rows: [
      [['Product Name', 'productName']], ...BATCH, ...IDS, [['Material Grade', 'materialGrade']], [['PO No.', 'poNo'], ['Total Qty.', 'totalQty']],
      [['Rework Reason', 'reworkReason', 'tall']], [['NCR No.', 'ncrNos']], [['Date', null]],
    ],
  },
  rejection: {
    title: 'Rejection', fill: '#c00000', ink: '#ffffff',
    rows: [
      [['Product Name', 'productName']], ...BATCH, ...IDS, [['Material Grade', 'materialGrade']], [['PO No.', 'poNo'], ['Total Qty.', 'totalQty']],
      [['Rejection Reason', 'rejectionReason', 'tall']], [['NCR No.', 'ncrNos']], [['Date', null]],
    ],
  },
}
/** The order of a full sheet: as on the shop's sheet */
export const ALL_TAGS: TagKey[] = ['finish', 'inprocess', 'raw', 'ok', 'rework', 'rejection']
export const TAG_LABEL: Record<TagKey, string> = {
  raw: 'Raw material & casting OK', finish: 'Finish machining', inprocess: 'In-process inspection',
  ok: 'OK / ready to dispatch', rework: 'Rework', rejection: 'Rejection',
}

const show = (v: unknown) => (v == null || v === '' ? '' : esc(v).replace(/\n/g, '<br>'))

/** One tag */
export function tagHtml(key: TagKey, company: TagCompany | null | undefined, v: TagValues = {}) {
  const t = TAG_TYPES[key]
  const logo = company?.logoUrl ? `<img src="${esc(company.logoUrl)}" alt="">` : `<b>${esc(company?.name ?? '')}</b>`
  const rows = t.rows.map(cells => `<tr>${cells.map(([label, f, tall]) =>
    `<th>${esc(label)} :</th><td${cells.length === 1 ? ' colspan="3"' : ''}${tall ? ' class="tall"' : ''}>${f ? show(v[f]) : ''}</td>`).join('')}</tr>`).join('')
  return `<div class="tag" style="background:${t.fill};color:${t.ink}">
    <table class="hd"><tr><td class="hole"><i></i></td><td class="logo">${logo}</td><td class="ttl"><b>${esc(t.title)}</b><span>${esc(company?.formNo || FORM_NO)}</span></td></tr></table>
    <table class="rows"><colgroup><col style="width:26%"><col style="width:24%"><col style="width:26%"><col style="width:24%"></colgroup>${rows}<tr class="sign"><th colspan="2">Inspected by :</th><th colspan="2">Approved by :</th></tr></table></div>`
}

const CSS = `
@page{size:A4 portrait;margin:8mm}
*{box-sizing:border-box}
body{margin:0;font-family:'Times New Roman',serif;font-size:11px}
.sheet{display:grid;grid-template-columns:92mm 92mm;grid-auto-rows:88mm;gap:3mm 6mm;justify-content:center;page-break-after:always;padding-top:4mm;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.sheet:last-child{page-break-after:auto}
.tag{border:3px double #000;overflow:hidden;display:flex;flex-direction:column}
.tag table{border-collapse:collapse;width:100%}
.tag th,.tag td{border:1px solid #000;padding:1px 4px;text-align:left;font-weight:bold;height:6mm;line-height:1.15}
.tag td.tall{height:14mm;vertical-align:top;font-size:10px}
.tag td{font-weight:normal}
.tag .hd td{height:12mm;padding:0}
.hole{width:11mm;text-align:center}
.hole i{display:inline-block;width:6mm;height:6mm;border:2px solid #000;border-radius:50%;background:#fff}
.logo{width:20mm;background:#fff;text-align:center}.logo img{max-width:19mm;max-height:11mm}.logo b{font-size:8px;color:#000}
.tag td.ttl{text-align:center}.tag td.logo,.tag td.hole{text-align:center}.ttl b{display:block;font-size:11px}.ttl span{display:block;font-size:10px;font-weight:bold;border-top:1px solid #000;margin-top:2px;padding-top:2px}
.rows{flex:1;table-layout:fixed}
.rows th{white-space:nowrap;font-size:10px;overflow:hidden}
.rows td{overflow:hidden;word-break:break-word}
.rows tr.sign th{height:7mm;width:50%}
.rows tr{vertical-align:middle}
@media screen{body{background:#eee;padding:12px}.sheet{background:#fff;margin:0 auto 14px;width:210mm;min-height:297mm;padding:8mm 8mm}}`

/** Tags on A4 sheets, six a page, opened to print / save as PDF */
export function tagSheetsDocument(title: string, tags: string[]) {
  const pages: string[] = []
  for (let i = 0; i < tags.length; i += 6) pages.push(`<div class="sheet">${tags.slice(i, i + 6).join('')}</div>`)
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>
  ${pages.join('')}<script>window.onload=()=>window.print()</script></body></html>`
}

const lines = (xs: string[]) => (xs.length ? xs.join('\n') : null)
const reasonLines = (xs: { reason: string; qty: number }[]) => xs.map(r => `${r.reason} – ${r.qty}`)

/** The values a tag takes from an item (and a lot / a batch when there is one) */
export function tagValues(item: TagItem | null, o: { batch?: TagBatch | null; lotQty?: number | null; lot?: { lotNo: string; qtyReceived: number } | null } = {}): TagValues {
  return {
    productName: item?.name ?? null, materialGrade: item?.materialGrade ?? null,
    idSize: item?.idSize != null ? `${item.idSize} mm` : null,
    partCode: item?.code ?? null, customerPartNo: item?.customerPartNo ?? null,
    poNo: o.batch?.poNo ?? null,
    batchNo: o.batch?.woNo ?? null, batchQty: o.batch ? o.batch.qty : null,
    orderQty: o.batch ? (o.batch.orderQty ?? o.batch.qty) : null,
    totalQty: o.batch ? o.batch.qty : null,
    lotNo: o.lot?.lotNo ?? null, lotQty: o.lot ? o.lot.qtyReceived : o.lotQty ?? null,
    drawingNo: item?.drawingNo ?? null, revision: item?.revision ?? null,
  }
}

/** The raw material tag of a lot (with the batch's PO and quantities when printed from a batch) */
export function rawTag(company: TagCompany | null, item: TagItem, lot: { lotNo: string; qtyReceived: number; heatNo?: string | null } | null, batch?: TagBatch | null) {
  const v = tagValues(item, { batch, lot })
  return tagHtml('raw', company, { ...v, heatNo: lot?.heatNo ?? null, totalQty: null, batchNo: null, batchQty: null })
}

/**
 * The five tags of a batch. OK shows the good pieces; Rework and Rejection show their quantities and the reasons the
 * shop recorded (pieces, reject log, NCRs) and what customers sent back after dispatch.
 */
export function batchTags(key: TagKey, company: TagCompany | null, item: TagItem, batch: TagBatch, quality?: TagQuality | null, process?: TagProcess | null, heatNo?: string | null) {
  const v: TagValues = { ...tagValues(item, { batch }), heatNo: heatNo ?? null }
  if (key === 'finish') {
    v.operation = process?.operation ?? null; v.machineName = process?.machine ?? null; v.operatorName = process?.operator ?? null
    v.finishedQty = process?.finishedQty || batch.qtyCompleted || null
  }
  if (key === 'inprocess') { v.previousProcess = process?.previous ?? null; v.nextProcess = process?.next ?? null }
  if (key === 'ok') v.totalQty = batch.qtyCompleted || batch.qty
  if (key === 'rework') {
    const back = (quality?.returns ?? []).filter(r => r.rework > 0)
    const qty = (quality?.rework ?? []).reduce((s, r) => s + r.qty, 0) + back.reduce((s, r) => s + r.rework, 0)
    v.totalQty = qty || null
    v.reworkReason = lines([...reasonLines(quality?.rework ?? []), ...back.map(r => `Customer return ${r.returnNo}${r.customerRef ? ` (${r.customerRef})` : ''}${r.reason ? `: ${r.reason}` : ''} – ${r.rework}`)])
    v.ncrNos = quality?.ncrNos.join(', ') || null
  }
  if (key === 'rejection') {
    const back = (quality?.returns ?? []).filter(r => r.scrap > 0)
    const qty = batch.qtyRejected || (quality?.rejection ?? []).reduce((s, r) => s + r.qty, 0)
    v.totalQty = qty + back.reduce((s, r) => s + r.scrap, 0) || null
    v.rejectionReason = lines([...reasonLines(quality?.rejection ?? []), ...back.map(r => `Customer return ${r.returnNo}${r.customerRef ? ` (${r.customerRef})` : ''}${r.reason ? `: ${r.reason}` : ''} – ${r.scrap}`)])
    v.ncrNos = quality?.ncrNos.join(', ') || null
  }
  return tagHtml(key, company, v)
}

/** One tag on its own, to show on screen (no print dialog) */
export function tagPreviewDocument(tag: string) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}body{background:#fff;padding:0}.sheet{display:block;width:92mm;min-height:0;margin:0;padding:0}</style></head><body><div class="sheet">${tag}</div></body></html>`
}
