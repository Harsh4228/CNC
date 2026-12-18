// Which batch actions are open for a status, and which ONE is the primary button (the rest go in a "More" menu).
export type WoActionKey = 'release' | 'resume' | 'reports' | 'finishedGoods' | 'return' | 'hold' | 'cancel'

export interface WoActionInput {
  status: string
  canEdit: boolean
  fgAvailable: number
}

export interface WoActionPlan { primary: WoActionKey | null; more: WoActionKey[] }

/** One primary action for the state of the batch; everything else is secondary. */
export function planWoActions({ status, canEdit, fgAvailable }: WoActionInput): WoActionPlan {
  const live = ['PLANNED', 'RELEASED', 'IN_PROGRESS']
  const open: WoActionKey[] = []
  if (canEdit && status === 'PLANNED') open.push('release')
  if (canEdit && status === 'ON_HOLD') open.push('resume')
  if (canEdit && fgAvailable > 0 && ['RELEASED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED'].includes(status)) open.push('finishedGoods')
  if (status !== 'CANCELLED') open.push('reports')
  if (canEdit && ['RELEASED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED'].includes(status)) open.push('return')
  if (canEdit && live.includes(status)) open.push('hold')
  if (canEdit && [...live, 'ON_HOLD'].includes(status)) open.push('cancel')
  const primary = open.find((k) => k === 'release' || k === 'resume' || k === 'finishedGoods') ?? (open.includes('reports') ? 'reports' : null)
  return { primary, more: open.filter((k) => k !== primary) }
}
