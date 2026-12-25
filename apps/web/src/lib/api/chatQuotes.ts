// API calls: Chat quotations (CellMate link and quote requests). Import from '@/lib/api', not from this file.
import api from './client'

export type ChatLinkStatus = 'NONE' | 'PENDING' | 'EXPIRED' | 'SCANNED' | 'ACTIVE'
export interface ChatLink {
  id?: string
  status: ChatLinkStatus
  peerCompany?: string | null
  peerCompanyName?: string | null
  peerUrl?: string | null
  pairingExpiresAt?: string | null
  createdAt?: string
  scannedAt?: string | null
  connectedAt?: string | null
  lastUsedAt?: string | null
}

export type ChatQuoteStatus = 'RECEIVED' | 'IN_PROGRESS' | 'NEED_INFO' | 'QUOTED' | 'WON' | 'LOST' | 'CANCELLED'
export interface ChatQuoteRow {
  id: string; requestNo: string; createdAt: string; updatedAt: string
  requestedBy: string; requestedByName: string | null; customerName: string; partName: string; partNo: string | null
  quantities: number[]; neededBy: string | null; status: ChatQuoteStatus; quoteRevision: number; quotedAt: string | null
  quickQuoteNo: string | null; files: number; waitingFiles: number
}
export interface ChatQuoteRevision {
  revision: number; quoteNo: string; total: number; grandTotal: number; gstPct: number; validUntil: string
  breaks: { qty: number; price: number; grandTotal: number }[]; sentAt: string
}
export interface ChatQuoteDetail extends Omit<ChatQuoteRow, 'files' | 'waitingFiles' | 'quickQuoteNo'> {
  material: string | null; notes: string | null; quickQuoteId: string | null
  /** Chosen in CellMate: we buy and charge the material, or the customer sends it (job work — machining only) */
  supply: 'WITH_MATERIAL' | 'JOB_WORK'
  files: { id: string; kind: 'DRAWING' | 'MODEL' | 'OTHER'; fileName: string; sizeBytes: number; createdAt: string }[]
  waitingFiles: { id: string; kind: string; fileName: string; status: string }[]
  revisions: ChatQuoteRevision[]
  from: { companyName: string | null; connected: boolean } | null
  quote: { id: string; quoteNo: string; status: string; qty: number; price: number; total: number; grandTotal: number; steps: number; warnings: string[] } | null
  // Steps 3–8 (shapes: apps/api/src/modules/chatQuotes/types.ts)
  readingStatus: ChatQuoteStepStatus; reading: ChatQuoteReading | null; readingError: string | null
  drawingApprovedAt: string | null; drawingApprovedBy: string | null
  geometry: ChatQuoteGeometry | null
  planStatus: ChatQuoteStepStatus; plan: ChatQuotePlan | null; planError: string | null
  routingApprovedAt: string | null; routingApprovedBy: string | null
  statusBeforeQuestion: string | null; filesRemovedAt: string | null
}

