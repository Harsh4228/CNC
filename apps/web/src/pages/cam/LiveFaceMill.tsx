/**
 * Lathe live tooling, part three: pockets and slots wider than the tool and off the axis, made with the Y axis or with
 * polar interpolation (G12.1 on Fanuc / Mitsubishi, G112 on Haas). Plain G01 moves of the tool centre. Off until switched on.
 * Listed by the person (the model does not carry them). Which control is chosen in the CAM settings; the M-codes are the
 * live tooling words above.
 */
import { useState } from 'react'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import type { CamFaceMill, CamFaceMillItem } from '@/lib/camSettings'

function Num({ value, onChange, label }: { value: number; onChange: (n: number) => void; label: string }) {
  const [text, setText] = useState(String(value))
  return (
    <Input aria-label={label} type="number" inputMode="decimal" step="any" value={text}
      onChange={(e) => { setText(e.target.value); const n = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(n)) onChange(n) }} />
  )
}
const sel = 'h-9 w-full rounded-md border bg-background px-2 text-sm'
const btn = 'h-9 rounded-md border px-3 text-sm'

export function LiveFaceMill({ value: v, onChange }: { value: CamFaceMill; onChange: (v: CamFaceMill) => void }) {
  const set = (patch: Partial<CamFaceMill>) => onChange({ ...v, ...patch })
  const item = (i: number, patch: Partial<CamFaceMillItem>) => set({ items: v.items.map((x, j) => (j === i ? { ...x, ...patch } : x)) })
  const polar = v.mode === 'POLAR'
  return (
    <div>
      <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={v.on} onChange={e => set({ on: e.target.checked })} />Live tool pockets and slots wider than the tool (Y axis or polar interpolation)</label>
      {v.on && (
        <>
          <p className="mt-1 text-xs text-muted-foreground">
            Plain G01 moves of the tool centre, no cutter compensation, no arcs (round corners are the tool&apos;s own radius). Y axis: needs a lathe with a Y axis.
            Polar: the control turns X and a hypothetical axis into X and C (Fanuc and Mitsubishi G12.1 / G13.1, Haas G112 / G113), so no Y axis is needed; it can cut
            across the centre. Pockets on the outside need the Y axis. The control is chosen in the CAM settings; the M-codes are the live tooling words above.
          </p>
          <div className="mt-2 grid grid-cols-2 gap-3 xl:grid-cols-4">
            <FormField label="Method"><select aria-label="Pocket method" className={sel} value={v.mode} onChange={e => set({ mode: e.target.value as CamFaceMill['mode'] })}><option value="Y_AXIS">Y axis</option><option value="POLAR">Polar interpolation</option></select></FormField>
            <FormField label="Pocket tool"><Input value={v.tool} maxLength={5} onChange={e => set({ tool: e.target.value.toUpperCase() })} /></FormField>
            <FormField label="End mill diameter (mm)"><Num label="Pocket tool diameter" value={v.dia} onChange={n => set({ dia: n })} /></FormField>
            <FormField label="Speed (rpm)"><Num label="Pocket speed" value={v.rpm} onChange={n => set({ rpm: n })} /></FormField>
            <FormField label="Feed (mm/min)"><Num label="Pocket feed" value={v.feed} onChange={n => set({ feed: n })} /></FormField>
            <FormField label="Plunge feed (mm/min)"><Num label="Pocket plunge feed" value={v.plungeFeed} onChange={n => set({ plungeFeed: n })} /></FormField>
            <FormField label="Step down per pass (mm)"><Num label="Pocket pass depth" value={v.passDepth} onChange={n => set({ passDepth: n })} /></FormField>
            <FormField label="Step between rows (mm)" hint="Not more than the tool"><Num label="Pocket stepover" value={v.stepover} onChange={n => set({ stepover: n })} /></FormField>
            <FormField label="Tool cutting reach (mm)"><Num label="Pocket reach" value={v.reach} onChange={n => set({ reach: n })} /></FormField>
            {polar ? (
              <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={v.polarXDiameter} onChange={e => set({ polarXDiameter: e.target.checked })} />X is a diameter in polar mode (Fanuc; Haas is always radius)</label>
            ) : (
              <>
                <FormField label="Y travel each side (mm)" hint="Haas: 50.8"><Num label="Y travel" value={v.yTravel} onChange={n => set({ yTravel: n })} /></FormField>
                <FormField label="X below centre (mm)" hint="0 = cannot"><Num label="X below centre" value={v.xBelow} onChange={n => set({ xBelow: n })} /></FormField>
              </>
            )}
          </div>
          {v.items.length === 0 && <p className="mt-2 text-xs text-muted-foreground">No pockets yet. Add one below; nothing is made until you do.</p>}
          {v.items.map((it, i) => (
            <div key={i} className="mt-2 grid grid-cols-2 items-end gap-3 sm:grid-cols-4 xl:grid-cols-8">
              <FormField label="Where"><select aria-label={`Pocket ${i + 1} where`} className={sel} value={it.face} onChange={e => item(i, { face: e.target.value as 'END' | 'OD' })}><option value="END">End face</option><option value="OD">Outside</option></select></FormField>
              <FormField label="End"><select aria-label={`Pocket ${i + 1} end`} className={sel} value={it.end} onChange={e => item(i, { end: e.target.value as 'A' | 'B' })}><option value="A">A</option><option value="B">B</option></select></FormField>
              {it.face === 'END' ? (
                <>
                  <FormField label="Centre X (mm)"><Num label={`Pocket ${i + 1} centre X`} value={it.cx} onChange={n => item(i, { cx: n })} /></FormField>
                  <FormField label="Centre Y (mm)"><Num label={`Pocket ${i + 1} centre Y`} value={it.cy} onChange={n => item(i, { cy: n })} /></FormField>
                </>
              ) : (
                <>
                  <FormField label="C angle"><Num label={`Pocket ${i + 1} C`} value={it.c} onChange={n => item(i, { c: n })} /></FormField>
                  <FormField label="Centre from face (mm)"><Num label={`Pocket ${i + 1} from face`} value={it.zc} onChange={n => item(i, { zc: n })} /></FormField>
                  <FormField label="Off centre line Y (mm)"><Num label={`Pocket ${i + 1} off centre`} value={it.cy} onChange={n => item(i, { cy: n })} /></FormField>
                </>
              )}
              <FormField label="Length (mm)"><Num label={`Pocket ${i + 1} length`} value={it.length} onChange={n => item(i, { length: n })} /></FormField>
              <FormField label="Width (mm)"><Num label={`Pocket ${i + 1} width`} value={it.width} onChange={n => item(i, { width: n })} /></FormField>
              <FormField label={it.face === 'END' ? 'Depth (mm)' : 'Floor from axis (mm)'}><Num label={`Pocket ${i + 1} depth`} value={it.depth} onChange={n => item(i, { depth: n })} /></FormField>
              <button type="button" className={btn} onClick={() => set({ items: v.items.filter((_, j) => j !== i) })}>Remove</button>
            </div>
          ))}
          {v.items.length < 20 && <button type="button" className={`mt-2 ${btn}`} onClick={() => set({ items: [...v.items, { face: 'END', end: 'A', cx: 10, cy: 0, c: 0, zc: 20, length: 20, width: 12, depth: 3 }] })}>Add a pocket</button>}
        </>
      )}
    </div>
  )
}
