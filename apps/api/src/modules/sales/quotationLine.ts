// Quotation line pricing (per piece): pure math, no database.
import type { QuotationCostInput } from './sales.validation'
import { round, num } from './sales.helpers'

const DEFAULT_OVERHEAD_PCT = 15
const DEFAULT_MARGIN_PCT = 20

/** Defaults for fields a line doesn't send (shop costing settings). */
export interface PricingDefaults { overheadPct: number; marginPct: number; scrapPct: number; packingPct: number; freightPerKg: number }
export const PRICING_DEFAULTS: PricingDefaults = { overheadPct: DEFAULT_OVERHEAD_PCT, marginPct: DEFAULT_MARGIN_PCT, scrapPct: 0, packingPct: 0, freightPerKg: 0 }

/**
 * Single source of truth for quotation line pricing (per piece):
 *   base       = material + machine + tooling + outsourcing + handling + other
 *   with scrap = base ÷ (1 − scrap%)                      — the good pieces carry the rejected ones
 *   overhead   = overhead ₹/pc when set (Shop costs × machine time), else with scrap × overhead%
 *   ex-works   = (with scrap + overhead) × (1 + margin%)
 *   unitPrice  = ex-works × (1 + packing%) + freight + NRE ÷ qty   (freight and NRE passed on at cost)
 * unless overridden.
 */
export const computeQuotationLine = (i: QuotationCostInput, defaults: PricingDefaults = PRICING_DEFAULTS) => {
  const qty = num(i.qty ?? 1)
  const materialCost = num(i.materialCost)
  const machineCost = num(i.machineCost)
  const toolingCost = num(i.toolingCost)
  const outsourcingCost = num(i.outsourcingCost)
  const handlingCost = num(i.handlingCost)
  const otherCost = num(i.otherCost)
  const scrapPct = Math.min(i.scrapPct ?? defaults.scrapPct, 50)
  const nreCost = num(i.nreCost)
  const overheadPct = i.overheadPct ?? defaults.overheadPct
  const overheadCost = i.overheadCost ?? null
  const marginPct = i.marginPct ?? defaults.marginPct
  const packingPct = i.packingPct ?? defaults.packingPct
  const freightCost = num(i.freightCost)
  const baseCost = materialCost + machineCost + toolingCost + outsourcingCost + handlingCost + otherCost
  const scrapAmount = baseCost * (scrapPct / (100 - scrapPct))
  const costWithScrap = baseCost + scrapAmount
  const overheadAmount = overheadCost !== null ? overheadCost : costWithScrap * (overheadPct / 100)
  const costWithOverhead = costWithScrap + overheadAmount
  const nrePerPiece = qty > 0 ? nreCost / qty : 0
  const exWorksPrice = costWithOverhead * (1 + marginPct / 100)
  const packingAmount = exWorksPrice * (packingPct / 100)
  const calculatedUnitPrice = exWorksPrice + packingAmount + freightCost + nrePerPiece
  const unitPrice = round(i.unitPrice ?? calculatedUnitPrice, 4)
  return {
    qty,
    materialCost: round(materialCost, 4),
    machineCost: round(machineCost, 4),
    toolingCost: round(toolingCost, 4),
    outsourcingCost: round(outsourcingCost, 4),
    handlingCost: round(handlingCost, 4),
    otherCost: round(otherCost, 4),
    scrapPct,
    nreCost: round(nreCost, 2),
    overheadPct,
    overheadCost: overheadCost === null ? null : round(overheadCost, 4),
    marginPct,
    packingPct,
    freightCost: round(freightCost, 4),
    baseCost: round(baseCost, 4),
    scrapAmount: round(scrapAmount, 4),
    overheadAmount: round(overheadAmount, 4),
    nrePerPiece: round(nrePerPiece, 4),
    exWorksPrice: round(exWorksPrice, 4),
    packingAmount: round(packingAmount, 4),
    calculatedUnitPrice: round(calculatedUnitPrice, 4),
    unitPrice,
    marginAmount: round(unitPrice - costWithOverhead - packingAmount - freightCost - nrePerPiece, 4),
    isOverride: i.unitPrice !== undefined,
    totalPrice: round(unitPrice * qty, 2),
  }
}
