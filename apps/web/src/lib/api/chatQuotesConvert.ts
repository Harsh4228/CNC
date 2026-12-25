// API calls: chat quotations — step 6 Convert a won quote to an item, step 8 connection health (Admin → CellMate).
// Import from '@/lib/api'. Shapes: apps/api/src/modules/chatQuotes/convert.ts and health.ts.
import api from './client'

/** A tool of the routing plan the shop has to add itself (or put on the routing by hand) */
export interface ChatQuoteToolroomTool {
  step: string; name: string; toolType: string; specification: string | null
  toolCode: string | null; insertCode: string | null; insertGrade: string | null; quantity: number
  reason: 'NO_CODE' | 'TOOL_NOT_IN_MASTER' | 'INSERT_NOT_IN_MASTER' | 'STEP_NOT_FOUND'
}
export type ChatQuoteItemType = 'JOB_WORK' | 'IN_HOUSE'

export interface ChatQuoteConvertStatus {
  canConvert: boolean
  /** Why it cannot be converted (null when it can, or already is) */
  why: string | null
  converted: { itemId: string; itemCode: string; itemName: string } | null
  quote: { id: string; quoteNo: string; leadName: string; customerId: string | null; customerName: string | null } | null
  suggestedItemType: ChatQuoteItemType
  brings: { drawing: string | null; model: string | null; drawingNo: string; approvedDimensions: number; planSteps: number }
  toolroom: ChatQuoteToolroomTool[]
}

export interface ChatQuoteConvertResult {
  itemId: string; itemCode: string; itemName: string; customerId: string | null
  drawing: { drawingId: string; drawingNo: string; revision: string; dimensions: number; model: boolean; modelOnly: boolean } | null
  toolsLinked: number
  toolroom: ChatQuoteToolroomTool[]
  unattached: ChatQuoteToolroomTool[]
  /** What could not be done (the item is made either way) */
  notes: string[]
}

export interface ChatQuoteHealth {
  now: string
  connected: boolean
  level: 'OK' | 'WARN' | 'ERROR'
  problems: string[]
  link: { status: string; peerCompanyName: string | null; connectedAt: string | null; lastUsedAt: string | null }
  outbox: {
    pending: number; failing: number; lastError: string | null; nextTryAt: string | null
    lastDeliveredAt: string | null; oldestPendingAt: string | null; otherLink: number
  }
  oldestPendingMinutes: number | null
  waitingFiles: { total: number; rows: { id: string; requestNo: string; files: number; since: string }[] }
  stuck: { id: string; requestNo: string; step: 'READING' | 'PLAN'; since: string }[]
}

export const chatQuotesConvertApi = {
  convertStatus: (id: string): Promise<ChatQuoteConvertStatus> => api.get(`/chat-quotes/requests/${id}/convert`).then((r) => r.data),
  /** Make the item: the quote part's customer, one picked, or a new one from the lead */
  convert: (id: string, data: { itemType: ChatQuoteItemType; customerId?: string | null; newCustomer?: boolean }): Promise<ChatQuoteConvertResult> =>
    api.post(`/chat-quotes/requests/${id}/convert`, data).then((r) => r.data),
  health: (): Promise<ChatQuoteHealth> => api.get('/chat-quotes/link/health').then((r) => r.data),
  /** Retry now: everything waiting for CellMate is tried at once */
  retryOutbox: (): Promise<{ delivered: number; health: ChatQuoteHealth }> => api.post('/chat-quotes/link/retry', {}).then((r) => r.data),
}
