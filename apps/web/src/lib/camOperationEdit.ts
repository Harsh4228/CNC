// Changing an operation that is already in the by-hand list: which numbers its kind has, and the checked result.
import type { CamManualKind, CamManualOperation } from './api'
import { threadsFor } from './camSettings'
import { fieldsFor, KIND_LABELS, type FieldKey } from './camWorkspace'

export const NUMBERS = { toolNo: 'Tool number', toolDia: 'Cutter Ø (mm)', rpm: 'Speed (rpm)', feed: 'Feed (mm/min)', stock: 'Stock to remove (mm)', peck: 'Peck depth (mm)', shift: 'Shift at the bottom (mm)', dwell: 'Dwell (s)', csDia: 'Countersink Ø (mm)', chamfer: 'Chamfer width (mm)' } as const
export type NumberKey = keyof typeof NUMBERS
const NUMBER_KEYS = Object.keys(NUMBERS) as NumberKey[]
const isCommon = (k: string): k is CamManualKind => k in KIND_LABELS

/** Which numbers the editor shows for an operation: the kind's own fields, or the basic four for the rarer kinds */
export function editableNumbers(op: CamManualOperation): NumberKey[] {
  if (!isCommon(op.kind)) return ['toolNo', 'toolDia', 'rpm', 'feed']
  const g = fieldsFor(op.kind)
  const keys = [...g.tool, ...g.cutting, ...g.advanced] as FieldKey[]
  return NUMBER_KEYS.filter(k => keys.includes(k))
}

export type OperationEditForm = Record<NumberKey, string> & { thread: string; side: 'A' | 'B'; walls: boolean; leftHand: boolean; features: string[] }
const shown = (n: number | undefined) => (n === undefined ? '' : String(n))
export const formOfOperation = (op: CamManualOperation): OperationEditForm => ({
  toolNo: shown(op.toolNo), toolDia: shown(op.toolDia), rpm: shown(op.rpm), feed: shown(op.feed), stock: shown(op.stock), peck: shown(op.peck), shift: shown(op.shift),
  dwell: shown(op.dwell), csDia: shown(op.csDia), chamfer: shown(op.chamfer), thread: op.thread?.name ?? '', side: op.side ?? 'A', walls: !!op.walls, leftHand: !!op.leftHand, features: op.features,
})

/** The changed operation, or what is wrong in plain words. Values that do not belong to this kind are left as they were. */
export function applyOperationEdit(op: CamManualOperation, f: OperationEditForm, dia: number | null): { op: CamManualOperation } | { error: string } {
  const out: CamManualOperation = { ...op, features: f.features }
  for (const k of editableNumbers(op)) {
    const raw = f[k].trim().replace(',', '.')
    if (raw === '') {
      if (k === 'toolNo') return { error: 'Give the tool number.' }
      delete out[k]
      continue
    }
    const n = Number(raw)
    if (!Number.isFinite(n) || n < 0) return { error: `${NUMBERS[k].replace(/ \(.*\)/, '')} must be a number, 0 or more.` }
    out[k] = n
  }
  if (!Number.isInteger(out.toolNo) || out.toolNo < 1 || out.toolNo > 99) return { error: 'The tool number must be a whole number from 1 to 99.' }
  if (['MILL', 'FACE', 'CHAMFER'].includes(op.kind) && !out.toolDia) return { error: 'Give the cutter diameter.' }
  if (op.kind === 'CSINK' && !out.csDia) return { error: 'Give the countersink diameter.' }
  if (op.kind !== 'FACE' && isCommon(op.kind) && !f.features.length) return { error: 'Nothing is chosen: add a hole or pocket.' }
  if (op.kind === 'FACE') out.side = f.side
  if (op.kind === 'MILL') { if (f.walls) out.walls = true; else delete out.walls }
  if (op.kind === 'TAP') {
    const t = threadsFor(dia ?? 0).find(x => x.name === f.thread)
    if (t) out.thread = { name: t.name, pitch: t.pitch }
    else if (!op.thread) return { error: 'Choose the thread.' }
    if (f.leftHand) out.leftHand = true; else delete out.leftHand
  }
  return { op: out }
}

