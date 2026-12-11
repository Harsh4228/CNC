/** "1,234.5 kg" — scrap is always weighed in kilograms. */
export const kg = (v: number | string | null | undefined) =>
  `${Number(v ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 3 })} kg`

export type SoScrapStatus = 'NOT_STARTED' | 'PARTIAL' | 'COMPLETE' | 'OVER'

export const SO_STATUS: Record<SoScrapStatus, { label: string; variant: 'outline' | 'warning' | 'success' | 'info' }> = {
  NOT_STARTED: { label: 'Not started', variant: 'outline' },
  PARTIAL: { label: 'In progress', variant: 'warning' },
  COMPLETE: { label: 'Complete', variant: 'success' },
  OVER: { label: 'More than planned', variant: 'info' },
}

export const TXN_COLOR: Record<string, string> = {
  PRODUCED: 'bg-green-100 text-green-800',
  SOLD: 'bg-red-100 text-red-800',
  ADJUSTMENT: 'bg-yellow-100 text-yellow-800',
}

export const SOURCE_LABEL: Record<string, string> = { MACHINING: 'Machining', REJECTION: 'Rejected pieces', OFFCUT: 'Bar leftover ends' }
