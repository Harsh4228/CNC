/**
 * The form where the shop types its machine's kinematic chain: type, rotary axes with directions and limits, pivots, work zero,
 * travel, table and head boxes, and the control's own tool-centre-point words. Every number is typed; nothing is filled from a
 * database of machines. The confirmation tick is what unlocks multi-axis machine programs (together with the control's words).
 */
import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { FormField } from '@/components/shared/FormField'
import { camMachineApi, type CamMachine } from '@/lib/api'
import { buildKin, kinToForm, type KinForm } from '@/lib/camKinematics'
import { apiMessage } from '@/lib/errors'
import { SELECT } from './CamUi'

const AREA = 'w-full rounded-md border border-input bg-background p-2 font-mono text-sm'

export function KinematicsForm({ machine, onDone }: { machine: CamMachine; onDone: () => void }) {
  const qc = useQueryClient()
  const [f, setF] = useState<KinForm>(() => kinToForm(machine.kinematics, machine))
  const [error, setError] = useState('')
  const set = (p: Partial<KinForm>) => setF({ ...f, ...p })
  const save = useMutation({
    mutationFn: (body: NonNullable<ReturnType<typeof buildKin> extends infer R ? R extends { body: infer B } ? B : never : never>) => camMachineApi.update(machine.id, { kinematics: body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['cam-machines'] }); toast({ title: 'Kinematics saved' }); onDone() },
    onError: e => toast({ title: 'Could not save the kinematics', description: apiMessage(e), variant: 'destructive' }),
  })
  const num = (key: keyof KinForm, label: string, hint?: string) => (
    <FormField label={label} hint={hint} className="min-w-0"><Input type="number" inputMode="decimal" value={f[key] as string} onChange={e => set({ [key]: e.target.value } as Partial<KinForm>)} /></FormField>
  )
  const head = f.type !== 'TABLE_TABLE'
  return (
    <div className="space-y-4 rounded-md border p-3">
      <p className="text-xs text-muted-foreground">
        Type what you measured or read from your machine&apos;s manual. Nothing here is filled in for you: the travel limits start from the machine&apos;s travel only so you do not start from empty, and you must check them.
        Angles are in degrees. A command angle = sign × the theoretical angle + offset (the theoretical angle turns right-handed about X for A, Y for B, Z for C).
      </p>
      <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
        <FormField label="Machine type" className="min-w-0">
          <select aria-label="Kinematics type" className={SELECT} value={f.type} onChange={e => set({ type: e.target.value as KinForm['type'] })}>
            <option value="TABLE_TABLE">Table-table (both rotaries move the part)</option>
            <option value="HEAD_TABLE">Head-table (head tilts, table turns)</option>
            <option value="HEAD_HEAD">Head-head (both in the head)</option>
          </select>
        </FormField>
        <FormField label="Tilting axis" className="min-w-0">
          <select aria-label="Tilting axis" className={SELECT} value={f.tiltAxis} onChange={e => set({ tiltAxis: e.target.value as 'A' | 'B' })}>
            <option value="A">A (about X)</option><option value="B">B (about Y)</option>
          </select>
        </FormField>
        <FormField label="Tilt direction" className="min-w-0">
          <select aria-label="Tilt direction" className={SELECT} value={f.tiltSign} onChange={e => set({ tiltSign: e.target.value as '1' | '-1' })}>
            <option value="1">Positive command = right-hand turn</option><option value="-1">Positive command = left-hand turn</option>
          </select>
        </FormField>
        <FormField label="Turn (C) direction" className="min-w-0">
          <select aria-label="Turn direction" className={SELECT} value={f.turnSign} onChange={e => set({ turnSign: e.target.value as '1' | '-1' })}>
            <option value="1">Positive command = right-hand turn</option><option value="-1">Positive command = left-hand turn</option>
          </select>
        </FormField>
        {num('tiltOffset', 'Tilt offset (deg)')}{num('tiltMin', 'Tilt lowest (deg)')}{num('tiltMax', 'Tilt highest (deg)')}<span />
        {num('turnOffset', 'C offset (deg)')}{num('turnMin', 'C lowest (deg)', 'Large numbers if it turns without end')}{num('turnMax', 'C highest (deg)')}<span />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
        {num('wx', 'Work zero, machine X (mm)', 'With every rotary at 0')}{num('wy', 'Work zero, machine Y (mm)')}{num('wz', 'Work zero, machine Z (mm)')}<span />
        {num('cx', 'C axis centre, machine X (mm)')}{num('cy', 'C axis centre, machine Y (mm)')}
        {f.type === 'TABLE_TABLE' ? <>{num('tpx', 'Point on tilt axis X (mm)')}{num('tpy', 'Point on tilt axis Y (mm)')}{num('tpz', 'Point on tilt axis Z (mm)')}</> : <span />}
        {head && num('pivotToTip', 'Head pivot to tool tip (mm)', 'Changes with each tool length')}
      </div>
      <div className="grid gap-3 sm:grid-cols-3 md:grid-cols-6">
        {num('lx0', 'X lowest (mm)')}{num('lx1', 'X highest (mm)')}{num('ly0', 'Y lowest (mm)')}{num('ly1', 'Y highest (mm)')}{num('lz0', 'Z lowest (mm)')}{num('lz1', 'Z highest (mm)')}
      </div>
      <p className="text-xs text-muted-foreground">Travel is the machine position the linear axes read ({head ? 'of the head tilt pivot' : 'of the tool tip'}).</p>
      <div className="space-y-2">
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={f.tableOn} onChange={e => set({ tableOn: e.target.checked })} />Table box (a flat box on the C axis)</label>
        {f.tableOn && <div className="grid gap-3 sm:grid-cols-4">{num('tableX', 'Size X (mm)')}{num('tableY', 'Size Y (mm)')}{num('tableT', 'Thickness (mm)')}{num('tableTop', 'Top face Z in the part frame (mm)', 'Usually below zero')}</div>}
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={f.headOn} onChange={e => set({ headOn: e.target.checked })} />Spindle head box (above the holder)</label>
        {f.headOn && <div className="grid gap-3 sm:grid-cols-3">{num('headX', 'Width X (mm)')}{num('headY', 'Width Y (mm)')}{num('headH', 'Height (mm)')}</div>}
      </div>
      <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50/50 p-3">
        <p className="text-sm font-semibold">Control&apos;s tool-centre-point word (needed only to release a multi-axis machine program)</p>
        <p className="text-xs text-muted-foreground">
          Copy the on and off lines from your machine builder&apos;s or control manual. The words differ between controls; CAM never writes one itself and never guesses. Up to 4 lines each, written into the program exactly as typed.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Name of the function" className="min-w-0"><Input value={f.tcpName} maxLength={60} onChange={e => set({ tcpName: e.target.value })} /></FormField>
          <FormField label="Where in the manual (name and page)" className="min-w-0"><Input value={f.tcpRef} maxLength={200} onChange={e => set({ tcpRef: e.target.value })} /></FormField>
          <FormField label="ON line(s)" className="min-w-0"><textarea aria-label="Tool centre point on lines" rows={2} maxLength={300} className={AREA} value={f.tcpOn} onChange={e => set({ tcpOn: e.target.value })} /></FormField>
          <FormField label="OFF line(s)" className="min-w-0"><textarea aria-label="Tool centre point off lines" rows={2} maxLength={300} className={AREA} value={f.tcpOff} onChange={e => set({ tcpOff: e.target.value })} /></FormField>
        </div>
      </div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={f.confirm} onChange={e => set({ confirm: e.target.checked })} />
        <span className="min-w-0 break-words">I checked every number above on the real machine or in its manual, and I confirm them. My name and the time are saved. Changing any number removes the confirmation.</span></label>
      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={save.isPending} onClick={() => { const r = buildKin(f); if ('error' in r) setError(r.error); else { setError(''); save.mutate(r.body) } }}>{save.isPending ? 'Saving…' : 'Save kinematics'}</Button>
        <Button size="sm" variant="outline" onClick={onDone}>Cancel</Button>
      </div>
    </div>
  )
}
