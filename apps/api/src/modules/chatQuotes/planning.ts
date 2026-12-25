// Step 4 + 5 — the routing of a chat quote request with tools, inserts and market prices, the best quote, and the
// automatic send once the drawing and the routing are approved and nothing is unpriced (docs/chat-quotes.md).
// TODO(step 4/5)

/** The drawing was approved: draft the routing (AI) in the background. Never throws. */
export const startPlanning = async (_requestId: string, _userId: string | null): Promise<void> => {}
