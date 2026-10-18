// Scrap rules: pure maths, no database. The ledger and the work-order hook call these.
//
//   machining scrap per good piece  = input weight − finish weight                      (chips, turnings, cut-off ends)
//   a rejected piece                = its whole input weight goes to scrap              (the finished part is lost)
//
// A good piece yields (input − finish); a rejected piece yields the full input. Sold scrap never goes below zero stock.

const round3 = (v: number) => Math.round(v * 1000) / 1000
const round2 = (v: number) => Math.round(v * 100) / 100

export interface ScrapPerPiece {
  machiningKg: number
  /** The whole input weight: what a rejected piece becomes */
  rejectionKg: number
}

/** null unless the item has both weights and input ≥ finish. */
export const scrapPerPiece = (inputKg: number | null | undefined, finishKg: number | null | undefined): ScrapPerPiece | null => {
  const i = Number(inputKg), f = Number(finishKg)
  if (!(i > 0) || !(f > 0) || i < f) return null
  return { machiningKg: round3(i - f), rejectionKg: round3(i) }
}

/** Scrap a finished work order yields: good pieces give machining scrap, rejected pieces their full input weight. */
export const scrapForWorkOrder = (perPiece: ScrapPerPiece, goodPieces: number, rejectedPieces: number) => ({
  machiningKg: round3(perPiece.machiningKg * Math.max(goodPieces, 0)),
  rejectionKg: round3(perPiece.rejectionKg * Math.max(rejectedPieces, 0)),
})

export const scrapValue = (kg: number, ratePerKg: number | null | undefined) =>
  ratePerKg === null || ratePerKg === undefined || !Number.isFinite(Number(ratePerKg)) ? null : round2(kg * Number(ratePerKg))

/** Sale amount: kg × rate, to the paisa. */
export const saleAmount = (kg: number, ratePerKg: number) => round2(kg * ratePerKg)

/** Expected scrap of a sales order line: quantity × machining scrap per piece (rejections are not planned). */
export const expectedForLine = (qty: number, perPiece: ScrapPerPiece | null) =>
  perPiece ? round3(Math.max(qty, 0) * perPiece.machiningKg) : null

export type SoScrapStatus = 'NOT_STARTED' | 'PARTIAL' | 'COMPLETE' | 'OVER'

/**
 * Where an order stands: produced against expected. COMPLETE once produced covers expected, OVER when rejections made
 * it more than planned (a normal result), NOT_STARTED while nothing was booked.
 */
export const soScrapStatus = (expectedKg: number, producedKg: number): SoScrapStatus => {
  if (producedKg <= 0) return 'NOT_STARTED'
  if (expectedKg <= 0) return 'OVER'
  if (producedKg > expectedKg + 0.0005) return 'OVER'
  return producedKg >= expectedKg - 0.0005 ? 'COMPLETE' : 'PARTIAL'
}

/** Remaining to be produced for an order (never negative). */
export const remainingKg = (expectedKg: number, producedKg: number) => round3(Math.max(expectedKg - producedKg, 0))
