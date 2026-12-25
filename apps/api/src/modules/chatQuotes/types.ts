// Shapes stored on a chat quote request (jsonb columns of chat_quote_requests) and shared by its steps:
//   reading  (step 3, reading.ts)  — what the AI read from the 2D drawing; the engineer corrects it, then approves
//   geometry (step 3, reading.ts)  — from the 3D model: size, stock (input) size and weight
//   plan     (step 4, planning.ts) — the routing: steps on machines with times, tools and inserts with their cost,
//                                    and the material cost on the full input weight (shop rule)
// Convert (step 6) and billing (step 7) read them. Change a shape only together with every reader.
import type { ProcessDimension } from '@/services/ai.service'
import type { ModelGeometry } from '@/services/model3d'

/**
 * Who supplies the material (chosen in CellMate): WITH_MATERIAL — the shop buys it and charges it on the full input
 * weight; JOB_WORK — the customer sends it free of cost, only the machining is charged.
 */
export const SUPPLIES = ['WITH_MATERIAL', 'JOB_WORK'] as const
export type Supply = (typeof SUPPLIES)[number]
export const isJobWork = (supply: string | null | undefined) => supply === 'JOB_WORK'

/** Progress of the drawing reading / the routing on a request */
export type StepStatus = 'NONE' | 'RUNNING' | 'DONE' | 'FAILED' | 'APPROVED'

/** One dimension as the process planner takes it (services/ai/process.ts planProcess) */
export type ReadingDimension = { ref: string } & ProcessDimension

export interface ChatQuoteReading {
  /** AI: read by the AI now · REUSED: the same drawing file (sha256) was read before — no new AI cost · MANUAL: typed */
  source: 'AI' | 'REUSED' | 'MANUAL'
  /** The request whose reading was reused (source REUSED) */
  reusedFrom: string | null
  partType: string | null
  partDescription: string | null
  drawingNo: string | null
  drawingRevision: string | null
  material: string | null
  stockSuggestion: string | null
  generalTolerance: string | null
  notes: string[]
  dimensions: ReadingDimension[]
  /** Things the engineer should check (unclear areas the AI reported) */
  warnings: string[]
  readAt: string
}

export interface ChatQuoteGeometry {
  model: ModelGeometry | null
  /** The bar / block the part is made from: finished size + machining allowances, rounded up to a stock size */
  stock:
    | { shape: 'ROUND'; diaMm: number; lengthMm: number }
    | { shape: 'BLOCK'; lengthMm: number; widthMm: number; heightMm: number }
    | null
  /** g/cm³ used for the weights (from the material), null when the material is unknown */
  densityGcc: number | null
  /** Weight of the stock piece — the material is quoted on THIS (shop rule: full input weight) */
  inputWeightKg: number | null
  /** Weight of the finished part (from the model's volume when known) */
  partWeightKg: number | null
  /** How the numbers were found (shown to the engineer) */
  notes: string[]
}

/** Where a price came from: the shop's own master, the built-in market price list, or typed by the engineer */
export type PriceSource = 'MASTER' | 'MARKET' | 'TYPED'

export interface PlanTool {
  name: string
  toolType: string
  specification: string | null
  /** Tool master code when the shop has it (else a tool the toolroom would have to add — listed at Convert) */
  toolCode: string | null
  insertCode: string | null
  insertGrade: string | null
  quantity: number
  /** Tool: price of one tool and the pieces it makes */
  toolPrice: number | null
  lifePieces: number | null
  /** Insert: price of one insert, its cutting edges and the pieces one edge makes */
  insertPrice: number | null
  insertEdges: number | null
  piecesPerEdge: number | null
  /** ₹ per piece of this tool (tool price ÷ life, or insert price ÷ edges ÷ pieces per edge) × quantity */
  costPerPiece: number
  priceSource: PriceSource
}

export interface PlanStep {
  sequence: number
  name: string
  operationType: string
  machineType: string
  /** The machine chosen for the step (cheapest capable one of its type); null = by hand or outside */
  machineId: string | null
  machineCode: string | null
  isExternal: boolean
  setupMin: number
  cycleMin: number
  loadMin: number
  unloadMin: number
  tools: PlanTool[]
  /** Sum of the tools' cost per piece — goes into the step's other cost on the quote part */
  toolCostPerPiece: number
  /** Any other ₹ per piece of the step (outside work price…) */
  otherCost: number
  note: string | null
}

export interface ChatQuotePlan {
  summary: string
  rawMaterial: string
  assumptions: string[]
  steps: PlanStep[]
  material: {
    name: string | null
    /** ₹ per kg and where it came from */
    ratePerKg: number | null
    rateSource: PriceSource | null
    /** Full input (stock) weight of one piece, kg */
    inputWeightKg: number | null
    /** inputWeightKg × ratePerKg; 0 for job work */
    costPerPiece: number | null
    /** Job work: the customer supplies the material — not charged (plans made before this field: absent = false) */
    suppliedByCustomer?: boolean
    /** The input piece, e.g. "Ø65 × 90 mm round bar" — what the customer sends for job work */
    stock?: string | null
  }
  generatedAt: string
}
