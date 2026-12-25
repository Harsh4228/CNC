// Props every card on the chat quote detail page gets (ChatQuoteDetail.tsx renders them)
import type { ChatQuoteDetail } from '@/lib/api'

export interface ChatQuoteCardProps {
  request: ChatQuoteDetail
  /** chatquotes.edit */
  canEdit: boolean
  /** Reload the request (after an action) */
  onChanged: () => void
}
