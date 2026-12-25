// API calls: chat quotations — Step 4/5: the routing with tool / insert / material prices, Re-plan (AI), Approve
// routing (sends the quotation by itself when nothing is missing), Re-open. Import from '@/lib/api'.
import api, { NO_RETRY } from './client'
import type { ChatQuoteDetail, ChatQuotePlan, ChatQuoteStepStatus } from './chatQuotes'

/** A machine a step can run on; rate only for people who may see costs */
export interface ChatQuoteRoutingMachine { id: string; code: string; name: string; machineType: string; typeName: string; rate: number | null }

/** The routing as the Routing card shows it (apps/api modules/chatQuotes/planning.ts routingView) */
export interface ChatQuoteRouting {
  /** RUNNING older than 15 minutes comes as FAILED */
  status: ChatQuoteStepStatus
  error: string | null
  startedAt: string | null
  drawingApproved: boolean
  requestOpen: boolean
  aiAvailable: boolean
  /** costing.view: prices are in the plan and the totals; otherwise they are null */
  seeCosts: boolean
  approvedAt: string | null
  quoteRevision: number
  plan: ChatQuotePlan | null
  machines: ChatQuoteRoutingMachine[]
  typeRates: { machineType: string; name: string; rate: number | null; machineCount: number }[]
  totals: {
    price: number; qty: number
    material?: number; machineTime?: number; tools?: number; stepOther?: number; other?: number; cost?: number; marginPct?: number; setupInfo?: number
    lines?: { sequence: number; rate: number | null; rateSource: string | null; timeCost: number; costPerPiece: number; setupInfo: number; pieceMin: number }[]
  } | null
  /** What in the plan is not priced */
  gaps: string[]
  /** Approve routing would send the quotation by itself */
  willSend: boolean
  notSendingBecause: string[]
}

/** The engineer's changes: same steps and tools in the same order; a value left out stays, null clears it */
export interface ChatQuoteRoutingEdit {
  steps: {
    machineId: string | null
    setupMin: number; cycleMin: number; loadMin: number; unloadMin: number
    otherCost?: number
    tools: { quantity?: number; toolPrice?: number | null; lifePieces?: number | null; insertPrice?: number | null; insertEdges?: number | null; piecesPerEdge?: number | null }[]
  }[]
  material?: { ratePerKg?: number | null; inputWeightKg?: number | null }
}

export interface ChatQuoteApproveResult { request: ChatQuoteDetail; sentRevision: number | null; notSendingBecause: string[] }

export const chatQuotesPlanningApi = {
  getRouting: (id: string): Promise<ChatQuoteRouting> => api.get(`/chat-quotes/requests/${id}/routing`).then((r) => r.data),
  saveRouting: (id: string, edit: ChatQuoteRoutingEdit): Promise<ChatQuoteRouting> => api.put(`/chat-quotes/requests/${id}/routing`, edit).then((r) => r.data),
  /** AI in the background (never retried: each run is paid); the card follows the routing's status */
  replan: (id: string, instructions?: string): Promise<ChatQuoteRouting> =>
    api.post(`/chat-quotes/requests/${id}/routing/plan`, { instructions: instructions?.trim() || undefined }, NO_RETRY).then((r) => r.data),
  approve: (id: string): Promise<ChatQuoteApproveResult> => api.post(`/chat-quotes/requests/${id}/routing/approve`, {}).then((r) => r.data),
  reopen: (id: string): Promise<ChatQuoteRouting> => api.post(`/chat-quotes/requests/${id}/routing/reopen`, {}).then((r) => r.data),
}
