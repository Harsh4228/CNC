// Dimensions tab → "Convert units": every length of the drawing (or the ticked rows) from inch to mm or back.
// Shows old → new before anything changes; the changes go into the table as edits, saved with "Save changes".
import { useMemo, useState } from 'react'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { convertRow, type Conversion, type LengthUnit } from './unitConvert'
import type { Dim } from './dimensionParts'

type Source = (d: Dim, f: string) => any

export function ConvertUnitsDialog({ open, onClose, dims, valueOf, onApply }: {
  open: boolean
  onClose: () => void
  dims: Dim[]
  /** The row's value as shown (an unsaved edit wins) */
  valueOf: Source
  onApply: (rows: { dim: Dim; conv: Extract<Conversion, { ok: true }> }[]) => void
}) {
  // Most rows are inch → suggest mm, and the other way round
  const inchRows = dims.filter(d => /^(in|inch|inches|")$/i.test(String(valueOf(d, 'unit') ?? '').trim())).length
  const [to, setTo] = useState<LengthUnit | null>(null)
  const target: LengthUnit = to ?? (inchRows > 0 ? 'mm' : 'inch')
  const from = target === 'mm' ? 'inch' : 'mm'
  const [skipped, setSkipped] = useState<Set<string>>(new Set())

  const rows = useMemo(() => dims.map(d => {
    const row = {
      dimensionType: valueOf(d, 'dimensionType'), unit: valueOf(d, 'unit'), nominalValue: valueOf(d, 'nominalValue'),
      tolerancePlus: valueOf(d, 'tolerancePlus'), toleranceMinus: valueOf(d, 'toleranceMinus'),
      upperLimit: d.upperLimit, lowerLimit: d.lowerLimit, limitType: d.limitType,
    }
    return { dim: d, row, conv: convertRow(row, target) }
  }), [dims, valueOf, target])
  const ready = rows.filter(r => r.conv.ok && !skipped.has(r.dim.id))
  const notConverted = rows.filter(r => !r.conv.ok)

  const tol = (p?: string | null, m?: string | null) => (p || m ? `${p ?? '+0'} / ${m ?? '-0'}` : '')
  const close = () => { setTo(null); setSkipped(new Set()); onClose() }

  return (
    <Modal open={open} onOpenChange={o => { if (!o) close() }} size="xl" title="Convert units"
      description="Nominal sizes and ± tolerances are converted (1 inch = 25.4 mm); the limits are worked out again when you save. Angles, threads and surface finish stay as they are."
      footer={(
        <>
          <Button variant="outline" onClick={close}>Cancel</Button>
          <Button disabled={!ready.length} onClick={() => { onApply(ready.map(r => ({ dim: r.dim, conv: r.conv as Extract<Conversion, { ok: true }> }))); close() }}>
            Convert {ready.length} dimension{ready.length === 1 ? '' : 's'} to {target}
          </Button>
        </>
      )}>
      <div className="space-y-3 text-sm">
        <div className="flex flex-wrap items-center gap-4">
          {(['mm', 'inch'] as const).map(u => (
            <label key={u} className="flex items-center gap-1.5">
              <input type="radio" checked={target === u} onChange={() => { setTo(u); setSkipped(new Set()) }} />
              {u === 'mm' ? 'inch → mm' : 'mm → inch'}
            </label>
          ))}
          <span className="text-xs text-muted-foreground">Untick a row to leave it as it is.</span>
        </div>

        {rows.some(r => r.conv.ok) ? (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-xs">
              <thead className="bg-muted/40 text-left text-muted-foreground">
                <tr>
                  <th className="w-8 px-2 py-1.5"></th>
                  <th className="px-2 py-1.5">Bal</th>
                  <th className="px-2 py-1.5">Dimension</th>
                  <th className="px-2 py-1.5 text-right">Now ({from})</th>
                  <th className="px-2 py-1.5 text-right">After ({target})</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.filter(r => r.conv.ok).map(({ dim, row, conv }) => {
                  const c = conv as Extract<Conversion, { ok: true }>
                  const on = !skipped.has(dim.id)
                  return (
                    <tr key={dim.id} className={on ? '' : 'opacity-50'}>
                      <td className="px-2 py-1"><input type="checkbox" checked={on} onChange={() => setSkipped(s => { const n = new Set(s); if (on) n.add(dim.id); else n.delete(dim.id); return n })} /></td>
                      <td className="px-2 py-1 font-mono">{dim.balloonNo ?? ''}</td>
                      <td className="px-2 py-1">{dim.dimensionName}</td>
                      <td className="px-2 py-1 text-right font-mono">
                        {row.nominalValue ?? <span className="italic text-muted-foreground">{dim.lowerLimit}–{dim.upperLimit}</span>} <span className="text-muted-foreground">{tol(row.tolerancePlus, row.toleranceMinus)}</span>
                      </td>
                      <td className="px-2 py-1 text-right font-mono font-medium">
                        {c.nominalValue} <span className="font-normal text-muted-foreground">{tol(c.tolerancePlus, c.toleranceMinus)}</span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="rounded-md border border-dashed p-4 text-center text-muted-foreground">No dimension in {from} to convert.</p>
        )}

        {notConverted.length > 0 && (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">{notConverted.length} not converted</summary>
            <ul className="mt-1 space-y-0.5 pl-4">
              {notConverted.map(r => <li key={r.dim.id}>{r.dim.balloonNo ? `#${r.dim.balloonNo} ` : ''}{r.dim.dimensionName} — {(r.conv as { reason: string }).reason}</li>)}
            </ul>
          </details>
        )}
        <p className="text-xs text-muted-foreground">Converted rows are marked not verified — check them against the drawing, tick ✓ and Save changes.</p>
      </div>
    </Modal>
  )
}
