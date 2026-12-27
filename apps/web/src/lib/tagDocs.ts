// Lot and batch tags, printed on A4: six coloured tags a page (2 across, 3 down), laid out like the shop's sheet
// (form F QA 05): the hole circle, company logo, title and form number, the field rows, Inspected by / Approved by.
// A tag is filled from the item, the lot and the batch; what is not known stays an empty box to write in by hand.
import { esc } from '@/lib/qualityDocs'
import type { TagCompany, TagItem, TagBatch } from '@/lib/api/tags'

export type TagKey = 'raw' | 'finish' | 'inprocess' | 'ok' | 'rework' | 'rejection'

/** What a tag can show; a missing value prints as an empty box */
export interface TagValues {
  productName?: string | null; materialGrade?: string | null; idSize?: string | null; poNo?: string | null
  orderQty?: number | string | null; totalQty?: number | string | null; drawingNo?: string | null; revision?: string | null
}

type Field = keyof TagValues | null
interface TagType {
  title: string
  /** Page colours: the tag's fill and its text */
  fill: string; ink: string
  /** Rows of label / value cells; cells of one row sit side by side */
  rows: [string, Field][][]
}

export const FORM_NO = 'F QA 05 (00/10.03.2025)'

export const TAG_TYPES: Record<TagKey, TagType> = {
  finish: {
    title: 'Finish Machining Parts', fill: '#00b050', ink: '#000000',
    rows: [[['PO No.', 'poNo']], [['Order Qty.', 'orderQty']], [['Material Grade', 'materialGrade']], [['Material ID Size', 'idSize']], [['Parting TL Size', null]], [['Date', null]]],
  },
  inprocess: {
    title: 'Inprocess Inspection Status', fill: '#ffffff', ink: '#000000',
    rows: [
      [['Product Name', 'productName']], [['Material Grade', 'materialGrade'], ['Order Qty.', 'orderQty']], [['PO No.', 'poNo'], ['Total Qty.', 'totalQty']],
      [['Previous Process', null], ['DRG NO.', 'drawingNo']], [['Next Process', null], ['REV. NO.', 'revision']], [['Date', null]],
    ],
  },
  raw: {
    title: 'Raw Material & Casting OK Parts', fill: '#e36c09', ink: '#000000',
    rows: [[['PO No.', 'poNo']], [['Order Qty.', 'orderQty']], [['Material Grade', 'materialGrade']], [['Material ID Size', 'idSize']], [['Parting TL Size', null]], [['Date', null]]],
  },
  ok: {
    title: 'Ok Parts/Ready To Dispatch', fill: '#1f3864', ink: '#ffffff',
    rows: [
      [['Product Name', 'productName']], [['Material Grade', 'materialGrade']], [['PO No.', 'poNo'], ['Total Qty.', 'totalQty']],
      [['Rejection Reason', null]], [['Size', null]], [['Date', null]],
    ],
  },
  rework: {
    title: 'Rework', fill: '#ffff00', ink: '#000000',
    rows: [[['Product Name', 'productName']], [['Material Grade', 'materialGrade']], [['PO No.', 'poNo'], ['Total Qty.', 'totalQty']], [['Rework Reason', null]], [['Date', null]]],
  },
  rejection: {
    title: 'Rejection', fill: '#c00000', ink: '#ffffff',
    rows: [[['Product Name', 'productName']], [['Material Grade', 'materialGrade']], [['PO No.', 'poNo'], ['Total Qty.', 'totalQty']], [['Rework Reason', null]], [['Date', null]]],
  },
}
/** The order of a full sheet: as on the shop's sheet */
export const ALL_TAGS: TagKey[] = ['finish', 'inprocess', 'raw', 'ok', 'rework', 'rejection']
export const TAG_LABEL: Record<TagKey, string> = {
  raw: 'Raw material & casting OK', finish: 'Finish machining', inprocess: 'In-process inspection',
  ok: 'OK / ready to dispatch', rework: 'Rework', rejection: 'Rejection',
}

const show = (v: unknown) => (v == null || v === '' ? '' : esc(v))

