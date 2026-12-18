/** Parting off and live tooling for the lathe by hand. Both start switched off; the live tool's M-codes are the machine's. */
import { useEffect, useState } from 'react'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { DEFAULT_CAM_SETTINGS, type CamLive, type CamPartOff } from '@/lib/camSettings'

export interface LatheExtra { partOff: CamPartOff; live: CamLive }
const KEY = 'cam-lathe-extra'

export function loadLatheExtra(): LatheExtra {
  const d = DEFAULT_CAM_SETTINGS.lathe
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<LatheExtra> | null
    return { partOff: { ...d.partOff, ...saved?.partOff }, live: { ...d.live, ...saved?.live } }
  } catch {
    return { partOff: d.partOff, live: d.live }
  }
}
export const saveLatheExtra = (extra: LatheExtra) => { try { localStorage.setItem(KEY, JSON.stringify(extra)) } catch { /* private mode: the values stay on screen */ } }

function Num({ value, onChange, label }: { value: number | null; onChange: (n: number | null) => void; label: string }) {
  const [text, setText] = useState(value === null ? '' : String(value))
  return (
    <Input aria-label={label} type="number" inputMode="decimal" step="any" value={text}
      onChange={(e) => {
        setText(e.target.value)
        const n = e.target.value === '' ? null : Number(e.target.value)
        if (n === null || Number.isFinite(n)) onChange(n)
      }} />
  )
}

export function LatheOptions({ extra, onChange }: { extra: LatheExtra; onChange: (e: LatheExtra) => void }) {
  const { partOff: p, live: l } = extra
  useEffect(() => saveLatheExtra(extra), [extra])
  const part = (patch: Partial<CamPartOff>) => onChange({ ...extra, partOff: { ...p, ...patch } })
  const live = (patch: Partial<CamLive>) => onChange({ ...extra, live: { ...l, ...patch } })
  const pn = (key: keyof CamPartOff) => (n: number | null) => { if (n !== null) part({ [key]: n }) }
  const ln = (key: keyof CamLive) => (n: number | null) => { if (n !== null) live({ [key]: n }) }
  const word = (v: string) => v.toUpperCase().replace(/\s/g, '')
  return (
    <div className="space-y-3 rounded-md border p-3">
      <div>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={p.on} onChange={e => part({ on: e.target.checked })} />Part off (cut the finished part from the bar)</label>
        {p.on && (
          <div className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-4">
            <FormField label="Part off at end">
              <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={p.end} onChange={e => part({ end: e.target.value as 'A' | 'B' })}>
                <option value="B">B (the last clamping)</option><option value="A">A</option>
              </select>
            </FormField>
            <FormField label="Parting tool"><Input value={p.tool} maxLength={5} onChange={e => part({ tool: e.target.value.toUpperCase() })} /></FormField>
            <FormField label="Blade width (mm)"><Num label="Blade width" value={p.width} onChange={pn('width')} /></FormField>
            <FormField label="Blade reach (mm)" hint="Deepest cut from outside; a deeper cut is refused"><Num label="Blade reach" value={p.reach} onChange={pn('reach')} /></FormField>
            <FormField label="Length left on (mm)" hint="0 = cut at the finished length"><Num label="Length left on" value={p.allowance} onChange={pn('allowance')} /></FormField>
            <FormField label="Feed (mm/rev)"><Num label="Parting feed" value={p.feed} onChange={pn('feed')} /></FormField>
            <FormField label="Feed near the centre"><Num label="Feed near the centre" value={p.slowFeed} onChange={pn('slowFeed')} /></FormField>
            <FormField label="Slow inside radius (mm)"><Num label="Slow inside radius" value={p.slowRadius} onChange={pn('slowRadius')} /></FormField>
            <FormField label="Peck depth (mm)" hint="0 = no pecking; used in deep cuts"><Num label="Peck depth" value={p.peck} onChange={pn('peck')} /></FormField>
            <FormField label="Back out after a peck (mm)"><Num label="Back out" value={p.retract} onChange={pn('retract')} /></FormField>
            <FormField label="Chamfer the corner (mm)" hint="0 = none; needs the diameter turned first"><Num label="Chamfer" value={p.chamfer} onChange={pn('chamfer')} /></FormField>
            <FormField label="Part catcher out (M-code)" hint="Optional, e.g. M64"><Input value={p.catcherOut} maxLength={4} onChange={e => part({ catcherOut: word(e.target.value) })} /></FormField>
            <FormField label="Part catcher back (M-code)"><Input value={p.catcherIn} maxLength={4} onChange={e => part({ catcherIn: word(e.target.value) })} /></FormField>
          </div>
        )}
      </div>
      <div>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={l.on} onChange={e => live({ on: e.target.checked })} />Live tooling (drill off-centre and radial holes with the C axis)</label>
        {l.on && (
          <>
            <p className="mt-1 text-xs text-muted-foreground">
              The M-codes below are different on every machine. Look them up in your lathe&apos;s manual and enter them: none is guessed, and the code is refused while a needed one is empty.
              The holes come from the model; the drill is the diameter you give (empty: the most common hole).
            </p>
            <div className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-4">
              <FormField label="Live tool"><Input value={l.tool} maxLength={5} onChange={e => live({ tool: e.target.value.toUpperCase() })} /></FormField>
              <FormField label="Drill diameter (mm)"><Num label="Drill diameter" value={l.drillDia} onChange={n => live({ drillDia: n })} /></FormField>
              <FormField label="Live tool speed (rpm)"><Num label="Live tool speed" value={l.rpm} onChange={ln('rpm')} /></FormField>
              <FormField label="Feed (mm/rev)"><Num label="Live feed" value={l.feedRev} onChange={ln('feedRev')} /></FormField>
              <FormField label="Engage live tool / C axis (M-code)" hint="Required"><Input value={l.driveOn} maxLength={4} onChange={e => live({ driveOn: word(e.target.value) })} /></FormField>
              <FormField label="Release live tool / C axis (M-code)" hint="Required"><Input value={l.driveOff} maxLength={4} onChange={e => live({ driveOff: word(e.target.value) })} /></FormField>
              <FormField label="Live tool on (M-code)" hint="Required"><Input value={l.spindleOn} maxLength={4} onChange={e => live({ spindleOn: word(e.target.value) })} /></FormField>
              <FormField label="Live tool stop (M-code)" hint="Required"><Input value={l.spindleOff} maxLength={4} onChange={e => live({ spindleOff: word(e.target.value) })} /></FormField>
              <FormField label="C axis clamp (M-code)" hint="Optional"><Input value={l.cClamp} maxLength={4} onChange={e => live({ cClamp: word(e.target.value) })} /></FormField>
              <FormField label="C axis release (M-code)" hint="Optional"><Input value={l.cUnclamp} maxLength={4} onChange={e => live({ cUnclamp: word(e.target.value) })} /></FormField>
              <FormField label="Peck depth (mm)" hint="0 = straight in"><Num label="Live peck" value={l.peck} onChange={ln('peck')} /></FormField>
              <FormField label="C zero offset (deg)"><Num label="C offset" value={l.cOffset} onChange={ln('cOffset')} /></FormField>
              <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={l.cReverse} onChange={e => live({ cReverse: e.target.checked })} />C turns the other way</label>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
