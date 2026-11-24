// Helpers of the drawing panel: limits, missing fields, table ranges, the printable process sheet.
import { errorText } from '@/lib/errors'

// ── Helpers ───────────────────────────────────────────────────────────────────

export const TYPE_COLORS: Record<string, string> = {
  DIAMETER: 'bg-blue-100 text-blue-800',
  RADIUS:   'bg-violet-100 text-violet-800',
  LENGTH:   'bg-green-100 text-green-800',
  ANGLE:    'bg-orange-100 text-orange-800',
  THREAD:   'bg-red-100 text-red-800',
  GDT:      'bg-pink-100 text-pink-800',
  DEPTH:    'bg-teal-100 text-teal-800',
  CHAMFER:  'bg-yellow-100 text-yellow-800',
  OTHER:    'bg-gray-100 text-gray-800',
}
export const DIMENSION_TYPES = Object.keys(TYPE_COLORS)

export const MACHINE_TYPES = [
  'VMC', 'HMC', 'VTL', 'LATHE', 'TURNING_CENTER', 'TURN_MILL', 'MILLING', 'BORING',
  'DRILLING', 'TAPPING', 'GRINDING', 'EDM', 'WIRE_CUT', 'SAWING', 'WELDING', 'INSPECTION', 'OTHER',
]

export const PART_TYPE_LABEL: Record<string, string> = {
  TURNED: 'Turned', PRISMATIC: 'Milled / prismatic', TURN_MILL: 'Turn-mill', CASTING: 'Casting', FORGING: 'Forging', SHEET_METAL: 'Sheet metal', OTHER: 'Other',
}

/** Limits are computed on the server (drawingNormalize.ts); MIN / MAX / REF have one or no limit. */
export function limitsOf(d: any): { ul: string | null; ll: string | null } {
  switch (d.limitType) {
    case 'REF': return { ul: 'REF', ll: 'REF' }
    case 'NOTE': return { ul: null, ll: null }
    case 'MIN': return { ul: null, ll: d.lowerLimit ? `≥ ${d.lowerLimit}` : null }
    case 'MAX': return { ul: d.upperLimit ? `≤ ${d.upperLimit}` : null, ll: null }
    default: return { ul: d.upperLimit ?? null, ll: d.lowerLimit ?? null }
  }
}

export const SOURCE_LABEL: Record<string, string> = { ISO286: 'ISO 286 fit', ISO2768: 'general tol. (ISO 2768 / IS 2102)', TITLE_BLOCK: 'title-block tol.', DEFAULT: 'drawing default', STANDARD: 'no tolerance — set default or enter' }

export const GDT_SYMBOLS = ['POSITION', 'CONCENTRICITY', 'RUNOUT', 'TOTAL_RUNOUT', 'PARALLELISM', 'PERPENDICULARITY', 'FLATNESS', 'STRAIGHTNESS', 'CIRCULARITY', 'CYLINDRICITY', 'PROFILE', 'SYMMETRY', 'ANGULARITY']

/** Every dimension row must carry these; the sheet shows what is still missing. */
export function missingFields(d: any): string[] {
  const m: string[] = []
  const noValue = ['GDT', 'THREAD'].includes(d.dimensionType) || ['NOTE', 'REF'].includes(d.limitType)
  if (!noValue && !d.nominalValue) m.push('nominal')
  if (!['REF', 'NOTE'].includes(d.limitType) && d.dimensionType !== 'THREAD' && !d.upperLimit && !d.lowerLimit) m.push('tolerance')
  if (!d.measuringInstrument) m.push('instrument')
  if (['DIAMETER', 'LENGTH', 'DEPTH'].includes(d.dimensionType) && !d.featureKind && d.limitType !== 'REF') m.push('inside / outside')
  return m
}

/** Table drawings without a chosen size: show the column's value range instead of an empty cell. */
export function tableRange(variants: any, column: string | null): string | null {
  if (!column || !variants?.rows?.length) return null
  const key = (v: string) => v.toUpperCase().replace(/[\s.()]|MIN|MAX/g, '')
  const nums = variants.rows
    .map((r: any) => (r.values ?? []).find((v: any) => key(v.column) === key(column))?.value)
    .map((v: string | undefined) => (v ? parseFloat(v.replace(/^\d+\s*[x×]\s*/i, '')) : NaN))
    .filter((n: number) => !isNaN(n))
  if (!nums.length) return null
  const lo = Math.min(...nums), hi = Math.max(...nums)
  return lo === hi ? String(lo) : `${lo}–${hi}`
}

export const errMsg = (e: unknown) => errorText(e)

function escapeHtml(s: unknown) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
}

