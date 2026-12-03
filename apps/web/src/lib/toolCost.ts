// Tool cost per piece, the way the shop counts it (same rule as the API's modules/sales/toolLineCost.ts):
//   tool:   price ÷ parts one tool makes (× tools used)
//   insert: price ÷ edges ÷ pieces per edge × inserts in the tool (× tools used)

const round = (v: number, dp = 2) => Math.round(v * 10 ** dp) / 10 ** dp
const blank = (v: unknown) => v === null || v === undefined || v === ''

/** ₹ per piece; null when the price or the life is missing. */
export const toolCostPerPiece = (price: unknown, lifePieces: unknown, qty: unknown = 1): number | null => {
  const p = Number(price)
  const life = Number(lifePieces)
  if (blank(price) || !(p >= 0) || !(life > 0)) return null
  return round((p * Math.max(Number(qty) || 1, 1)) / life)
}

/** ₹ per piece of an insert; null when the price or the pieces per edge is missing. */
export const insertCostPerPiece = (price: unknown, edges: unknown, piecesPerEdge: unknown, qty: unknown = 1, perTool: unknown = 1): number | null => {
  const p = Number(price)
  const pcs = Number(piecesPerEdge)
  if (blank(price) || !(p >= 0) || !(pcs > 0)) return null
  return round(((p / Math.max(Number(edges) || 1, 1)) * Math.max(Number(qty) || 1, 1) * Math.max(Number(perTool) || 1, 1)) / pcs)
}

/** The master's life as a piece count (a life in hours is not one) */
export const masterLifePcs = (tool: { totalLife?: unknown; lifeUnit?: string }) => (tool.lifeUnit && tool.lifeUnit !== 'PIECES' ? null : tool.totalLife)

export interface ToolLineParts {
  quantity?: unknown
  /** With an insert: pieces per edge. Without: parts one tool makes (blank = tool master). */
  stepLife?: unknown
  tool?: { costPerUnit?: unknown; totalLife?: unknown; lifeUnit?: string; isConsumable?: boolean; insertPockets?: unknown } | null
  /** The tool's ₹ per piece typed on the setup; blank = from the tool master */
  toolPerPiece?: unknown
  insert?: { pricePerInsert?: unknown; cuttingEdges?: unknown; piecesPerEdge?: unknown } | null
}

/** ₹ per piece of a whole tool line (holders are not charged); null when part of it cannot be worked out. */
export const toolLineCostPerPiece = ({ quantity, stepLife, tool, insert, toolPerPiece }: ToolLineParts): number | null => {
  let total = 0
  if (!blank(toolPerPiece)) {
    total += Number(toolPerPiece) * Math.max(Number(quantity) || 1, 1)
  } else if (tool && tool.isConsumable !== false) {
    const cost = toolCostPerPiece(tool.costPerUnit, (insert ? null : stepLife) || masterLifePcs(tool), quantity)
    if (cost === null) return null
    total += cost
  }
  if (insert) {
    const cost = insertCostPerPiece(insert.pricePerInsert, insert.cuttingEdges, stepLife || insert.piecesPerEdge, quantity, tool?.insertPockets)
    if (cost === null) return null
    total += cost
  }
  return round(total)
}

/** How an insert is shown everywhere: its name and size ("TNMG · 160404"), the size left out when the name has it */
export const insertLabel = (i: { name?: string | null; size?: string | null; code?: string | null } | null | undefined) => {
  if (!i) return ''
  const name = (i.name || i.code || '').trim()
  const size = (i.size ?? '').trim()
  return size && !name.toUpperCase().includes(size.toUpperCase()) ? `${name} · ${size}` : name
}
