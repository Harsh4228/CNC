// Step 3 "Ask in chat" — the shop's questions to the requester and their answers (docs/chat-quotes.md).
// TODO(ask in chat)

/** A message on a request as CellMate shows it */
export interface PeerMessage {
  id: string
  /** SHOP: a question / note from the MES · CHAT: from the CellMate user */
  direction: 'SHOP' | 'CHAT'
  author: string | null
  body: string
  createdAt: Date
}

/** The messages of these requests, oldest first */
export const messagesFor = async (_requestIds: string[]): Promise<Map<string, PeerMessage[]>> => new Map()
