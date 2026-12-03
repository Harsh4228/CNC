// Where an instrument is now — each one is a single piece, so its "stock" is its state: in the store, issued to
// someone, out for calibration, or not in use. One place for the list, the stock view and the instrument page.
import type { Gauge } from '@/types'

export type WhereKey = 'store' | 'issued' | 'calibration' | 'retired'
export const WHERE: Record<WhereKey, { label: string; cls: string }> = {
  store: { label: 'In store', cls: 'border-green-200 bg-green-50 text-green-800' },
  issued: { label: 'Issued', cls: 'border-sky-200 bg-sky-50 text-sky-800' },
  calibration: { label: 'Out for calibration', cls: 'border-amber-200 bg-amber-50 text-amber-800' },
  retired: { label: 'Not in use', cls: 'border-border bg-muted text-muted-foreground' },
}

export const whereOf = (g: Pick<Gauge, 'isActive' | 'heldBy' | 'calibrationStatus'>): WhereKey =>
  !g.isActive ? 'retired' : g.calibrationStatus === 'IN_CALIBRATION' ? 'calibration' : g.heldBy ? 'issued' : 'store'

/** Days to the due date (negative = overdue); null without a due date */
export const daysToDue = (g: Pick<Gauge, 'nextCalibrationDue'>) =>
  g.nextCalibrationDue ? Math.ceil((new Date(g.nextCalibrationDue).getTime() - Date.now()) / 86_400_000) : null
