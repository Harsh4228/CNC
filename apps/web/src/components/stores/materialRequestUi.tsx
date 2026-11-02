// Shared bits of the material-request screens (operator Material tab and Stores → Material Requests).
import { CheckCircle2, Clock, Undo2, XCircle } from 'lucide-react'
import { cn, isPieceUnit } from '@/lib/utils'
import type { MaterialRequestStatus } from '@/types/materialRequests'

/** "12.5 KG", "200 PCS" — no trailing zeros */
export function qtyText(qty: number | string | null | undefined, unit?: string | null) {
  const n = Number(qty ?? 0)
  const v = isPieceUnit(unit) ? Math.round(n).toLocaleString('en-IN') : n.toLocaleString('en-IN', { maximumFractionDigits: 3 })
  return `${v} ${(unit ?? '').toUpperCase()}`.trim()
}

export const STATUS_UI: Record<MaterialRequestStatus, { label: string; icon: React.ElementType; pill: string; bar: string }> = {
  PENDING: { label: 'Waiting for stores', icon: Clock, pill: 'bg-amber-100 text-amber-800', bar: 'border-l-amber-400' },
  ISSUED: { label: 'Issued', icon: CheckCircle2, pill: 'bg-emerald-100 text-emerald-800', bar: 'border-l-emerald-500' },
  REJECTED: { label: 'Rejected', icon: XCircle, pill: 'bg-red-100 text-red-700', bar: 'border-l-red-500' },
  CANCELLED: { label: 'Cancelled', icon: Undo2, pill: 'bg-slate-100 text-slate-600', bar: 'border-l-slate-300' },
}

export function RequestStatusPill({ status, className }: { status: MaterialRequestStatus; className?: string }) {
  const s = STATUS_UI[status]
  const Icon = s.icon
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold', s.pill, className)}>
      <Icon className="h-3.5 w-3.5" />{s.label}
    </span>
  )
}

/** Stock level next to a material: green when it covers the quantity, amber when short, red when none */
export function StockText({ available, need, unit, className }: { available: number | string; need?: number; unit: string; className?: string }) {
  const a = Number(available)
  const tone = a <= 0 ? 'text-red-600' : need && a < need ? 'text-amber-600' : 'text-emerald-700'
  return <span className={cn('font-medium', tone, className)}>{a <= 0 ? 'Out of stock' : `${qtyText(a, unit)} in stock`}</span>
}
