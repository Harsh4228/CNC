/** Parting off and live tooling for the lathe by hand. Both start switched off; the live tool's M-codes are the machine's. */
import { useEffect, useState } from 'react'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { LiveMillTap } from './LiveMillTap'
import { LiveFaceMill } from './LiveFaceMill'
import { BarSub } from './BarSub'
import { ControlPresets } from './ControlPresets'
import type { PresetPatch } from '@/lib/controlPresets'
import { DEFAULT_CAM_SETTINGS, type CamBarFeed, type CamSubSpindle, type CamDrill, type CamFaceGroove, type CamFaceMill, type CamLive, type CamLiveMill, type CamLiveTap, type CamPartOff, type CamProfileGroove, type CamZeroEnd } from '@/lib/camSettings'

export interface LatheExtra { partOff: CamPartOff; live: CamLive; liveMill: CamLiveMill; faceMill: CamFaceMill; liveTap: CamLiveTap; barFeed: CamBarFeed; subSpindle: CamSubSpindle; drill: CamDrill; faceGroove: CamFaceGroove; profileGroove: CamProfileGroove; zero: { A: CamZeroEnd; B: CamZeroEnd } }
const KEY = 'cam-lathe-extra'

export function loadLatheExtra(): LatheExtra {
  const d = DEFAULT_CAM_SETTINGS.lathe
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<LatheExtra> | null
    return {
      partOff: { ...d.partOff, ...saved?.partOff }, live: { ...d.live, ...saved?.live }, liveMill: { ...d.liveMill, ...saved?.liveMill }, faceMill: { ...d.faceMill, ...saved?.faceMill }, liveTap: { ...d.liveTap, ...saved?.liveTap }, barFeed: { ...d.barFeed, ...saved?.barFeed }, subSpindle: { ...d.subSpindle, ...saved?.subSpindle }, drill: { ...d.drill, ...saved?.drill },
      faceGroove: { ...d.faceGroove, ...saved?.faceGroove }, profileGroove: { ...d.profileGroove, ...saved?.profileGroove },
      zero: { A: { ...d.zero.A, ...saved?.zero?.A }, B: { ...d.zero.B, ...saved?.zero?.B } },
    }
  } catch {
    return { partOff: d.partOff, live: d.live, liveMill: d.liveMill, faceMill: d.faceMill, liveTap: d.liveTap, barFeed: d.barFeed, subSpindle: d.subSpindle, drill: d.drill, faceGroove: d.faceGroove, profileGroove: d.profileGroove, zero: d.zero }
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
  const { partOff: p, live: l, drill: dr, faceGroove: fg, profileGroove: pg, zero } = extra
  const drillSet = (patch: Partial<CamDrill>) => onChange({ ...extra, drill: { ...dr, ...patch } })
  const dn = (key: keyof CamDrill) => (n: number | null) => { if (n !== null) drillSet({ [key]: n }) }
  const faceSet = (patch: Partial<CamFaceGroove>) => onChange({ ...extra, faceGroove: { ...fg, ...patch } })
  const fn = (key: keyof CamFaceGroove) => (n: number | null) => { if (n !== null) faceSet({ [key]: n }) }
  const profSet = (patch: Partial<CamProfileGroove>) => onChange({ ...extra, profileGroove: { ...pg, ...patch } })
  const zeroSet = (end: 'A' | 'B', patch: Partial<CamZeroEnd>) => onChange({ ...extra, zero: { ...zero, [end]: { ...zero[end], ...patch } } })
  const sel = 'h-9 w-full rounded-md border bg-background px-2 text-sm'
  useEffect(() => saveLatheExtra(extra), [extra])
  const part = (patch: Partial<CamPartOff>) => onChange({ ...extra, partOff: { ...p, ...patch } })
  const live = (patch: Partial<CamLive>) => onChange({ ...extra, live: { ...l, ...patch } })
  const pn = (key: keyof CamPartOff) => (n: number | null) => { if (n !== null) part({ [key]: n }) }
  const ln = (key: keyof CamLive) => (n: number | null) => { if (n !== null) live({ [key]: n }) }
  const word = (v: string) => v.toUpperCase().replace(/\s/g, '')
  const applyPreset = (x: PresetPatch) => onChange({ ...extra, live: { ...l, ...x.live }, partOff: { ...p, ...x.partOff } })
  return (
    <div className="space-y-4">
      <div>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={p.on} onChange={e => part({ on: e.target.checked })} />Part off (cut the finished part from the bar)</label>
        {p.on && (
          <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-2 xl:grid-cols-3">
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
            <div className="mt-2"><ControlPresets onApply={applyPreset} /></div>
            <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-2 xl:grid-cols-3">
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
              <FormField label="Axial holes" hint="G83 only for Haas"><select aria-label="Axial hole cycle" className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={l.axialCycle ?? 'MOVES'} onChange={e => live({ axialCycle: e.target.value as 'MOVES' | 'G83' })}><option value="MOVES">Plain pecks</option><option value="G83">G83 front drilling (Haas)</option></select></FormField>
              <FormField label="C zero offset (deg)"><Num label="C offset" value={l.cOffset} onChange={ln('cOffset')} /></FormField>
              <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={l.cReverse} onChange={e => live({ cReverse: e.target.checked })} />C turns the other way</label>
            </div>
          </>
        )}
      </div>
      <LiveFaceMill value={extra.faceMill} onChange={faceMill => onChange({ ...extra, faceMill })} />
      <LiveMillTap mill={extra.liveMill} tap={extra.liveTap} onMill={liveMill => onChange({ ...extra, liveMill })} onTap={liveTap => onChange({ ...extra, liveTap })} />
      <BarSub bar={extra.barFeed} sub={extra.subSpindle} partOffOn={p.on} onBar={barFeed => onChange({ ...extra, barFeed })} onSub={subSpindle => onChange({ ...extra, subSpindle })} />
      <div>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={dr.centre || dr.drill} onChange={e => drillSet({ centre: e.target.checked, drill: e.target.checked })} />Centre drill and drill on the centre line</label>
        {(dr.centre || dr.drill) && (
          <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={dr.centre} onChange={e => drillSet({ centre: e.target.checked })} />Centre drill</label>
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={dr.drill} onChange={e => drillSet({ drill: e.target.checked })} />Drill</label>
            <FormField label="Centre drill tool"><Input value={dr.centreTool} maxLength={5} onChange={e => drillSet({ centreTool: e.target.value.toUpperCase() })} /></FormField>
            <FormField label="Drill tool"><Input value={dr.tool} maxLength={5} onChange={e => drillSet({ tool: e.target.value.toUpperCase() })} /></FormField>
            <FormField label="Drill diameter (mm)" hint="Empty: the pre-hole of the settings"><Num label="Drill diameter" value={dr.dia} onChange={n => drillSet({ dia: n })} /></FormField>
            <FormField label="Centre drill diameter (mm)"><Num label="Centre drill diameter" value={dr.centreDia} onChange={dn('centreDia')} /></FormField>
            <FormField label="Centre drill depth (mm)"><Num label="Centre drill depth" value={dr.centreDepth} onChange={dn('centreDepth')} /></FormField>
            <FormField label="Cutting speed (m/min)"><Num label="Drill speed" value={dr.speed} onChange={dn('speed')} /></FormField>
            <FormField label="Feed (mm/rev)"><Num label="Drill feed" value={dr.feed} onChange={dn('feed')} /></FormField>
            <FormField label="Centre drill feed (mm/rev)"><Num label="Centre drill feed" value={dr.centreFeed} onChange={dn('centreFeed')} /></FormField>
            <FormField label="Peck cycle" hint="G83 on a lathe is not made">
              <select className={sel} value={dr.cycle} onChange={e => drillSet({ cycle: e.target.value as CamDrill['cycle'] })}>
                <option value="G74">G74 (control's peck cycle)</option><option value="MOVES">Plain pecks</option><option value="G83">G83 (refused)</option>
              </select>
            </FormField>
            <FormField label="Peck depth (mm)" hint="0 = straight in"><Num label="Drill peck" value={dr.peck} onChange={dn('peck')} /></FormField>
            <FormField label="Back off after a peck (mm)"><Num label="Drill back off" value={dr.retract} onChange={dn('retract')} /></FormField>
          </div>
        )}
      </div>
      <div>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={pg.on} onChange={e => profSet({ on: e.target.checked })} />Recesses with angled or rounded walls (undercuts) with the grooving tool</label>
        {pg.on && (
          <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <FormField label="Insert corner radius (mm)" hint="From the insert; 0 = sharp"><Num label="Insert corner radius" value={pg.cornerR} onChange={n => { if (n !== null) profSet({ cornerR: n }) }} /></FormField>
            <FormField label="Metal allowed to stay (mm)" hint="A recess the tool would leave more in is not cut"><Num label="Metal allowed to stay" value={pg.tolerance} onChange={n => { if (n !== null) profSet({ tolerance: n }) }} /></FormField>
          </div>
        )}
      </div>
      <div>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={fg.on} onChange={e => faceSet({ on: e.target.checked })} />Face grooves (axial grooves in the end face)</label>
        {fg.on && (
          <>
            <p className="mt-1 text-xs text-muted-foreground">The model does not say where face grooves are: list them. Z is the face, the blade&apos;s offset is on its OUTER diameter corner. Check the blade&apos;s curve against the groove diameter in its catalogue.</p>
            <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              <FormField label="Face grooving tool"><Input value={fg.tool} maxLength={5} onChange={e => faceSet({ tool: e.target.value.toUpperCase() })} /></FormField>
              <FormField label="Blade width (mm)"><Num label="Face blade width" value={fg.width} onChange={fn('width')} /></FormField>
              <FormField label="Smallest groove Ø the blade fits"><Num label="Face smallest diameter" value={fg.minDia} onChange={fn('minDia')} /></FormField>
              <FormField label="Largest groove Ø the blade fits"><Num label="Face largest diameter" value={fg.maxDia} onChange={fn('maxDia')} /></FormField>
              <FormField label="Blade reach (mm)"><Num label="Face reach" value={fg.reach} onChange={fn('reach')} /></FormField>
              <FormField label="Feed (mm/rev)"><Num label="Face feed" value={fg.feed} onChange={fn('feed')} /></FormField>
              <FormField label="Peck depth (mm)"><Num label="Face peck" value={fg.peck} onChange={fn('peck')} /></FormField>
            </div>
            {fg.grooves.map((g, i) => (
              <div key={i} className="mt-2 grid grid-cols-2 items-end gap-3 sm:grid-cols-3">
                <FormField label="End"><select className={sel} value={g.end} onChange={e => faceSet({ grooves: fg.grooves.map((x, j) => j === i ? { ...x, end: e.target.value as 'A' | 'B' } : x) })}><option value="A">A</option><option value="B">B</option></select></FormField>
                <FormField label="Outer diameter (mm)"><Num label={`Groove ${i + 1} outer diameter`} value={g.dia} onChange={n => { if (n !== null) faceSet({ grooves: fg.grooves.map((x, j) => j === i ? { ...x, dia: n } : x) }) }} /></FormField>
                <FormField label="Width (mm)"><Num label={`Groove ${i + 1} width`} value={g.width} onChange={n => { if (n !== null) faceSet({ grooves: fg.grooves.map((x, j) => j === i ? { ...x, width: n } : x) }) }} /></FormField>
                <FormField label="Depth (mm)"><Num label={`Groove ${i + 1} depth`} value={g.depth} onChange={n => { if (n !== null) faceSet({ grooves: fg.grooves.map((x, j) => j === i ? { ...x, depth: n } : x) }) }} /></FormField>
                <button type="button" className="h-9 rounded-md border px-3 text-sm" onClick={() => faceSet({ grooves: fg.grooves.filter((_, j) => j !== i) })}>Remove</button>
              </div>
            ))}
            {fg.grooves.length < 10 && <button type="button" className="mt-2 h-9 rounded-md border px-3 text-sm" onClick={() => faceSet({ grooves: [...fg.grooves, { end: 'B', dia: 44, width: 6, depth: 4 }] })}>Add a face groove</button>}
          </>
        )}
      </div>
      <div>
        <p className="text-sm font-semibold">Work zero (Z0) per end</p>
        <div className="mt-2 grid grid-cols-1 gap-3 md:grid-cols-2">
          {(['A', 'B'] as const).map(end => (
            <div key={end} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <FormField label={`End ${end}: Z0 on`}>
                <select className={sel} value={zero[end].from} onChange={e => zeroSet(end, { from: e.target.value as CamZeroEnd['from'] })}>
                  <option value="FACE">Finished face</option><option value="STOCK">Stock face</option><option value="SHOULDER">A plane inside the part</option>
                </select>
              </FormField>
              <FormField label="Depth in from the face (mm)"><Num label={`End ${end} zero depth`} value={zero[end].depth} onChange={n => { if (n !== null) zeroSet(end, { depth: n }) }} /></FormField>
              <FormField label="Work offset" hint="Set it on the machine to this Z0">
                <select className={sel} value={zero[end].word} onChange={e => zeroSet(end, { word: e.target.value as CamZeroEnd['word'] })}>
                  <option value="NONE">None written</option>{['G54', 'G55', 'G56', 'G57', 'G58', 'G59'].map(w => <option key={w} value={w}>{w}</option>)}<option value="G50">G50 (refused)</option>
                </select>
              </FormField>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
