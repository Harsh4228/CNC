// Machining scrap per piece: what comes off between the input weight (casting / cut bar) and the finish weight.
// It is sold to the scrap dealer at the material's scrap rate — the shop's own income, never deducted from a quote.

const round = (v: number, dp: number) => Math.round(v * 10 ** dp) / 10 ** dp

export interface ItemScrap {
  scrapKg: number
  /** Share of the input weight that becomes scrap */
  scrapPct: number
  /** scrapKg × the material's scrap rate; null while the material has no scrap rate */
  scrapValue: number | null
}

/** null unless both weights are set and the input is at least the finish weight. */
export const itemScrap = (inputKg: number | null, finishKg: number | null, scrapRate: number | null): ItemScrap | null => {
  if (!inputKg || !finishKg || inputKg <= 0 || finishKg <= 0 || inputKg < finishKg) return null
  const scrapKg = round(inputKg - finishKg, 3)
  return {
    scrapKg,
    scrapPct: round((scrapKg / inputKg) * 100, 1),
    scrapValue: scrapRate === null ? null : round(scrapKg * scrapRate, 2),
  }
}

export const isKg = (unit: string | null | undefined) => !!unit && /^kgs?$/i.test(unit.trim())

/**
 * The item's raw material when none is picked on the item: its first BOM line of a RAW_MATERIAL priced per kg
 * (items set up before the item had a raw material field kept it in the BOM).
 */
export const bomRawMaterial = <T extends { materialType: string | null; materialUnit: string | null }>(bom: T[]): T | null =>
  bom.find(b => b.materialType === 'RAW_MATERIAL' && isKg(b.materialUnit)) ?? null
