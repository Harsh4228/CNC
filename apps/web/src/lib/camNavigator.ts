// The operation navigator (NX "operation navigator"): the same list seen in program order, by tool or by feature,
// with the number of tool changes. Pure functions; the list itself is never reordered here.
import type { CamManualOperation } from './api'

export type NavView = 'order' | 'tool' | 'feature'
export const NAV_VIEWS: { key: NavView; label: string; help: string }[] = [
  { key: 'order', label: 'Program order', help: 'The order the machine cuts them. Move operations here.' },
  { key: 'tool', label: 'By tool', help: 'Each tool with all the work it does, to see how often tools are changed.' },
  { key: 'feature', label: 'By feature', help: 'Each hole or pocket with everything that is done to it.' },
]

export interface NavItem { index: number; op: CamManualOperation }
export interface NavGroup { key: string; title: string; items: NavItem[] }

export const isOff = (o: CamManualOperation) => o.suppressed === true

/** Tool changes the machine makes: one each time the tool differs from the one before it. Switched-off operations are skipped; the first tool load counts. */
export function toolChanges(ops: CamManualOperation[]): number {
  let last: number | null = null, changes = 0
  for (const o of ops) {
    if (isOff(o)) continue
    if (o.toolNo !== last) changes++
    last = o.toolNo
  }
  return changes
}

/** Tool changes if all the work of one tool were done together (the fewest possible): the number of different tools in use */
export const fewestToolChanges = (ops: CamManualOperation[]) => new Set(ops.filter(o => !isOff(o)).map(o => o.toolNo)).size

const featureOrder = (a: string, b: string) => (a[0] === b[0] ? Number(a.slice(1)) - Number(b.slice(1)) : a[0] < b[0] ? -1 : 1)

export function navigate(ops: CamManualOperation[], view: NavView, nameOf: (id: string) => string): NavGroup[] {
  const items = ops.map((op, index) => ({ index, op }))
  if (view === 'order') return [{ key: 'all', title: 'All operations', items }]
  if (view === 'tool') {
    const nos = [...new Set(ops.map(o => o.toolNo))].sort((a, b) => a - b)
    return nos.map(no => ({ key: `T${no}`, title: `T${no}`, items: items.filter(i => i.op.toolNo === no) }))
  }
  const ids = [...new Set(ops.flatMap(o => o.features))].sort(featureOrder)
  const groups = ids.map(id => ({ key: id, title: nameOf(id), items: items.filter(i => i.op.features.includes(id)) }))
  const whole = items.filter(i => !i.op.features.length)
  return whole.length ? [...groups, { key: 'whole', title: 'Whole part', items: whole }] : groups
}
