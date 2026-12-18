/**
 * Work zero by hand: per side, where X0 Y0 and Z0 are. Default is the part axis and the outer face. The zero can be a
 * corner of the block, the centre of a hole, typed numbers, or a click on the model (a flat face also sets Z0).
 */
import { Crosshair } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import type { CamFeature, CamZero, CamZeroChoice, Point3 } from '@/lib/api'
import { zeroText } from '@/lib/camZero'

const SELECT = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm'
const CORNERS = { XMIN_YMIN: 'Low X, low Y', XMAX_YMIN: 'High X, low Y', XMIN_YMAX: 'Low X, high Y', XMAX_YMAX: 'High X, high Y' } as const

export type ZeroPick = 'A' | 'B' | null

export function ZeroPanel({ zero, onChange, features, block, picking, onPick, point, onUsePoint }: {
  zero: CamZero; onChange: (z: CamZero) => void; features: CamFeature[]; block: boolean; picking: ZeroPick; onPick: (side: ZeroPick) => void
  /** A corner, centre or edge point taken in the model view with 'Use this point' (X Y and the height as the machine sees it), and what to do with it */
  point?: Point3 | null; onUsePoint?: (side: 'A' | 'B') => void
}) {
  const sides = (['A', 'B'] as const).filter(side => side === 'A' || features.some(f => f.side === 'B') || block)
  return (
    <div className="rounded-md border p-3">
      <p className="mb-1 text-sm font-semibold">Work zero (where X0 Y0 Z0 is)</p>
      <p className="mb-2 text-xs text-muted-foreground">Normally the part axis and the outer face. Move it to where you touch off on the machine, and every position in the program follows. Set the work offset on the machine to the same point.</p>
      <div className="space-y-3">
        {sides.map((side) => {
          const c: CamZeroChoice = zero[side] ?? {}
          const set = (patch: CamZeroChoice) => onChange({ ...zero, [side]: { ...c, ...patch } })
          const kind = c.xy?.from ?? 'AXIS'
          const holes = features.filter(f => f.kind === 'HOLE' && f.side === side)
          return (
            <div key={side} className="rounded-md bg-muted/40 p-2">
              <p className="mb-2 text-sm"><b>Side {side}</b> · {zeroText(zero[side])}</p>
              <div className="grid items-end gap-3 sm:grid-cols-3 lg:grid-cols-6">
                <FormField label="X0 Y0 at">
                  <select aria-label={`X0 Y0 on side ${side}`} className={SELECT} value={kind}
                    onChange={(e) => {
                      const v = e.target.value
                      if (v === 'AXIS') set({ xy: { from: 'AXIS' } })
                      else if (v === 'CORNER') set({ xy: { from: 'CORNER', corner: 'XMIN_YMIN' } })
                      else if (v === 'HOLE') set({ xy: holes[0] ? { from: 'HOLE', hole: holes[0].id } : { from: 'AXIS' } })
                      else set({ xy: { from: 'POINT', x: c.xy?.from === 'POINT' ? c.xy.x : 0, y: c.xy?.from === 'POINT' ? c.xy.y : 0 } })
                    }}>
                    <option value="AXIS">Part axis</option>
                    <option value="CORNER">Corner of the block</option>
                    <option value="HOLE" disabled={!holes.length}>Centre of a hole</option>
                    <option value="POINT">X and Y typed or picked</option>
                  </select>
                </FormField>
                {c.xy?.from === 'CORNER' && (
                  <FormField label="Corner">
                    <select aria-label={`Corner on side ${side}`} className={SELECT} value={c.xy.corner} onChange={e => set({ xy: { from: 'CORNER', corner: e.target.value as keyof typeof CORNERS } })}>
                      {Object.entries(CORNERS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                    </select>
                  </FormField>
                )}
                {c.xy?.from === 'HOLE' && (
                  <FormField label="Hole">
                    <select aria-label={`Hole on side ${side}`} className={SELECT} value={c.xy.hole} onChange={e => set({ xy: { from: 'HOLE', hole: e.target.value } })}>
                      {holes.map(h => <option key={h.id} value={h.id}>{h.label}</option>)}
                    </select>
                  </FormField>
                )}
                {c.xy?.from === 'POINT' && (
                  <>
                    <FormField label="X from the axis"><Input type="number" step="0.001" value={c.xy.x} onChange={e => set({ xy: { from: 'POINT', x: Number(e.target.value), y: c.xy?.from === 'POINT' ? c.xy.y : 0 } })} /></FormField>
                    <FormField label="Y from the axis"><Input type="number" step="0.001" value={c.xy.y} onChange={e => set({ xy: { from: 'POINT', y: Number(e.target.value), x: c.xy?.from === 'POINT' ? c.xy.x : 0 } })} /></FormField>
                  </>
                )}
                <FormField label="Z0 below the outer face (mm)">
                  <Input type="number" min={0} step="0.001" aria-label={`Z0 depth on side ${side}`} value={c.z ? -c.z : 0} onChange={e => set({ z: -Math.abs(Number(e.target.value) || 0) })} />
                </FormField>
                <div className="flex gap-2">
                  <Button size="sm" variant={picking === side ? 'default' : 'outline'} onClick={() => onPick(picking === side ? null : side)}>
                    <Crosshair className="mr-1 h-3.5 w-3.5" />{picking === side ? 'Click the model…' : 'Pick on model'}
                  </Button>
                  {point && onUsePoint && <Button size="sm" variant="outline" onClick={() => onUsePoint(side)} title="Takes X, Y and Z0 from the point you picked on the model">Use the picked point</Button>}
                  {(zero[side]) && <Button size="sm" variant="ghost" onClick={() => onChange({ ...zero, [side]: undefined })}>Reset</Button>}
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
