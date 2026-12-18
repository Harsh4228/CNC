/**
 * Lathe live tooling, part two: flats and slots with the C axis, and rigid tapping with the machine's own words.
 * Both are listed by the person (the model does not carry them) and start switched off. The M-codes are the live tooling
 * words above; the tapping cycle lines and cancel word are typed from the machine's manual: none is guessed, and the
 * server refuses the code while a needed word is empty.
 */
import { useState } from 'react'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import type { CamLiveMill, CamLiveMillItem, CamLiveTap, CamLiveTapItem } from '@/lib/camSettings'

function Num({ value, onChange, label }: { value: number; onChange: (n: number) => void; label: string }) {
  const [text, setText] = useState(String(value))
  return (
    <Input aria-label={label} type="number" inputMode="decimal" step="any" value={text}
      onChange={(e) => { setText(e.target.value); const n = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(n)) onChange(n) }} />
  )
}
const sel = 'h-9 w-full rounded-md border bg-background px-2 text-sm'
const word = (v: string) => v.toUpperCase().replace(/\s/g, '')
const btn = 'h-9 rounded-md border px-3 text-sm'

export function LiveMillTap({ mill, tap, onMill, onTap }: { mill: CamLiveMill; tap: CamLiveTap; onMill: (m: CamLiveMill) => void; onTap: (t: CamLiveTap) => void }) {
  const m = (patch: Partial<CamLiveMill>) => onMill({ ...mill, ...patch })
  const mi = (i: number, patch: Partial<CamLiveMillItem>) => m({ items: mill.items.map((x, j) => (j === i ? { ...x, ...patch } : x)) })
  const t = (patch: Partial<CamLiveTap>) => onTap({ ...tap, ...patch })
  const ti = (i: number, patch: Partial<CamLiveTapItem>) => t({ items: tap.items.map((x, j) => (j === i ? { ...x, ...patch } : x)) })
  return (
    <>
      <div>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={mill.on} onChange={e => m({ on: e.target.checked })} />Live tool flats and slots (C axis, plain moves)</label>
        {mill.on && (
          <>
            <p className="mt-1 text-xs text-muted-foreground">
              A radial end mill makes the floor with its end face, so a flat or slot is at most as wide as the tool: wider ones are refused (they need a Y axis or polar
              interpolation, which this code does not write). Uses the live tooling M-codes above, which must be filled in. C is the machine&apos;s C value, as typed. Lengths are from the finished face of the end.
            </p>
            <div className="mt-2 grid grid-cols-2 gap-3 xl:grid-cols-4">
              <FormField label="Live mill tool"><Input value={mill.tool} maxLength={5} onChange={e => m({ tool: e.target.value.toUpperCase() })} /></FormField>
              <FormField label="End mill diameter (mm)"><Num label="Live mill diameter" value={mill.dia} onChange={n => m({ dia: n })} /></FormField>
              <FormField label="Speed (rpm)"><Num label="Live mill speed" value={mill.rpm} onChange={n => m({ rpm: n })} /></FormField>
              <FormField label="Feed (mm/min)"><Num label="Live mill feed" value={mill.feed} onChange={n => m({ feed: n })} /></FormField>
              <FormField label="Plunge feed (mm/min)"><Num label="Live mill plunge feed" value={mill.plungeFeed} onChange={n => m({ plungeFeed: n })} /></FormField>
              <FormField label="Step in per pass (mm)"><Num label="Live mill pass depth" value={mill.passDepth} onChange={n => m({ passDepth: n })} /></FormField>
              <FormField label="Tool cutting reach (mm)"><Num label="Live mill reach" value={mill.reach} onChange={n => m({ reach: n })} /></FormField>
            </div>
            {mill.items.map((it, i) => (
              <div key={i} className="mt-2 grid grid-cols-2 items-end gap-3 sm:grid-cols-4 xl:grid-cols-8">
                <FormField label="Kind"><select aria-label={`Cut ${i + 1} kind`} className={sel} value={it.kind} onChange={e => mi(i, { kind: e.target.value as 'FLAT' | 'SLOT' })}><option value="FLAT">Flat</option><option value="SLOT">Slot</option></select></FormField>
                <FormField label="End"><select aria-label={`Cut ${i + 1} end`} className={sel} value={it.end} onChange={e => mi(i, { end: e.target.value as 'A' | 'B' })}><option value="A">A</option><option value="B">B</option></select></FormField>
                <FormField label="C angle"><Num label={`Cut ${i + 1} C`} value={it.c} onChange={n => mi(i, { c: n })} /></FormField>
                <FormField label="From face (mm)"><Num label={`Cut ${i + 1} from`} value={it.z1} onChange={n => mi(i, { z1: n })} /></FormField>
                <FormField label="To (mm)"><Num label={`Cut ${i + 1} to`} value={it.z2} onChange={n => mi(i, { z2: n })} /></FormField>
                <FormField label="Floor from axis (mm)"><Num label={`Cut ${i + 1} floor`} value={it.floor} onChange={n => mi(i, { floor: n })} /></FormField>
                {it.kind === 'SLOT' ? <FormField label="Slot width (mm)"><Num label={`Cut ${i + 1} width`} value={it.width} onChange={n => mi(i, { width: n })} /></FormField> : <span />}
                <button type="button" className={btn} onClick={() => m({ items: mill.items.filter((_, j) => j !== i) })}>Remove</button>
              </div>
            ))}
            {mill.items.length < 20 && <button type="button" className={`mt-2 ${btn}`} onClick={() => m({ items: [...mill.items, { kind: 'SLOT', end: 'A', c: 0, z1: 5, z2: 30, floor: 10, width: mill.dia }] })}>Add a flat or slot</button>}
          </>
        )}
      </div>
      <div>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={tap.on} onChange={e => t({ on: e.target.checked })} />Live tool tapping (rigid tap on the end face or the outside)</label>
        {tap.on && (
          <>
            <p className="mt-1 text-xs text-muted-foreground">
              Type the machine&apos;s own words from its manual. The cycle line is a template: the G-word and the words your machine wants, with {'{X} {C} {Z} {R} {F} {S}'} where our numbers go
              (for example <code>G84 X{'{X}'} C{'{C}'} Z{'{Z}'} R{'{R}'} F{'{F}'}</code>). Nothing is guessed: the code is refused while a word is empty. The holes must be drilled first. R is written as an absolute position.
            </p>
            <div className="mt-2 grid grid-cols-2 gap-3 xl:grid-cols-4">
              <FormField label="Tapping tool"><Input value={tap.tool} maxLength={5} onChange={e => t({ tool: e.target.value.toUpperCase() })} /></FormField>
              <FormField label="Speed (rpm)"><Num label="Tap speed" value={tap.rpm} onChange={n => t({ rpm: n })} /></FormField>
              <FormField label="Feed word F means"><select aria-label="Tap feed meaning" className={sel} value={tap.feedMode} onChange={e => t({ feedMode: e.target.value as 'PER_REV' | 'PER_MIN' })}><option value="PER_REV">Pitch (mm per rev, G99)</option><option value="PER_MIN">Rpm x pitch (mm per min, G98)</option></select></FormField>
              <FormField label="Start live tool for tapping (M-code)" hint="Required"><Input aria-label="Tap spindle M-code" value={tap.spindleTap} maxLength={4} onChange={e => t({ spindleTap: word(e.target.value) })} /></FormField>
              <FormField label="Rigid tapping on (M-code)" hint="Optional, with the off word"><Input aria-label="Rigid tapping on" value={tap.rigidOn} maxLength={4} onChange={e => t({ rigidOn: word(e.target.value) })} /></FormField>
              <FormField label="Rigid tapping off (M-code)"><Input aria-label="Rigid tapping off" value={tap.rigidOff} maxLength={4} onChange={e => t({ rigidOff: word(e.target.value) })} /></FormField>
              <FormField label="Cancel the cycle (G-word)" hint="Required"><Input aria-label="Tap cancel word" value={tap.cancel} maxLength={6} onChange={e => t({ cancel: word(e.target.value) })} /></FormField>
              <FormField label="End face cycle line" hint="Required for end face holes"><Input aria-label="Axial tapping cycle line" value={tap.cycleAxial} maxLength={80} onChange={e => t({ cycleAxial: e.target.value.toUpperCase() })} /></FormField>
              <FormField label="Outside cycle line" hint="Required for outside holes"><Input aria-label="Radial tapping cycle line" value={tap.cycleRadial} maxLength={80} onChange={e => t({ cycleRadial: e.target.value.toUpperCase() })} /></FormField>
            </div>
            {tap.items.map((it, i) => (
              <div key={i} className="mt-2 grid grid-cols-2 items-end gap-3 sm:grid-cols-4 xl:grid-cols-9">
                <FormField label="Face"><select aria-label={`Tap ${i + 1} face`} className={sel} value={it.face} onChange={e => ti(i, { face: e.target.value as 'AXIAL' | 'RADIAL' })}><option value="AXIAL">End face</option><option value="RADIAL">Outside</option></select></FormField>
                <FormField label="End"><select aria-label={`Tap ${i + 1} end`} className={sel} value={it.end} onChange={e => ti(i, { end: e.target.value as 'A' | 'B' })}><option value="A">A</option><option value="B">B</option></select></FormField>
                <FormField label="C angle"><Num label={`Tap ${i + 1} C`} value={it.c} onChange={n => ti(i, { c: n })} /></FormField>
                {it.face === 'AXIAL'
                  ? <FormField label="Distance from axis (mm)"><Num label={`Tap ${i + 1} radius`} value={it.radius} onChange={n => ti(i, { radius: n })} /></FormField>
                  : <FormField label="From the face (mm)"><Num label={`Tap ${i + 1} z`} value={it.z} onChange={n => ti(i, { z: n })} /></FormField>}
                <FormField label="Thread diameter (mm)"><Num label={`Tap ${i + 1} diameter`} value={it.dia} onChange={n => ti(i, { dia: n })} /></FormField>
                <FormField label="Pitch (mm)"><Num label={`Tap ${i + 1} pitch`} value={it.pitch} onChange={n => ti(i, { pitch: n })} /></FormField>
                <FormField label="Thread depth (mm)"><Num label={`Tap ${i + 1} depth`} value={it.depth} onChange={n => ti(i, { depth: n })} /></FormField>
                <button type="button" className={btn} onClick={() => t({ items: tap.items.filter((_, j) => j !== i) })}>Remove</button>
              </div>
            ))}
            {tap.items.length < 20 && <button type="button" className={`mt-2 ${btn}`} onClick={() => t({ items: [...tap.items, { face: 'AXIAL', end: 'A', c: 0, radius: 15, z: 0, dia: 8, pitch: 1.25, depth: 12 }] })}>Add a tapped hole</button>}
          </>
        )}
      </div>
    </>
  )
}
