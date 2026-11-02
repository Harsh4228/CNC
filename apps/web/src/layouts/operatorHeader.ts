import { createContext, useContext } from 'react'

/**
 * The slot in the operator layout's top header that a page can fill (with createPortal) — the task screen puts its
 * job title there. While the slot has content the layout hides its "Shop Floor" title (and, on narrow screens, the
 * operator name and shift) to make room.
 */
export const OperatorHeaderSlot = createContext<HTMLElement | null>(null)

export const useOperatorHeaderSlot = () => useContext(OperatorHeaderSlot)
