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

export const chatQuotesApi = {
  getLink: (): Promise<ChatLink> => api.get('/chat-quotes/link').then((r) => r.data),
  /** Connect / Regenerate: a new QR code (any older link ends) */
  startPairing: (): Promise<{ link: ChatLink; code: string; qrSvg: string }> => api.post('/chat-quotes/link', {}).then((r) => r.data),
  confirmLink: (code: string): Promise<ChatLink> => api.post('/chat-quotes/link/confirm', { code }).then((r) => r.data),
  disconnect: (): Promise<ChatLink> => api.delete('/chat-quotes/link').then((r) => r.data),
}
