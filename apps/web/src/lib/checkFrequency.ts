// How often a step's check is done (operation_gauges.check_frequency): a number = every N pieces (1 = every piece);
// FIRST_PIECE or empty = only the first piece of the setup.

export const FIRST_PIECE = 'FIRST_PIECE'

export const frequencyKind = (f: string | null | undefined): 'FIRST' | 'EVERY' | 'N' => {
  const n = Number(f)
  if (!f || f === FIRST_PIECE || !Number.isFinite(n) || n < 1) return 'FIRST'
  return n === 1 ? 'EVERY' : 'N'
}

/** "First piece" / "Every piece" / "Every 10 pcs" */
export const frequencyText = (f: string | null | undefined) => {
  const k = frequencyKind(f)
  return k === 'FIRST' ? 'First piece' : k === 'EVERY' ? 'Every piece' : `Every ${Number(f)} pcs`
}
