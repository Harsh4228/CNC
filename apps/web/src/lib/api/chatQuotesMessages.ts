// API calls: chat quotations — Ask in chat (docs/chat-quotes.md, step 3). Import from '@/lib/api'.
import api from './client'

/** A message on a chat quote request: SHOP = a question from the MES, CHAT = from the requester in CellMate */
export interface ChatQuoteMessage {
  id: string
  direction: 'SHOP' | 'CHAT'
  author: string | null
  body: string
  createdAt: string
}

/** Longest message (same as the API) */
export const CHAT_QUOTE_MESSAGE_MAX = 4000

export const chatQuotesMessagesApi = {
  /** The thread, oldest first */
  list: (requestId: string): Promise<ChatQuoteMessage[]> =>
    api.get(`/chat-quotes/requests/${requestId}/messages`).then((r) => r.data),
  /** Ask in chat: the request waits for the answer (NEED_INFO) */
  ask: (requestId: string, body: string): Promise<{ message: ChatQuoteMessage; status: string; requestedBy: string; requestedByName: string | null }> =>
    api.post(`/chat-quotes/requests/${requestId}/messages`, { body }).then((r) => r.data),
}
