// Types of the quote costing engine (quoteCosting.ts). The breakdown is frozen on the quotation line
// (quotation_items.cost_breakdown) so a sent quote keeps showing how its price was built.

export interface MaterialCostLine {
  materialId: string
  code: string | null
  name: string | null
  qtyPerPiece: number
  unit: string
  unitCost: number | null
  cost: number
  /** The item's raw material, costed on its input weight */
  fromItemWeight?: boolean
}

export interface ToolCostLine {
  toolId: string
  code: string | null
  name: string | null
  quantity: number
  costPerUnit: number | null
  /** Parts one tool makes (from the step, else the tool master) */
  lifePieces: number | null
  /** Only on quotes costed while tools still had cutting edges (kept so old breakdowns read the same) */
  cuttingEdges?: number
  costPerEdge?: number | null
  /** The insert of this line, when it has one */
  insert?: { code: string | null; price: number | null; edges: number; piecesPerEdge: number | null; costPerEdge: number | null }
  /** LIFE = price ÷ tool life · INSERT = + insert price ÷ edges ÷ pieces per edge · EDGES = price ÷ edges ÷ pieces per edge (old quotes) · DIRECT = ₹/pc typed on the step · HOLDER = not charged · MISSING = no price / life */
  source?: 'LIFE' | 'INSERT' | 'EDGES' | 'DIRECT' | 'HOLDER' | 'MISSING'
  costPerPiece: number
}

export interface OperationCostLine {
  routingOperationId: string
  sequence: number
  operationCode: string | null
  operationName: string | null
  machineType: string | null
  /** ₹ per productive hour used for this step, and where it came from */
  rate: number | null
  /** MACHINE = the exact machine the step runs on */
  rateSource: 'FIXED' | 'AVERAGE' | 'LABOUR' | 'MACHINE' | 'NONE' | null
  /** Only when setup has its own rate for this machine type */
  setupRate?: number | null
  setupMin: number
  cycleMin: number
  /** Loading one piece: costed with the cycle */
  loadUnloadMin?: number
  unloadMin?: number
  measureMin?: number
  /** Always 0: setup is not in the piece cost */
  setupCost: number
  /** What the setup time costs once (information) */
  setupInfo?: number
  cycleCost: number
  toolingCost: number
  tools: ToolCostLine[]
  isExternal: boolean
  vendorName: string | null
  externalRate: number | null
  externalRateUnit: 'PIECE' | 'KG' | null
  outsourcingCost: number
  /** Other cost typed on the step, ₹ per piece (in machineCost), and what it is for */
  otherCost?: number
  otherCostNote?: string | null
  /** A shop setup sent to a vendor for now (Master → Outside work): costed here as done in the shop */
  sentOutside?: boolean
  /** Shop-floor average from completed job cards (info only, not used in the price) */
  actual: { cycleMin: number | null; setupMin: number | null; jobs: number; pieces: number } | null
}

export interface CostBreakdown {
  qty: number
  lotSize: number
  weightKg: number | null
  material: MaterialCostLine[]
  /** Job-work item: the customer supplies the material; this is the handling charge priced instead. Absent on earlier lines. */
  jobWork?: { handlingCharge: number | null } | null
  /** Machining scrap per piece (input − finish weight) and what it sells for — info only, not in the price.
   *  Absent on lines costed before this existed. */
  metalScrap?: {
    inputKg: number; finishKg: number; scrapKg: number; scrapPct: number; scrapRate: number | null; scrapValue: number | null
    materialId?: string; materialName?: string | null
  } | null
  operations: OperationCostLine[]
  scrap: { pct: number; source: 'HISTORY' | 'DEFAULT'; pieces: number }
  /** Shop overhead charged on the in-house machine time. Absent on lines costed before this existed. */
  overhead?: { perMachineHour: number; minutesPerPiece: number; cost: number } | null
  routing: { id: string; status: 'APPROVED' | 'DRAFT' } | null
  warnings: string[]
  /** Missing inputs that leave the price too low (subset of warnings). Absent on lines costed before this existed. */
  gaps?: string[]
}

export interface ItemCostEstimate {
  materialCost: number
  machineCost: number
  toolingCost: number
  outsourcingCost: number
  /** Job-work items: handling charge per piece (their material is the customer's, so materialCost is 0) */
  handlingCost: number
  scrapPct: number
  /** Overhead ₹ per piece from Shop costs (₹ per machine minute × machine minutes); 0 when no shop costs (a gap) */
  overheadCost: number
  lotSize: number
  routingId: string | null
  /** Routing not approved yet — the quote can be drafted but not sent */
  isEstimate: boolean
  drawingRevisionId: string | null
  drawingNo: string | null
  drawingRevision: string | null
  breakdown: CostBreakdown
}
