// API calls: chat quotations — Step 3: the drawing read by the AI (or reused / typed), the 3D model's stock and
// weight, the engineer's corrections, Approve / Re-open drawing (apps/api modules/chatQuotes/reading.ts).
// Import from '@/lib/api'.
import api, { NO_RETRY, runAiJob, type AiJobStart } from './client'
import type { ChatQuoteGeometry, ChatQuoteReading, ChatQuoteStepStatus } from './chatQuotes'

/** What the reading card needs besides the request */
export interface ChatQuoteReadingInfo {
  /** AI can read drawings for this company */
  aiReady: boolean
  /** The drawing that is read: the newest one the AI can read (PDF / image), else the newest */
  drawing: { id: string; fileName: string; readable: boolean } | null
  model: { id: string; fileName: string; readable: boolean } | null
  /** RUNNING for more than 15 minutes: it stopped (server restart) and may be started again */
  stale: boolean
  /** An earlier request with the same drawing file has a reading: copying it costs no AI */
  reusableFrom: string | null
}

export interface ChatQuoteReadingView {
  id: string
  readingStatus: ChatQuoteStepStatus
  reading: ChatQuoteReading | null
  readingError: string | null
  drawingApprovedAt: string | null
  drawingApprovedBy: string | null
  geometry: ChatQuoteGeometry | null
  planStatus: ChatQuoteStepStatus
  /** Save: notes on rows whose limits could not be worked out */
  warnings?: string[]
  /** Approve: false when it was approved already */
  approved?: boolean
}

export type ChatQuoteReadingStock = NonNullable<ChatQuoteGeometry['stock']>

export interface ChatQuoteReadingDimensionInput {
  ref?: string | null
  balloonNo?: string | null
  dimensionName: string
  featureDescription?: string | null
  dimensionType: string
  nominalValue?: string | null
  toleranceText?: string | null
  limitType?: string | null
  upperLimit?: string | null
  lowerLimit?: string | null
  unit: string
  quantity: number
  isCritical: boolean
  gdtSymbol?: string | null
  datumReference?: string | null
  surfaceFinishRa?: string | null
  measuringInstrument?: string | null
}

export interface ChatQuoteReadingInput {
  partType: string | null
  partDescription: string | null
  drawingNo: string | null
  drawingRevision: string | null
  material: string | null
  stockSuggestion: string | null
  generalTolerance: string | null
  warnings?: string[]
  dimensions: ChatQuoteReadingDimensionInput[]
  /** Left out: unchanged · null: worked out again from the model / drawing */
  stock?: ChatQuoteReadingStock | null
  densityGcc?: number | null
}

type ReadStart = Omit<AiJobStart, 'jobId'> & { jobId: string | null; reusedFrom: string | null }

export const chatQuotesReadingApi = {
  info: (id: string): Promise<ChatQuoteReadingInfo> => api.get(`/chat-quotes/requests/${id}/reading`).then((r) => r.data),
  /**
   * Read drawing: an earlier reading of the same file is copied (no AI cost) unless `fresh`; else the AI reads it and
   * this waits for the job. Never retried (each AI run is paid).
   */
  read: async (id: string, fresh: boolean, onProgress?: (elapsedSec: number) => void): Promise<{ reusedFrom: string | null }> => {
    const started = await api.post(`/chat-quotes/requests/${id}/reading/read`, { fresh }, NO_RETRY).then((r) => r.data as ReadStart)
    if (!started.jobId) return { reusedFrom: started.reusedFrom }
    const job: AiJobStart = { jobId: started.jobId, kind: started.kind, status: started.status }
    await runAiJob(() => Promise.resolve(job), onProgress, '/chat-quotes/reading-jobs')
    return { reusedFrom: null }
  },
  /** The engineer's corrections: fields, dimension rows, stock size, density */
  save: (id: string, body: ChatQuoteReadingInput): Promise<ChatQuoteReadingView> =>
    api.put(`/chat-quotes/requests/${id}/reading`, body).then((r) => r.data),
  approve: (id: string): Promise<ChatQuoteReadingView> => api.post(`/chat-quotes/requests/${id}/drawing/approve`, {}).then((r) => r.data),
  reopen: (id: string): Promise<ChatQuoteReadingView> => api.post(`/chat-quotes/requests/${id}/drawing/reopen`, {}).then((r) => r.data),
}
