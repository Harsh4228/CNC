/** What the model does not carry: stock, cutting values and the words this lathe / VMC uses. */
import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import { CAM_DIALECTS, DEFAULT_FANUC_STD, type CamFanucStd, type CamSettings } from '@/lib/camSettings'
import { Fold } from './CamUi'

type Lathe = CamSettings['lathe']
type Mill = CamSettings['mill']

function Num({ value, onChange, placeholder }: { value: number | null; onChange: (n: number | null) => void; placeholder?: string }) {
  const [text, setText] = useState(value === null ? '' : String(value))
  return (
    <Input type="number" inputMode="decimal" step="any" value={text} placeholder={placeholder}
      onChange={e => {
        setText(e.target.value)
        const n = e.target.value === '' ? null : Number(e.target.value)
        if (n === null || Number.isFinite(n)) onChange(n)
      }} />
  )
}

const TOOLS = [
  ['roughOd', 'Rough tool (outside)'], ['finishOd', 'Finish tool (outside)'], ['roughBore', 'Rough boring bar'], ['finishBore', 'Finish boring bar'],
  ['grooveOd', 'Grooving tool'], ['grooveBore', 'Grooving bar (bore)'], ['threadOd', 'Thread tool'], ['threadBore', 'Thread bar (bore)'],
] as const

const selectClass = 'h-10 w-full rounded-md border border-input bg-background px-2 text-sm'