/** Progress of the drawing reading / the routing (same as the API's types.ts) */
export type ChatQuoteStepStatus = 'NONE' | 'RUNNING' | 'DONE' | 'FAILED' | 'APPROVED'
export interface ChatQuoteDimension {
  ref: string; balloonNo: string | null; dimensionName: string; featureDescription: string | null; dimensionType: string
  nominalValue: string | null; toleranceText: string | null; limitType: string | null; upperLimit: string | null; lowerLimit: string | null
  unit: string; quantity: number; isCritical: boolean; gdtSymbol: string | null; datumReference: string | null
  [k: string]: unknown
}
export interface ChatQuoteReading {
  source: 'AI' | 'REUSED' | 'MANUAL'; reusedFrom: string | null
  partType: string | null; partDescription: string | null; drawingNo: string | null; drawingRevision: string | null
  material: string | null; stockSuggestion: string | null; generalTolerance: string | null
  notes: string[]; dimensions: ChatQuoteDimension[]; warnings: string[]; readAt: string
}
export interface ChatQuoteGeometry {
  model: { format: 'STEP' | 'STL'; partName: string | null; sizeMm: { x: number; y: number; z: number }; volumeCm3: number | null; diameters: { mm: number; faces: number }[]; notes: string[] } | null
  stock: { shape: 'ROUND'; diaMm: number; lengthMm: number } | { shape: 'BLOCK'; lengthMm: number; widthMm: number; heightMm: number } | null
  densityGcc: number | null; inputWeightKg: number | null; partWeightKg: number | null; notes: string[]
}
export type ChatQuotePriceSource = 'MASTER' | 'MARKET' | 'TYPED'
export interface ChatQuotePlanTool {
  name: string; toolType: string; specification: string | null; toolCode: string | null; insertCode: string | null; insertGrade: string | null
  quantity: number; toolPrice: number | null; lifePieces: number | null; insertPrice: number | null; insertEdges: number | null; piecesPerEdge: number | null
  costPerPiece: number; priceSource: ChatQuotePriceSource
}
export interface ChatQuotePlanStep {
  sequence: number; name: string; operationType: string; machineType: string; machineId: string | null; machineCode: string | null; isExternal: boolean
  setupMin: number; cycleMin: number; loadMin: number; unloadMin: number; tools: ChatQuotePlanTool[]; toolCostPerPiece: number; otherCost: number; note: string | null
}
export interface ChatQuotePlan {
  summary: string; rawMaterial: string; assumptions: string[]; steps: ChatQuotePlanStep[]
  material: {
    name: string | null; ratePerKg: number | null; rateSource: ChatQuotePriceSource | null; inputWeightKg: number | null; costPerPiece: number | null
    /** Job work: the customer supplies the material — not charged */
    suppliedByCustomer?: boolean
    /** The input piece in words ("Ø65 × 90 mm round bar") */
    stock?: string | null
  }
  generatedAt: string
}
export interface ChatQuoteListParams { search?: string; status?: string; page?: number; pageSize?: number }

export const chatQuotesApi = {
  listRequests: (params: ChatQuoteListParams): Promise<{ rows: ChatQuoteRow[]; total: number; page: number; pageSize: number }> =>
    api.get('/chat-quotes/requests', { params }).then((r) => r.data),
  getRequest: (id: string): Promise<ChatQuoteDetail> => api.get(`/chat-quotes/requests/${id}`).then((r) => r.data),
  /** Make quote: the quote part (Quick Quote) filled from the request */
  makeQuote: (id: string): Promise<{ quickQuoteId: string; started: boolean }> => api.post(`/chat-quotes/requests/${id}/quote`, {}).then((r) => r.data),
  /** Send to chat (again = the next revision) */
  sendQuote: (id: string): Promise<ChatQuoteDetail> => api.post(`/chat-quotes/requests/${id}/send`, {}).then((r) => r.data),
  previewPdf: (id: string): Promise<Blob> => api.get(`/chat-quotes/requests/${id}/preview`, { responseType: 'blob' }).then((r) => r.data as Blob),
  quotePdf: (id: string, revision: number): Promise<Blob> => api.get(`/chat-quotes/requests/${id}/pdf/${revision}`, { responseType: 'blob' }).then((r) => r.data as Blob),
  file: (id: string, fileId: string): Promise<Blob> => api.get(`/chat-quotes/requests/${id}/files/${fileId}`, { responseType: 'blob' }).then((r) => r.data as Blob),

  getLink: (): Promise<ChatLink> => api.get('/chat-quotes/link').then((r) => r.data),
  /** Connect / Regenerate: a new QR code (any older link ends) */
  startPairing: (): Promise<{ link: ChatLink; code: string; qrSvg: string }> => api.post('/chat-quotes/link', {}).then((r) => r.data),
  confirmLink: (code: string): Promise<ChatLink> => api.post('/chat-quotes/link/confirm', { code }).then((r) => r.data),
  disconnect: (): Promise<ChatLink> => api.delete('/chat-quotes/link').then((r) => r.data),
}
