import { AppError } from '@/middleware/errorHandler'

/** Units counted in whole pieces. Quantities in these must be whole numbers; KG, LTR, MTR … keep their decimals. */
export const isPieceUnit = (unit: string | null | undefined) => ['PCS', 'NOS'].includes((unit ?? '').trim().toUpperCase())

/** Throws 400 when a piece-unit quantity has a fraction (1.5 pcs makes no sense). */
export const assertWholeQty = (unit: string | null | undefined, qty: number | string, label = 'Quantity') => {
  if (isPieceUnit(unit) && !Number.isInteger(Number(qty))) {
    throw new AppError(`${label} must be a whole number for ${(unit ?? '').toUpperCase()} (got ${Number(qty)})`, 400)
  }
}