export function CamSettingsPanel({ settings, turned, onChange }: { settings: CamSettings; turned: boolean; onChange: (s: CamSettings) => void }) {
  const lathe = (patch: Partial<Lathe>) => onChange({ ...settings, lathe: { ...settings.lathe, ...patch } })
  const mill = (patch: Partial<Mill>) => onChange({ ...settings, mill: { ...settings.mill, ...patch } })
  const l = settings.lathe, m = settings.mill
  // Kept as typed, so a comma can be entered
  const [mills, setMills] = useState(() => m.endMills.join(', '))
  // A required number left empty keeps its last value
  const set = <K extends keyof Lathe>(key: K) => (n: number | null) => { if (n !== null) lathe({ [key]: n } as Partial<Lathe>) }

  return (
    <div className="space-y-3">
        {turned && (
          <>
            <Group title="Stock" open help="The bar or casting you start from. Leave empty and it is the part plus the stock per side.">
              <FormField label="Stock diameter" hint="Empty = part + stock per side"><Num value={l.stockDia} placeholder="auto" onChange={n => lathe({ stockDia: n })} /></FormField>
              <FormField label="Stock per side (mm)"><Num value={l.stockPerSide} onChange={set('stockPerSide')} /></FormField>
              <FormField label="Cored / drilled hole Ø" hint="Where boring starts. Empty = auto"><Num value={l.preHoleDia} placeholder="auto" onChange={n => lathe({ preHoleDia: n })} /></FormField>
            </Group>
            <Group title="Cutting values (lathe)" help="How hard the lathe cuts. Start with the tool maker's numbers.">
              <FormField label="Surface speed (m/min)"><Num value={l.cuttingSpeed} onChange={set('cuttingSpeed')} /></FormField>
              <FormField label="Max spindle rpm"><Num value={l.maxRpm} onChange={set('maxRpm')} /></FormField>
              <FormField label="Depth of cut"><Num value={l.depthOfCut} onChange={set('depthOfCut')} /></FormField>
              <FormField label="Retract"><Num value={l.retract} onChange={set('retract')} /></FormField>
              <FormField label="Rough feed (mm/rev)"><Num value={l.roughFeed} onChange={set('roughFeed')} /></FormField>
              <FormField label="Finish feed (mm/rev)"><Num value={l.finishFeed} onChange={set('finishFeed')} /></FormField>
              <FormField label="Leave on diameter (U)"><Num value={l.finishX} onChange={set('finishX')} /></FormField>
              <FormField label="Leave on face (W)"><Num value={l.finishZ} onChange={set('finishZ')} /></FormField>
            </Group>
            <Group title="Lathe control and tools" help="The words your lathe understands, and which tool sits in which turret pocket.">
              <FormField label="Spindle limit code" hint="Check your lathe">
                <select className={selectClass} value={l.maxSpeedCode} onChange={e => lathe({ maxSpeedCode: e.target.value as Lathe['maxSpeedCode'] })}>
                  <option value="G92">G92</option><option value="G50">G50</option>
                </select>
              </FormField>
              <FormField label="Control" hint="Haas and Mitsubishi are made from the Fanuc code">
                <select className={selectClass} value={l.controller ?? 'FANUC'} onChange={e => lathe({ controller: e.target.value as NonNullable<Lathe['controller']> })}>
                  <option value="FANUC">Fanuc</option><option value="HAAS">Haas</option><option value="MITSUBISHI">Mitsubishi</option>
                </select>
              </FormField>
              <FormField label="Home position">
                <select className={selectClass} value={l.home} onChange={e => lathe({ home: e.target.value as Lathe['home'] })}>
                  <option value="G30">G30</option><option value="G28">G28</option>
                </select>
              </FormField>
              {TOOLS.map(([key, label]) => (
                <FormField key={key} label={label}><Input value={l.tools[key]} maxLength={5} onChange={e => lathe({ tools: { ...l.tools, [key]: e.target.value.toUpperCase() } })} /></FormField>
              ))}
              <FormField label="Program number"><Num value={l.programNo} onChange={set('programNo')} /></FormField>
              <label className="flex items-center gap-2 self-end pb-2 text-sm">
                <input type="checkbox" checked={l.noseComp} onChange={e => lathe({ noseComp: e.target.checked })} /> Nose radius (G41 / G42)
              </label>
            </Group>
            <Group title="Grooving and threading (lathe)" help="Grooves are slots cut with a narrow blade; threads are cut by the G76 cycle.">
              <FormField label="Grooving tool width"><Num value={l.groove.width} onChange={n => { if (n !== null) lathe({ groove: { ...l.groove, width: n } }) }} /></FormField>
              <FormField label="Groove feed (mm/rev)"><Num value={l.groove.feed} onChange={n => { if (n !== null) lathe({ groove: { ...l.groove, feed: n } }) }} /></FormField>
              <FormField label="Groove peck depth"><Num value={l.groove.peck} onChange={n => { if (n !== null) lathe({ groove: { ...l.groove, peck: n } }) }} /></FormField>
              <FormField label="Groove tool reach" hint="Deeper grooves are left"><Num value={l.groove.reach} onChange={n => { if (n !== null) lathe({ groove: { ...l.groove, reach: n } }) }} /></FormField>
              <FormField label="Thread speed (m/min)"><Num value={l.threadSpeed} onChange={set('threadSpeed')} /></FormField>
              <label className="sm:col-span-2 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={l.groove.cut} onChange={e => lathe({ groove: { ...l.groove, cut: e.target.checked } })} /> Cut grooves
              </label>
            </Group>
          </>
        )}
        <Group title="Milling machine and control" open help="The control decides how the code is written (Fanuc, Siemens, Haas ...). Choose the one on your machine.">
          <FormField label="Control">
            <select className={selectClass} value={m.dialect} onChange={e => mill({ dialect: e.target.value as Mill['dialect'] })}>
              {CAM_DIALECTS.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
            </select>
          </FormField>
          <FormField label="Drill speed (m/min)"><Num value={m.drillSpeed} onChange={n => { if (n !== null) mill({ drillSpeed: n }) }} /></FormField>
          <FormField label="Tap speed (m/min)"><Num value={m.tapSpeed} onChange={n => { if (n !== null) mill({ tapSpeed: n }) }} /></FormField>
          <FormField label="Safe height Z"><Num value={m.safeZ} onChange={n => { if (n !== null) mill({ safeZ: n }) }} /></FormField>
          <FormField label="Program number"><Num value={m.programNo} onChange={n => { if (n !== null) mill({ programNo: n }) }} /></FormField>
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input type="checkbox" checked={m.spot} onChange={e => mill({ spot: e.target.checked })} /> Spot drill first
          </label>
          <FormField label="Drill up to Ø" hint="Bigger holes are milled round"><Num value={m.maxDrill} onChange={n => { if (n !== null) mill({ maxDrill: n }) }} /></FormField>
        </Group>
        <Group title="Pockets and slots (end mills)" help="Which cutters you have and how deep and wide each pass goes.">
          <div className="sm:col-span-2">
            <FormField label="End mills you have (Ø)" hint="Separated by commas">
              <Input value={mills} onChange={e => {
                setMills(e.target.value)
                mill({ endMills: e.target.value.split(',').map(Number).filter(n => n >= 1 && n <= 100) })
              }} />
            </FormField>
          </div>
          <FormField label="Depth per pass"><Num value={m.stepDown} onChange={n => { if (n !== null) mill({ stepDown: n }) }} /></FormField>
          <FormField label="Step over (0.1 – 0.8)" hint="Share of the cutter"><Num value={m.stepOver} onChange={n => { if (n !== null) mill({ stepOver: n }) }} /></FormField>
          <FormField label="Cutting speed (m/min)"><Num value={m.millSpeed} onChange={n => { if (n !== null) mill({ millSpeed: n }) }} /></FormField>
          <FormField label="Feed per tooth"><Num value={m.feedPerTooth} onChange={n => { if (n !== null) mill({ feedPerTooth: n }) }} /></FormField>
          <FormField label="Teeth"><Num value={m.flutes} onChange={n => { if (n !== null) mill({ flutes: n }) }} /></FormField>
          <FormField label="Finish allowance"><Num value={m.allowance} onChange={n => { if (n !== null) mill({ allowance: n }) }} /></FormField>
          <label className="sm:col-span-2 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={m.face.on} onChange={e => mill({ face: { ...m.face, on: e.target.checked } })} /> Face mill the top first (parts that are not turned)
          </label>
          <FormField label="A axis zero (°)" hint="Radial holes"><Num value={m.rotary.offset} onChange={n => { if (n !== null) mill({ rotary: { ...m.rotary, offset: n } }) }} /></FormField>
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input type="checkbox" checked={m.rotary.reverse} onChange={e => mill({ rotary: { ...m.rotary, reverse: e.target.checked } })} /> A turns the other way
          </label>
          {m.face.on && (
            <>
              <FormField label="Face mill Ø"><Num value={m.face.dia} onChange={n => { if (n !== null) mill({ face: { ...m.face, dia: n } }) }} /></FormField>
              <FormField label="Metal on the top"><Num value={m.face.stock} onChange={n => { if (n !== null) mill({ face: { ...m.face, stock: n } }) }} /></FormField>
            </>
          )}
        </Group>
        <Group title="Program" open help="How the program text is laid out, and whether the code aims at the drawing tolerance.">
          <FormField label="Program style" hint="Shop style writes the code the way the PI-1729 programs are written. Fanuc standard writes the usual public layout of a Fanuc milling program. Both change only the layout and safety lines, never a cut.">
            <select className={selectClass} value={settings.style ?? 'DEFAULT'} onChange={e => onChange({ ...settings, style: e.target.value as NonNullable<CamSettings['style']> })}>
              <option value="DEFAULT">Default</option><option value="SHOP">Shop style (PI-1729)</option>
              <option value="FANUC_STD">Fanuc standard (from public sources)</option>
            </select>
          </FormField>
          {settings.style === 'FANUC_STD' && <FanucStdChoices value={settings.fanucStd ?? DEFAULT_FANUC_STD} onChange={fanucStd => onChange({ ...settings, fanucStd })} />}
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={settings.useDrawingTolerance} onChange={e => onChange({ ...settings, useDrawingTolerance: e.target.checked })} />
            Aim at the middle of the drawing tolerance (from the item's ballooned drawing)
          </label>
        </Group>
    </div>
  )
}

/** Where public sources differ, the person picks; each choice is said in plain words. Fanuc milling programs only. */
function FanucStdChoices({ value, onChange }: { value: CamFanucStd; onChange: (v: CamFanucStd) => void }) {
  const set = (p: Partial<CamFanucStd>) => onChange({ ...value, ...p })
  return (
    <div className="space-y-3 rounded-md border p-3 text-sm sm:col-span-2">
      <p className="text-xs text-muted-foreground">Used only for Fanuc milling programs. The sources do not all agree on the lines below, so you choose. Sources and confidence: docs/cam-fanuc-style.md. Not written at all: M19 and M99 (no source found).</p>
      <FormField label="Go home with" hint={value.returnWord === 'G30' ? 'G30 P2: the second reference point. Only if your builder set it as the tool change height.' : 'G28: the first reference point (machine zero). The usual choice.'}>
        <select className={selectClass} value={value.returnWord} onChange={e => set({ returnWord: e.target.value as CamFanucStd['returnWord'] })}>
          <option value="G28">G28 (machine zero)</option><option value="G30">G30 P2 (second reference point)</option>
        </select>
      </FormField>
      <FormField label="At the program end" hint={value.endReturn === 'Z' ? 'Z home only (the Haas sample).' : 'Z home first, then X and Y (course notes, Fanuc India slide).'}>
        <select className={selectClass} value={value.endReturn} onChange={e => set({ endReturn: e.target.value as CamFanucStd['endReturn'] })}>
          <option value="Z_THEN_XY">Z, then X and Y home</option><option value="Z">Z home only</option>
        </select>
      </FormField>
      <label className="flex items-center gap-2"><input type="checkbox" checked={value.cancelG49} onChange={e => set({ cancelG49: e.target.checked })} /> Write G49 before going home (do not rely on G28 to cancel the tool length)</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={value.keepStopBeforeEnd} onChange={e => set({ keepStopBeforeEnd: e.target.checked })} /> Keep an optional stop (M01) right before M30</label>
    </div>
  )
}

function Group({ title, help, open, children }: { title: string; help?: string; open?: boolean; children: React.ReactNode }) {
  return (
    <Fold title={title} defaultOpen={open}>
      {help && <p className="mb-3 text-xs text-muted-foreground">{help}</p>}
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
    </Fold>
  )
}
