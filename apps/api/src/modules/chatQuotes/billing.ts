// Step 7 — pay as you use: each chat quote carries its own bill (its AI + the quotation fee) (docs/chat-quotes.md).
// TODO(step 7)
import type { db } from '@/config/database'

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** AI calls of one request are billed to this ref (ai_usage.ref) */
export const quoteRef = (requestId: string) => `chat_quote:${requestId}`

/** The quotation fee, once per request: called inside sendQuote's transaction */
export const recordQuoteFee = async (_tx: Tx, _requestId: string, _revision: number, _userId: string | null): Promise<void> => {}