// ── Process sheet (opens in new tab + triggers print) ─────────────────────────
export function printProcessSheet(opts: {
  opSequence: number
  operationName: string
  machineType: string
  itemName: string
  drawingNo: string
  revision: string
  material: string
  issueDate: string
  company: string
  dimensions: any[]
}) {
  const e = escapeHtml
  const { opSequence, operationName, machineType, itemName, drawingNo, revision, material, issueDate, company, dimensions } = opts

  const rows = dimensions.map(d => {
    const { ul, ll } = limitsOf(d)
    const criticalStyle = d.isCritical ? 'background:#fff3cd' : ''
    return `<tr style="${criticalStyle}">
      <td style="text-align:center;font-weight:700">${e(d.balloonNo ?? '—')}${d.isCritical ? ' ★' : ''}</td>
      <td>${e(d.dimensionName)}${d.quantity > 1 ? ` <b>(${d.quantity}X)</b>` : ''}${d.featureDescription ? `<br><span style="color:#666;font-size:10px">${e(d.featureDescription)}</span>` : ''}</td>
      <td style="text-align:center;font-size:10px">${e(d.dimensionType)}</td>
      <td style="text-align:right;font-family:monospace">${e(d.nominalValue ?? '—')}${d.fitClass ? ` ${e(d.fitClass)}` : ''}</td>
      <td style="text-align:right;font-family:monospace;color:#166534;font-weight:600">${ul ?? '—'}</td>
      <td style="text-align:right;font-family:monospace;color:#991b1b;font-weight:600">${ll ?? '—'}</td>
      <td>${d.gdtSymbol ? `<b>${e(d.gdtSymbol)}</b> ${e(d.datumReference ?? '')}` : ''}${d.surfaceFinishRa ? ` Ra ${e(d.surfaceFinishRa)}` : ''}</td>
      <td style="font-size:10px">${e(d.measuringInstrument ?? '')}${d.gauge?.code ? ` <b>[${e(d.gauge.code)}]</b>` : ''}</td>
      <td></td>
    </tr>`
  }).join('')

  const critCount = dimensions.filter(d => d.isCritical).length

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<title>Process Sheet — Op ${opSequence} ${e(operationName)}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:Arial,sans-serif;font-size:11px;padding:20px;color:#111}
  h1{font-size:17px;text-align:center;text-transform:uppercase;letter-spacing:.05em;margin-bottom:2px}
  h2{font-size:13px;text-align:center;color:#444;margin-bottom:14px}
  .meta{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;border:1px solid #bbb;padding:10px;margin-bottom:16px;border-radius:4px}
  .meta-item .lbl{font-size:8.5px;color:#888;text-transform:uppercase;letter-spacing:.04em}
  .meta-item .val{font-size:12px;font-weight:700;margin-top:1px}
  .legend{font-size:9.5px;color:#666;margin-bottom:8px}
  table{width:100%;border-collapse:collapse;margin-bottom:24px}
  th{background:#eee;border:1px solid #bbb;padding:5px 8px;font-size:10px;text-align:left}
  td{border:1px solid #ddd;padding:5px 8px;vertical-align:middle}
  .footer{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;margin-top:8px}
  .sig{border-bottom:1px solid #888;padding-bottom:28px}
  .sig .lbl{font-size:9px;color:#888;margin-bottom:2px}
  @media print{body{padding:10px}}
</style></head><body>
<h1>Process Sheet</h1>
<h2>Op ${opSequence} — ${e(operationName)}${machineType ? ` &nbsp;·&nbsp; ${e(machineType)}` : ''}</h2>
<div class="meta">
  <div class="meta-item"><div class="lbl">Part / Item</div><div class="val">${e(itemName)}</div></div>
  <div class="meta-item"><div class="lbl">Drawing No.</div><div class="val">${e(drawingNo || '—')}</div></div>
  <div class="meta-item"><div class="lbl">Revision</div><div class="val">${e(revision || '—')}</div></div>
  <div class="meta-item"><div class="lbl">Material</div><div class="val">${e(material || '—')}</div></div>
  <div class="meta-item"><div class="lbl">Issue Date</div><div class="val">${e(issueDate || '—')}</div></div>
  <div class="meta-item"><div class="lbl">Company</div><div class="val">${e(company || '—')}</div></div>
</div>
${critCount > 0 ? `<p class="legend">★ = Critical characteristic — must be 100% inspected &nbsp;|&nbsp; ${critCount} critical dimension${critCount !== 1 ? 's' : ''} in this operation</p>` : ''}
<table>
  <thead><tr>
    <th style="width:48px;text-align:center">Bal #</th>
    <th>Feature / Characteristic</th>
    <th style="width:80px;text-align:center">Type</th>
    <th style="width:90px;text-align:right">Nominal</th>
    <th style="width:90px;text-align:right;color:#166534">Upper Limit</th>
    <th style="width:90px;text-align:right;color:#991b1b">Lower Limit</th>
    <th style="width:110px">GD&amp;T / Finish</th>
    <th style="width:150px">Instrument</th>
    <th style="width:110px">Actual (Inspector)</th>
  </tr></thead>
  <tbody>${rows}</tbody>
</table>
<div class="footer">
  <div class="sig"><div class="lbl">Operator Signature</div></div>
  <div class="sig"><div class="lbl">Inspector Signature</div></div>
  <div class="sig"><div class="lbl">Date</div></div>
</div>
<script>window.onload=()=>window.print()</script>
</body></html>`

  const w = window.open('', '_blank')
  if (w) { w.document.write(html); w.document.close() }
}