/** One tag */
export function tagHtml(key: TagKey, company: TagCompany | null | undefined, v: TagValues = {}) {
  const t = TAG_TYPES[key]
  const logo = company?.logoUrl ? `<img src="${esc(company.logoUrl)}" alt="">` : `<b>${esc(company?.name ?? '')}</b>`
  const rows = t.rows.map(cells => `<tr>${cells.map(([label, f], i) =>
    `<th>${esc(label)} :</th><td${cells.length === 1 ? ' colspan="3"' : ''}>${f ? show(v[f]) : ''}</td>`).join('')}</tr>`).join('')
  return `<div class="tag" style="background:${t.fill};color:${t.ink}">
    <table class="hd"><tr><td class="hole"><i></i></td><td class="logo">${logo}</td><td class="ttl"><b>${esc(t.title)}</b><span>${esc(FORM_NO)}</span></td></tr></table>
    <table class="rows">${rows}<tr class="sign"><th colspan="2">Inspected by :</th><th colspan="2">Approved by :</th></tr></table></div>`
}

const CSS = `
@page{size:A4 portrait;margin:8mm}
*{box-sizing:border-box}
body{margin:0;font-family:'Times New Roman',serif;font-size:11px}
.sheet{display:grid;grid-template-columns:92mm 92mm;grid-auto-rows:62mm;gap:8mm 6mm;justify-content:center;page-break-after:always;padding-top:4mm;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.sheet:last-child{page-break-after:auto}
.tag{border:3px double #000;overflow:hidden;display:flex;flex-direction:column}
.tag table{border-collapse:collapse;width:100%}
.tag th,.tag td{border:1px solid #000;padding:2px 4px;text-align:left;font-weight:bold;height:6.4mm}
.tag td{font-weight:normal}
.tag .hd td{height:12mm;padding:0}
.hole{width:11mm;text-align:center}
.hole i{display:inline-block;width:6mm;height:6mm;border:2px solid #000;border-radius:50%;background:#fff}
.logo{width:20mm;background:#fff;text-align:center}.logo img{max-width:19mm;max-height:11mm}.logo b{font-size:8px;color:#000}
.tag td.ttl{text-align:center}.tag td.logo,.tag td.hole{text-align:center}.ttl b{display:block;font-size:11px}.ttl span{display:block;font-size:10px;font-weight:bold;border-top:1px solid #000;margin-top:2px;padding-top:2px}
.rows{flex:1}
.rows th{width:27mm;white-space:nowrap;font-size:10px}
.rows tr.sign th{height:7mm;width:50%}
@media screen{body{background:#eee;padding:12px}.sheet{background:#fff;margin:0 auto 14px;width:210mm;min-height:297mm;padding:8mm 8mm}}`

/** Tags on A4 sheets, six a page, opened to print / save as PDF */
export function tagSheetsDocument(title: string, tags: string[]) {
  const pages: string[] = []
  for (let i = 0; i < tags.length; i += 6) pages.push(`<div class="sheet">${tags.slice(i, i + 6).join('')}</div>`)
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>
  ${pages.join('')}<script>window.onload=()=>window.print()</script></body></html>`
}

/** The values a tag takes from an item (and a lot / a batch when there is one) */
export function tagValues(item: TagItem | null, o: { batch?: TagBatch | null; lotQty?: number | null } = {}): TagValues {
  return {
    productName: item?.name ?? null, materialGrade: item?.materialGrade ?? null,
    idSize: item?.idSize != null ? `${item.idSize} mm` : null,
    poNo: o.batch?.poNo ?? null,
    orderQty: o.batch ? o.batch.qty : o.lotQty ?? null,
    totalQty: o.batch ? o.batch.qty : null,
    drawingNo: item?.drawingNo ?? null, revision: item?.revision ?? null,
  }
}

/** The five tags of a batch: how many pieces each shows follows the batch (good pieces on OK, rejected on Rejection) */
export function batchTags(key: TagKey, company: TagCompany | null, item: TagItem, batch: TagBatch, lotQty?: number | null) {
  const v = tagValues(item, { batch, lotQty })
  if (key === 'ok') v.totalQty = batch.qtyCompleted || batch.qty
  if (key === 'rejection') v.totalQty = batch.qtyRejected || null
  if (key === 'rework') v.totalQty = null
  return tagHtml(key, company, v)
}

/** One tag on its own, to show on screen (no print dialog) */
export function tagPreviewDocument(tag: string) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}body{background:#fff;padding:0}.sheet{display:block;width:92mm;min-height:0;margin:0;padding:0}</style></head><body><div class="sheet">${tag}</div></body></html>`
}
