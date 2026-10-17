import { useEffect, useRef, useState } from 'react'
import { Input } from '@/components/ui/input'

// Rejection is entered and shown as pieces ("2 rejected in every 100 pcs"); the API keeps a percentage.

const round = (v: number, dp: number) => Math.round(v * 10 ** dp) / 10 ** dp

/** 2 → "2 in 100 pcs", 0.5 → "1 in 200 pcs", 1.25 → "5 in 400 pcs", 0 → "none" (whole pieces where possible). */
export function rejectionText(pct: number | string | null | undefined): string {
  const p = Number(pct)
  if (!(p > 0)) return 'none'
  if (p < 1 && Math.abs(100 / p - Math.round(100 / p)) < 0.05) return `1 in ${Math.round(100 / p)} pcs`
  for (const batch of [100, 200, 300, 400, 500, 1000]) {
    const pieces = (p * batch) / 100
    if (Math.abs(pieces - Math.round(pieces)) < 0.05) return `${Math.round(pieces)} in ${batch} pcs`
  }
  return `${round(p, 1)} in 100 pcs`
}

/** Rejected pieces for a given batch size, from the percentage ('' when no percentage). */
const piecesFor = (pct: string, per: number) => (pct === '' || pct === undefined ? '' : String(round((Number(pct) * per) / 100, 2)))

/**
 * "[2] rejected in every [100] pcs". value / onChange carry the percentage as a string ('' = not set, the
 * placeholder percentage applies).
 */
export function RejectionInput({ value, onChange, placeholderPct, disabled }: {
  value: string
  onChange: (pct: string) => void
  placeholderPct?: number | string | null
  disabled?: boolean
}) {
  const [per, setPer] = useState('100')
  const [pieces, setPieces] = useState(() => piecesFor(value, 100))
  // The percentage this input last sent; anything else arriving in `value` came from outside (reset / load)
  const sent = useRef(value)
  useEffect(() => {
    if (value !== sent.current) { sent.current = value; setPieces(piecesFor(value, Number(per) || 100)) }
  }, [value]) // eslint-disable-line react-hooks/exhaustive-deps

  const emit = (rej: string, batch: string) => {
    const r = Number(rej), b = Number(batch)
    const pct = rej === '' ? '' : b > 0 && r >= 0 ? String(Math.min(round((r / b) * 100, 2), 50)) : ''
    sent.current = pct
    onChange(pct)
  }
  const placeholder = placeholderPct === null || placeholderPct === undefined || placeholderPct === ''
    ? '0' : piecesFor(String(placeholderPct), Number(per) || 100)

  return (
    <div className="flex items-center gap-1.5 text-sm">
      <Input className="h-9 w-20" type="number" min="0" step="1" value={pieces} placeholder={placeholder} disabled={disabled}
        onChange={(e) => { setPieces(e.target.value); emit(e.target.value, per) }} />
      <span className="whitespace-nowrap text-muted-foreground">rejected in every</span>
      <Input className="h-9 w-20" type="number" min="1" step="1" value={per} disabled={disabled}
        onChange={(e) => { setPer(e.target.value); emit(pieces, e.target.value) }} />
      <span className="text-muted-foreground">pcs</span>
    </div>
  )
}
