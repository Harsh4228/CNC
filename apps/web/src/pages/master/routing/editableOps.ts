// Operations as edited on screen: blank ones, from the saved routing, and the tool checks the server would refuse.
import type { RoutingOperation, OperationTool, OperationGauge } from '@/types'
import { pocketNumber } from '@/lib/stepTime'

/** Radix Select can't use '' as an item value: this stands for "none" */
export const NONE = '__none__'

export interface EditableOp extends Omit<RoutingOperation, 'tools' | 'gauges'> {
  _tempId?: string
  tools: OperationTool[]
  gauges: OperationGauge[]
}

export const tempId = () => Math.random().toString(36).slice(2)
export const blankOp = (routingId: string): EditableOp => ({
  id: '', _tempId: tempId(), routingId, sequence: 0, operationId: '', workType: 'MACHINE', isExternal: false, settingApprovalRequired: true, tools: [], gauges: [],
})
export const blankGauge = (): OperationGauge => ({ parameter: '', unit: 'mm', checkFrequency: 'FIRST_PIECE' })

export const num = (v: unknown) => (v === '' || v === null || v === undefined ? undefined : Number(v))
const blank = (v: unknown) => v === null || v === undefined || v === ''
export const fromRouting = (routing: any): EditableOp[] => (routing?.operations ?? []).map((op: any) => ({ ...op, tools: op.tools ?? [], gauges: op.gauges ?? [] }))

/** What the server would refuse, said in the words of the screen. */
export const toolProblem = (ops: EditableOp[]): string | null => {
  for (const [i, op] of ops.entries()) {
    if (op.isExternal || (op.workType && op.workType !== 'MACHINE')) continue
    const seen = new Set<number>()
    for (const t of op.tools) {
      const pocket = pocketNumber(t.toolPosition)
      const where = `Operation ${i + 1}${pocket !== null ? `, pocket ${pocket}` : ''}`
      if (!t.toolId && t.insertId) return `${where}: pick the tool that holds the insert`
      if (!t.toolId) continue
      if (pocket !== null && seen.has(pocket)) return `${where}: this pocket is used twice`
      if (pocket !== null) seen.add(pocket)
      if (t.insertId && !t.expectedLifePieces && blank(t.costPerPiece)) return `${where}: enter the pieces per edge of the insert`
    }
  }
  return null
}
