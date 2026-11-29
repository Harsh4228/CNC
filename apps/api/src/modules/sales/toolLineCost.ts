// Tool cost per piece of one tool line on a routing step (same rule as the web's lib/toolCost.ts):
//   typed ₹/pc on the step wins; otherwise
//   insert: price ÷ edges ÷ pieces per edge × inserts in the tool   (a holder itself is never charged)
//   tool:   price ÷ life (parts one tool makes)  (only a tool that wears out)
// A line with both a wearing tool and an insert pays for both.
export interface ToolLineInput {
  quantity: number
  /** With an insert: pieces per edge on this part. Without: parts one tool makes. */
  stepLife: number | null
  typedCostPerPiece: number | null
  /** The tool's ₹ per piece typed on the setup (the insert still by its corners); null = from the tool master */
  toolPerPiece?: number | null
  toolPrice: number | null
  toolLife: number | null
  /** false = holder / boring bar: not charged per piece */
  toolWears: boolean
  /** perTool = inserts the tool holds (tool master's insert pockets; null = 1) */
  insert: { price: number | null; edges: number; piecesPerEdge: number | null; perTool?: number | null } | null
}

export interface ToolLineCost {
  source: 'DIRECT' | 'HOLDER' | 'LIFE' | 'INSERT' | 'MISSING'
  costPerPiece: number
  /** Parts one tool makes, as used here */
  lifePieces: number | null
  insertCostPerEdge: number | null
  piecesPerEdge: number | null
  /** What stops the line being costed in full ("no price", "no pieces per edge"…) */
  missing: string[]
}

const round = (n: number, dp = 4) => Math.round((n + Number.EPSILON) * 10 ** dp) / 10 ** dp
const positive = (n: number | null | undefined) => (n !== null && n !== undefined && n > 0 ? n : null)

export const toolLineCost = (l: ToolLineInput): ToolLineCost => {
  const qty = Math.max(l.quantity || 1, 1)
  // With an insert the step's number is pieces per edge, so the tool's own life comes from the master
  const lifePieces = positive(l.insert ? null : l.stepLife) ?? positive(l.toolLife)
  const piecesPerEdge = l.insert ? positive(l.stepLife) ?? positive(l.insert.piecesPerEdge) : null
  const insertCostPerEdge = l.insert && l.insert.price !== null ? l.insert.price / Math.max(l.insert.edges || 1, 1) : null
  const base = { lifePieces, piecesPerEdge, insertCostPerEdge: insertCostPerEdge === null ? null : round(insertCostPerEdge) }

  if (l.typedCostPerPiece !== null) return { ...base, source: 'DIRECT', costPerPiece: round(l.typedCostPerPiece), missing: [] }

  const missing: string[] = []
  let cost = 0

  if (l.toolPerPiece !== null && l.toolPerPiece !== undefined) {
    cost += l.toolPerPiece * qty
  } else if (l.toolWears) {
    if (l.toolPrice === null) missing.push('no price')
    else if (!lifePieces) missing.push('no life (pieces)')
    else cost += (l.toolPrice * qty) / lifePieces
  }
  if (l.insert) {
    if (insertCostPerEdge === null) missing.push('no insert price')
    else if (!piecesPerEdge) missing.push('no pieces per edge')
    else cost += (insertCostPerEdge * qty * Math.max(l.insert.perTool || 1, 1)) / piecesPerEdge
  }

  const source = missing.length ? 'MISSING' : l.insert ? 'INSERT' : l.toolWears ? 'LIFE' : 'HOLDER'
  return { ...base, source, costPerPiece: round(cost), missing }
}
