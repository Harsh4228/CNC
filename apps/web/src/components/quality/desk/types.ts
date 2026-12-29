// Types and small helpers shared by Quality → Production Check and its dialogs.
export type Counts = { ok: number; ng: number }
export type Cell = { status: string; opOk: number; opNg: number; qcOk: number; qcNg: number; edits: number }
export type DeskPiece = {
  id: string; pieceNo: number; serialNo: string; status: string; rejectReason: string | null
  cells: Record<string, Cell>; looseQc: Counts
  decision: { decision: string; reason: string | null; at: string } | null
}
export type Setup = {
  id: string; sequence: number; name: string; isExternal: boolean
  /** The dimensions measured at this setup (as the drawing assigns them to the routing step) */
  dimensionIds: string[]
  counts: { queued: number; inProcess: number; ok: number; rejected: number; rework: number; atVendor: number }
}
export type Dimension = { id: string; balloonNo: string | null; name: string; unit: string | null; lower: number | null; upper: number | null; nominal: number | null }
export type Grid = {
  lot: { id: string; lotNo: string; qty: number; woId: string; woNo: string; woStatus: string; itemId: string | null; itemCode: string | null; itemName: string | null }
  dimensions: Dimension[]; canChange: boolean; canCorrect: boolean; blockedReason: string | null
  setups: Setup[]; pieces: DeskPiece[]
}
export type BatchRow = {
  lotId: string; woId: string; batchNo: string; status: string; qty: number; createdAt: string
  itemId: string; itemCode: string; itemName: string; ok: number; inProcess: number; rework: number; rejected: number; stockLots: string | null
}
export type DeskAction = 'OK' | 'REWORK' | 'REWORK_ONE' | 'REJECT' | 'MOVE'

export const ACTION: Record<DeskAction, { label: string; done: string }> = {
  OK: { label: 'Set OK here', done: 'set OK' },
  REWORK: { label: 'Rework from here, all later setups too', done: 'sent for rework (this and all later setups)' },
  REWORK_ONE: { label: 'Rework this setup only', done: 'sent for rework (this setup only)' },
  REJECT: { label: 'Reject here', done: 'rejected' },
  MOVE: { label: 'Move to here', done: 'moved' },
}

/** OK / NG of a typed value against the limits (null = nothing to judge) */
export const judge = (v: string, lower: number | null, upper: number | null): 'OK' | 'NG' | null => {
  if (v.trim() === '' || (lower === null && upper === null)) return null
  const n = Number(v)
  if (!Number.isFinite(n)) return null
  if (lower !== null && n < lower - 1e-9) return 'NG'
  if (upper !== null && n > upper + 1e-9) return 'NG'
  return 'OK'
}
export const limitsText = (d: Pick<Dimension, 'lower' | 'upper' | 'nominal'>) =>
  d.lower !== null && d.upper !== null ? `${d.lower} – ${d.upper}` : d.lower !== null ? `min ${d.lower}` : d.upper !== null ? `max ${d.upper}` : d.nominal !== null ? String(d.nominal) : 'OK / NG'
export type Reading = { measured: number | null; text: string | null; result: string | null } | null
export const readingText = (r: Reading) => (r ? (r.measured !== null ? String(r.measured) : r.text ?? '-') : '-')
/** The row to send for a typed value: a number when it is one and the dimension has limits, else OK / NG text */
export const toReadingValue = (v: string, d: Pick<Dimension, 'lower' | 'upper'>) => {
  const attribute = d.lower === null && d.upper === null
  return attribute || !Number.isFinite(Number(v)) ? { measuredText: v.trim().toUpperCase() } : { measured: Number(v) }
}

export const SETUP_LEGEND = [
  { tone: 'OK', label: 'Done OK' }, { tone: 'IN_PROCESS', label: 'Working' }, { tone: 'QUEUED', label: 'Waiting' },
  { tone: 'REWORK', label: 'Rework' }, { tone: 'REJECTED', label: 'Rejected' },
]

/** The status key of a piece's overall state, for a filter chip count */
export const pieceIs = (p: DeskPiece, key: string) =>
  key === 'all' ? true : key === 'working' ? p.status === 'IN_PROCESS' : key === 'ok' ? p.status === 'OK'
    : key === 'rework' ? p.status === 'REWORK' : key === 'rejected' ? ['REJECTED', 'SCRAPPED'].includes(p.status)
      : key === 'ng' ? Object.values(p.cells).some((c) => c.opNg + c.qcNg > 0) : true

export const PIECE_FILTERS = [
  { key: 'all', label: 'All' }, { key: 'working', label: 'Working' }, { key: 'ok', label: 'Finished OK' },
  { key: 'rework', label: 'Rework' }, { key: 'rejected', label: 'Rejected' }, { key: 'ng', label: 'Out of limits' },
]
