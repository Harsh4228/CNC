// How an item starts, and what follows from it (pure rules, shared by item save, work order release and quoting):
//   BAR      cut from the shop's bar: material is issued to the work order (input weight × quantity)
//   BOUGHT   a casting / blank bought ready to machine: item stock is issued; its purchase price replaces raw material
//   CUSTOMER the customer's part (every job-work item): item stock is issued; no material cost
//   not set  as before this existed: item stock is issued, quotes cost the raw material
import { isKg } from './itemScrap'

export type ItemStartFrom = 'BAR' | 'BOUGHT' | 'CUSTOMER'

/** A job-work item is always the customer's part, an in-house item never is; only a bought part has a purchase price. */
export const normaliseStartFrom = (
  itemType: 'IN_HOUSE' | 'JOB_WORK',
  startFrom: ItemStartFrom | null | undefined,
  boughtPricePerPiece: string | null | undefined,
): { startFrom: ItemStartFrom | null; boughtPricePerPiece: string | null } => {
  if (itemType === 'JOB_WORK') return { startFrom: 'CUSTOMER', boughtPricePerPiece: null }
  const start = startFrom === 'CUSTOMER' ? null : startFrom ?? null
  return { startFrom: start, boughtPricePerPiece: start === 'BOUGHT' ? boughtPricePerPiece ?? null : null }
}

/**
 * Bar a work order needs, in the material's unit: input weight × quantity for a material kept in kg, one piece per
 * part for a cut piece kept in pieces. Null when it cannot be worked out (no input weight, or another unit).
 */
export const barNeedForWorkOrder = (materialUnit: string | null | undefined, inputKg: number | null, woQty: number): number | null => {
  if (!materialUnit) return null
  if (isKg(materialUnit)) return inputKg && inputKg > 0 ? Math.round(inputKg * woQty * 1000) / 1000 : null
  return /^(pcs?|pieces?|nos?|numbers?)$/i.test(materialUnit.trim()) ? woQty : null
}
