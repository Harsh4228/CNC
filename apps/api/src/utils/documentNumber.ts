// How a document number looks (Admin → Settings → Company rules → Document numbering). Pure: no database.
//   [company prefix] · prefix · year · running number, joined by "-" or "/":  INV-26-00042 · GP/26-27/0042 · DN-2026-00007 ·
//   Q00042 · GO-PO-26-00001 (company prefix GO, Admin → Settings → Company rules)
// Year styles: NONE · YY (26) · YYYY (2026) · FY (26-27, the Indian financial year April–March).
// With "reset each year" the count restarts at 1 every year of that style (a financial year for FY / NONE), kept on
// its own counter so numbers never repeat within a year.
import type { NumberFormat } from '@/services/companySettings'

export const DEFAULT_FORMAT: Omit<NumberFormat, 'prefix' | 'padLength'> = { year: 'YY', separator: '-', resetEachYear: false }

/** Financial year (April–March) of a day: '2026-11-24' → { start: 2026, label: '26-27' } */
export const financialYear = (isoDay: string) => {
  const y = Number(isoDay.slice(0, 4))
  const m = Number(isoDay.slice(5, 7))
  const start = m >= 4 ? y : y - 1
  return { start, label: `${String(start).slice(-2)}-${String(start + 1).slice(-2)}` }
}

export const yearLabel = (style: NumberFormat['year'], isoDay: string) => {
  if (style === 'NONE') return ''
  if (style === 'YY') return isoDay.slice(2, 4)
  if (style === 'YYYY') return isoDay.slice(0, 4)
  return financialYear(isoDay).label
}

/** Which counter a number comes from: the document's own, or one per year when it restarts every year */
export const counterKey = (entityType: string, f: Pick<NumberFormat, 'year' | 'resetEachYear'>, isoDay: string) => {
  if (!f.resetEachYear) return entityType
  const period = f.year === 'YY' || f.year === 'YYYY' ? isoDay.slice(0, 4) : `FY${financialYear(isoDay).start}`
  return `${entityType}@${period}`
}

export const formatNumber = (f: NumberFormat, running: number, isoDay: string, companyPrefix = '') =>
  [companyPrefix, f.prefix, yearLabel(f.year, isoDay), String(running).padStart(f.padLength, '0')].filter(Boolean).join(f.separator)

/** Longest number this format gives (up to 99 999 999 a year): GST invoices allow 16 characters */
export const longestNumber = (f: NumberFormat, companyPrefix = '') =>
  formatNumber({ ...f, padLength: Math.max(f.padLength, 5) }, 99999, '2026-11-24', companyPrefix).length

/** GST rule 46: up to 16 characters, letters, digits, "-" and "/" */
export const gstNumberProblem = (f: NumberFormat, companyPrefix = '') =>
  longestNumber(f, companyPrefix) > 16 ? `Too long for a GST document: up to ${longestNumber(f, companyPrefix)} characters, the limit is 16 — shorten the prefix or the year` : null
