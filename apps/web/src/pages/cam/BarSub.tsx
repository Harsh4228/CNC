/**
 * Bar feed and sub-spindle for the lathe by hand. Both start switched off. Every M-code is the machine builder's: none
 * is guessed, and the server refuses the code in words while a needed one is empty. Not proven on a machine.
 */
import { useState } from 'react'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import type { CamBarFeed, CamSubSpindle } from '@/lib/camSettings'

function Num({ value, onChange, label }: { value: number | null; onChange: (n: number | null) => void; label: string }) {
  const [text, setText] = useState(value === null ? '' : String(value))
  return (
    <Input aria-label={label} type="number" inputMode="decimal" step="any" value={text}
      onChange={(e) => { setText(e.target.value); const n = e.target.value === '' ? null : Number(e.target.value); if (n === null || Number.isFinite(n)) onChange(n) }} />
  )
}
const sel = 'h-9 w-full rounded-md border bg-background px-2 text-sm'
const word = (v: string) => v.toUpperCase().replace(/\s/g, '')
const grid = 'mt-2 grid grid-cols-2 gap-3 sm:grid-cols-2 xl:grid-cols-3'

export function BarSub({ bar, sub, partOffOn, onBar, onSub }: { bar: CamBarFeed; sub: CamSubSpindle; partOffOn: boolean; onBar: (b: CamBarFeed) => void; onSub: (s: CamSubSpindle) => void }) {
  const b = (patch: Partial<CamBarFeed>) => onBar({ ...bar, ...patch })
  const s = (patch: Partial<CamSubSpindle>) => onSub({ ...sub, ...patch })
  const bn = (k: keyof CamBarFeed) => (n: number | null) => { if (n !== null) b({ [k]: n }) }
  const sn = (k: keyof CamSubSpindle) => (n: number | null) => { if (n !== null) s({ [k]: n }) }
  const code = (label: string, k: keyof CamBarFeed, hint = 'Required') => <FormField label={label} hint={hint}><Input value={String(bar[k])} maxLength={5} onChange={e => b({ [k]: word(e.target.value) })} /></FormField>
  const scode = (label: string, k: keyof CamSubSpindle, hint = 'Required') => <FormField label={label} hint={hint}><Input value={String(sub[k])} maxLength={5} onChange={e => s({ [k]: word(e.target.value) })} /></FormField>
  return (
    <>
      <div>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={bar.on} onChange={e => b({ on: e.target.checked })} />Bar feed (advance the bar after parting off)</label>
        {bar.on && (
          <>
            <p className="mt-1 text-xs text-muted-foreground">
              Needs Part off{partOffOn ? '' : ' (switch it on above)'}. The advance is face stock + part + length left on + blade width. The words are your machine&apos;s: none is guessed. Not proven on a machine.
            </p>
            <div className={grid}>
              <FormField label="Bar handling">
                <select className={sel} value={bar.mode} onChange={e => b({ mode: e.target.value as CamBarFeed['mode'] })}><option value="FEEDER">Bar feeder pushes</option><option value="PULL">Turret bar puller pulls</option></select>
              </FormField>
              {code('Main chuck open (M-code)', 'chuckOpen')}
              {code('Main chuck close (M-code)', 'chuckClose')}
              {bar.mode === 'FEEDER' ? <>
                {code('Feeder advance (M-code)', 'feedCode')}
                <FormField label="Stock stop tool" hint="Empty: the feeder sets the length"><Input value={bar.stopTool} maxLength={5} onChange={e => b({ stopTool: e.target.value.toUpperCase() })} /></FormField>
              </> : <>
                <FormField label="Bar puller tool" hint="Required"><Input value={bar.pullTool} maxLength={5} onChange={e => b({ pullTool: e.target.value.toUpperCase() })} /></FormField>
                {code('Puller grip (M-code)', 'grabCode')}
                {code('Puller release (M-code)', 'releaseCode')}
                <FormField label="Pull feed (mm/min)"><Num label="Pull feed" value={bar.pullFeed} onChange={bn('pullFeed')} /></FormField>
              </>}
              <FormField label="Longest advance (mm)" hint="0 = not limited"><Num label="Longest advance" value={bar.maxAdvance} onChange={bn('maxAdvance')} /></FormField>
              <FormField label="Bar length (mm)" hint="0 = no part count"><Num label="Bar length" value={bar.barLength} onChange={bn('barLength')} /></FormField>
              <FormField label="Unusable end of the bar (mm)"><Num label="Unusable end of the bar" value={bar.remnant} onChange={bn('remnant')} /></FormField>
            </div>
          </>
        )}
      </div>
      <div>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={sub.on} onChange={e => s({ on: e.target.checked })} />Sub-spindle (hold the part, part off, machine end B in the sub-spindle)</label>
        {sub.on && (
          <>
            <p className="mt-1 text-xs text-muted-foreground">
              Order made: sub-spindle grips the finished front, part off (at end A, with the length left on equal to the stock per side), sub-spindle carries the part away, end B is machined there. Choose different work offsets for end A and end B under Work zero. Every word and position is yours; not proven on a machine.
            </p>
            <div className={grid}>
              <FormField label="Sub-spindle axis">
                <select className={sel} value={sub.axis} onChange={e => s({ axis: e.target.value as 'B' | 'V' })}><option value="B">B</option><option value="V">V</option></select>
              </FormField>
              <FormField label="Axis value at Z0" hint="Sub chuck front at the main Z0"><Num label="Axis value at Z0" value={sub.axisAtZ0} onChange={sn('axisAtZ0')} /></FormField>
              <FormField label="Axis direction">
                <select className={sel} value={sub.axisDir} onChange={e => s({ axisDir: Number(e.target.value) as 1 | -1 })}><option value={1}>Rises moving away from the main spindle</option><option value={-1}>Falls moving away</option></select>
              </FormField>
              <FormField label="Jaws reach over the part (mm)"><Num label="Grip length" value={sub.gripLength} onChange={sn('gripLength')} /></FormField>
              <FormField label="Jaw range from Ø (mm)" hint="Both 0 = not checked"><Num label="Jaw range min" value={sub.gripMin} onChange={sn('gripMin')} /></FormField>
              <FormField label="Jaw range to Ø (mm)"><Num label="Jaw range max" value={sub.gripMax} onChange={sn('gripMax')} /></FormField>
              <FormField label="Stop short of the part (mm)"><Num label="Approach" value={sub.approach} onChange={sn('approach')} /></FormField>
              <FormField label="Grip feed (mm/min)"><Num label="Grip feed" value={sub.gripFeed} onChange={sn('gripFeed')} /></FormField>
              <FormField label="Axis value for end B"><Num label="Axis value for end B" value={sub.workAxis} onChange={sn('workAxis')} /></FormField>
              <FormField label="Axis travel from" hint="Both 0 = not checked"><Num label="Axis travel min" value={sub.axisMin} onChange={sn('axisMin')} /></FormField>
              <FormField label="Axis travel to"><Num label="Axis travel max" value={sub.axisMax} onChange={sn('axisMax')} /></FormField>
              <FormField label="Speed in the transfer (rpm)"><Num label="Transfer speed" value={sub.syncRpm} onChange={sn('syncRpm')} /></FormField>
              {scode('Spindle sync on (M-code)', 'syncOn')}
              {scode('Spindle sync off (M-code)', 'syncOff')}
              {scode('Sub chuck close (M-code)', 'subChuckClose')}
              {scode('Sub chuck open (M-code)', 'subChuckOpen')}
              {scode('Sub-spindle start (M-code)', 'subStart')}
              {scode('Sub-spindle stop (M-code)', 'subStop')}
              {scode('Orientation (M-code)', 'orientCode', 'Optional')}
              <FormField label="C angle before sync (deg)" hint="Empty = none"><Num label="C angle" value={sub.cAngle} onChange={n => s({ cAngle: n })} /></FormField>
              <FormField label="Sub speed limit line" hint="Optional, e.g. G50 S{S}"><Input value={sub.speedLimit} maxLength={30} onChange={e => s({ speedLimit: e.target.value.toUpperCase() })} /></FormField>
            </div>
          </>
        )}
      </div>
    </>
  )
}
