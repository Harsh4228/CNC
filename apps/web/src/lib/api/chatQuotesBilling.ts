// API calls: chat quotations — Step 7: billing (pay as you use: each quote's AI + the quotation fee, billed to the
// company monthly by hand). Import from '@/lib/api'.
import api from './client'

/** One AI step used on a quote ("drawing extraction", "routing"…) */
export interface ChatQuoteAiLine { task: string; kind: string | null; calls: number; inr: number }

/** What one quote request costs the company */
export interface ChatQuoteCost {
  requestId: string
  requestNo: string
  aiCalls: number
  aiInr: number
  /** The quotation fee charged (0 = not charged) */
  feeInr: number
  /** AI + fee charged */
  totalInr: number
  lines: ChatQuoteAiLine[]
  feeCharged: boolean
  feeChargedAt: string | null
  feeRevision: number | null
  /** Still to be charged when the quotation is sent (0 = nothing more) */
  feePendingInr: number
  /** The fee today */
  feeNowInr: number
}

/** The company's chat quote month */
export interface ChatQuoteBillingMonth {
  month: string
  current: boolean
  feeNowInr: number
  requests: number
  quotationsSent: number
  quotesCharged: number
  feesInr: number
  aiCalls: number
  aiInr: number
  /** fees + chat-quote AI */
  totalInr: number
  rows: { id: string; requestNo: string; partName: string; customerName: string; status: string; aiCalls: number; aiInr: number; feeInr: number; totalInr: number; feeChargedAt: string | null }[]
}

export const chatQuotesBillingApi = {
  /** What this quote costs: AI used by step + the quotation fee */
  cost: (id: string): Promise<ChatQuoteCost> => api.get(`/chat-quotes/requests/${id}/cost`).then((r) => r.data),
  /** The month (YYYY-MM, company clock; default this month) */
  month: (month?: string): Promise<ChatQuoteBillingMonth> => api.get('/chat-quotes/billing', { params: month ? { month } : {} }).then((r) => r.data),
}
