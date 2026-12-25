// Ask in chat. Default export: staff routes (inside staffRoutes, under /chat-quotes). messagesPeerRoutes: signed
// calls from CellMate (inside peerRoutes, under /chat-link). TODO(ask in chat)
import { Router } from 'express'

const messagesRoutes = Router()
export const messagesPeerRoutes = Router()

export default messagesRoutes
