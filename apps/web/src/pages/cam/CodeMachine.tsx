/**
 * Code step, mill programs: check the program against a machine of the company's library (travel from the work zero, speed,
 * feed, tool pockets, rotary axes), see its time and machining cost (internal), and put the shop's own probing macro lines
 * at the start. Machines are typed in here (cam.use). Nothing is guessed: no machine position of the work offset, no travel
 * check; no hour rate, no cost; an empty probing template, no insert.
 */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { FormField } from '@/components/shared/FormField'
import { usePermissions } from '@/hooks/usePermissions'
import { camMachineApi, masterApi, type CamMachine, type CamMachineReview, type CamProbeTemplate } from '@/lib/api'
import { CAM_DIALECTS, type CamDialect } from '@/lib/camSettings'
import { buildMachine, buildProbes, EMPTY_MACHINE, loadProbes, parseZero, PROBE_TITLES, rupees, saveProbes, type MachineForm, type ProbeForm } from '@/lib/camMachine'
import { apiMessage } from '@/lib/errors'
import { Fold, Hint, SELECT } from './CamUi'

const TONE = { refuse: 'text-red-700', warn: 'text-amber-700', note: 'text-muted-foreground' } as const
const SEL_KEY = 'cam-machine-id'

function MachineForm({ machine, onDone }: { machine: CamMachine | null; onDone: () => void }) {
  const qc = useQueryClient()
  const types = useQuery({ queryKey: ['machine-types'], queryFn: masterApi.getMachineTypes, staleTime: 300_000 })
  const [f, setF] = useState<MachineForm>(machine ? {
    name: machine.name, control: machine.control, travelX: machine.travelX, travelY: machine.travelY, travelZ: machine.travelZ, coordSign: machine.coordSign,
    maxRpm: String(machine.maxRpm), maxFeed: String(machine.maxFeed), rapidRate: String(machine.rapidRate), toolChangeSec: machine.toolChangeSec, toolPockets: String(machine.toolPockets),
    rotary: machine.rotary, machineType: machine.machineType ?? '',
  } : EMPTY_MACHINE)
  const [error, setError] = useState('')
  const set = (p: Partial<MachineForm>) => setF({ ...f, ...p })
  const save = useMutation({
    mutationFn: (body: NonNullable<ReturnType<typeof buildMachine> extends infer R ? R extends { body: infer B } ? B : never : never>) => (machine ? camMachineApi.update(machine.id, body) : camMachineApi.create(body)),
    onSuccess: (row: CamMachine) => { void qc.invalidateQueries({ queryKey: ['cam-machines'] }); localStorage.setItem(SEL_KEY, row.id); toast({ title: machine ? 'Machine saved' : 'Machine added' }); onDone() },
    onError: e => toast({ title: 'Could not save the machine', description: apiMessage(e), variant: 'destructive' }),
  })
  const num = (key: keyof MachineForm, label: string, hint?: string) => (
    <FormField label={label} hint={hint}><Input type="number" inputMode="decimal" value={f[key]} onChange={e => set({ [key]: e.target.value } as Partial<MachineForm>)} /></FormField>
  )
  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
        <FormField label="Machine name"><Input value={f.name} maxLength={150} onChange={e => set({ name: e.target.value })} /></FormField>
        <FormField label="Control">
          <select aria-label="Control" className={SELECT} value={f.control} onChange={e => set({ control: e.target.value })}>
            {CAM_DIALECTS.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
          </select>
        </FormField>
        {num('travelX', 'X travel (mm)')}{num('travelY', 'Y travel (mm)')}{num('travelZ', 'Z travel (mm)')}
        <FormField label="Machine position runs" hint="As the position screen shows it">
          <select aria-label="Machine position direction" className={SELECT} value={f.coordSign} onChange={e => set({ coordSign: e.target.value as MachineForm['coordSign'] })}>
            <option value="NEGATIVE">From 0 to minus (usual on Fanuc)</option><option value="POSITIVE">From 0 to plus</option>
          </select>
        </FormField>
        {num('maxRpm', 'Highest spindle speed (rpm)')}{num('maxFeed', 'Highest cutting feed (mm/min)')}{num('rapidRate', 'Rapid rate (mm/min)')}
        {num('toolChangeSec', 'One tool change (s)')}{num('toolPockets', 'Tool pockets')}
        <FormField label="Rotary axes">
          <select aria-label="Rotary axes" className={SELECT} value={f.rotary} onChange={e => set({ rotary: e.target.value as MachineForm['rotary'] })}>
            <option value="NONE">None</option><option value="A">A</option><option value="B">B</option><option value="AB">A and B</option>
          </select>
        </FormField>
        <FormField label="Machine type for the hour rate" hint="Its rate under Machine rates prices the program">
          <select aria-label="Machine type" className={SELECT} value={f.machineType} onChange={e => set({ machineType: e.target.value })}>
            <option value="">No price</option>
            {types.data?.map(t => <option key={t.code} value={t.code}>{t.name}</option>)}
          </select>
        </FormField>
      </div>
      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
      <div className="flex gap-2">
        <Button size="sm" disabled={save.isPending} onClick={() => { const r = buildMachine(f); if ('error' in r) setError(r.error); else { setError(''); save.mutate(r.body) } }}>{machine ? 'Save machine' : 'Add machine'}</Button>
        <Button size="sm" variant="outline" onClick={onDone}>Cancel</Button>
        {machine && <Button size="sm" variant="outline" disabled={save.isPending} onClick={() => save.mutate({ isActive: false } as never)}>Switch off</Button>}
      </div>
    </div>
  )
}

/** Machine check, time and cost of the program on screen. `code` is what the person sees (with any probing lines). */
export function MachinePanel({ label, code }: { label: string; code: string }) {
  const { can } = usePermissions()
  const machines = useQuery({ queryKey: ['cam-machines'], queryFn: () => camMachineApi.list() })
  const [pick, setPick] = useState(() => localStorage.getItem(SEL_KEY) ?? '')
  const [zero, setZero] = useState({ x: '', y: '', z: '' })
  const [editing, setEditing] = useState<'new' | 'edit' | null>(null)
  const [error, setError] = useState('')
  const [review, setReview] = useState<CamMachineReview | null>(null)
  const list = machines.data ?? []
  const machine = list.find(m => m.id === pick) ?? null
  const run = useMutation({
    mutationFn: (z: { x: number; y: number; z: number } | null) => camMachineApi.review(machine!.id, { programs: [{ label, code }], ...(z ? { zero: z } : {}) }),
    onSuccess: setReview,
    onError: e => toast({ title: 'Could not check the program', description: apiMessage(e), variant: 'destructive' }),
  })
  const one = review?.programs[0]
  return (
    <Fold title="Machine check, time and cost" summary={machine ? machine.name : 'choose a machine'}>
      <div className="space-y-3">
        {!list.length && editing !== 'new' && <Hint>No machine in the library yet. {can('cam.use') ? <>Press <b>Add a machine</b> and type its travel, speed, feed and tool pockets.</> : 'Ask someone with CAM change rights to add one.'}</Hint>}
        <div className="flex flex-wrap items-end gap-3">
          {list.length > 0 && (
            <FormField label="Machine" className="min-w-48">
              <select aria-label="Machine" className={SELECT} value={machine?.id ?? ''} onChange={e => { setPick(e.target.value); localStorage.setItem(SEL_KEY, e.target.value); setReview(null) }}>
                <option value="">Choose…</option>
                {list.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </FormField>
          )}
          {can('cam.use') && editing === null && <Button size="sm" variant="outline" onClick={() => setEditing('new')}>Add a machine</Button>}
          {can('cam.use') && editing === null && machine && <Button size="sm" variant="outline" onClick={() => setEditing('edit')}>Change this machine</Button>}
        </div>
        {editing && <MachineForm key={editing + (machine?.id ?? '')} machine={editing === 'edit' ? machine : null} onDone={() => setEditing(null)} />}
        {machine && editing === null && (
          <>
            <p className="text-xs text-muted-foreground">
              The travel is checked from work zero, so type the machine position of the work offset: move the tool to work zero and read X, Y and Z on the machine position
              screen ({machine.coordSign === 'NEGATIVE' ? 'from 0 to minus' : 'from 0 to plus'} on this machine). Leave empty and the travel is not checked.
            </p>
            <div className="grid gap-3 sm:grid-cols-4">
              {(['x', 'y', 'z'] as const).map(k => (
                <FormField key={k} label={`Work offset machine ${k.toUpperCase()} (mm)`}>
                  <Input type="number" inputMode="decimal" value={zero[k]} onChange={e => setZero({ ...zero, [k]: e.target.value })} />
                </FormField>
              ))}
              <div className="flex items-end"><Button disabled={run.isPending} onClick={() => { const z = parseZero(zero.x, zero.y, zero.z); if (z.zero === null && 'error' in z && z.error) setError(z.error ?? ''); else { setError(''); run.mutate(z.zero) } }}>{run.isPending ? 'Checking…' : 'Check this program'}</Button></div>
            </div>
            {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
          </>
        )}
        {one && (
          <div className="space-y-2" aria-label="Machine check result">
            <Alert variant={one.check.ok ? 'default' : 'destructive'}>
              <AlertDescription>{one.check.ok ? `Inside ${review!.machine.name}'s limits${one.check.travelChecked ? '' : ' (travel not checked)'}.` : `Do not run this on ${review!.machine.name} as it is.`}</AlertDescription>
            </Alert>
            <ul className="space-y-1 text-sm">{one.check.findings.map((f, i) => <li key={i} className={TONE[f.level]}>{f.text}</li>)}</ul>
            <div className="grid gap-2 text-sm sm:grid-cols-4">
              <p>Reach X <b>{one.check.reach.x ? one.check.reach.x.join(' to ') : '—'}</b></p>
              <p>Y <b>{one.check.reach.y ? one.check.reach.y.join(' to ') : '—'}</b></p>
              <p>Z <b>{one.check.reach.z ? one.check.reach.z.join(' to ') : '—'}</b> mm</p>
              <p>Tools <b>{one.check.tools.length ? one.check.tools.map(t => `T${t}`).join(' ') : '—'}</b></p>
            </div>
            <div className="rounded-md border bg-muted/30 p-3 text-sm" aria-label="Machining cost, internal">
              <p>
                <b>{one.time.totalMin.toFixed(1)} min</b> = cutting {one.time.cutMin.toFixed(1)} + rapid {one.time.rapidMin.toFixed(1)} + tool changes {one.time.changeMin.toFixed(1)} ({one.time.changes})
                {one.time.dwellMin > 0 && <> + dwell {one.time.dwellMin.toFixed(1)}</>}
              </p>
              {one.cost.cost !== null ? <p className="mt-1 text-base font-semibold">Machining cost {rupees(one.cost.cost)}</p> : <p className="mt-1 font-medium text-amber-700">No cost: {one.cost.rateText}</p>}
              {one.cost.cost !== null && <p className="text-xs text-muted-foreground">{one.cost.rateText} Internal figure: does not include material, tools or setup.</p>}
              {one.timeUnread > 0 && <p className="text-xs text-muted-foreground">{one.timeUnread} line(s) were not read for the time, so it is a little short.</p>}
            </div>
          </div>
        )}
      </div>
    </Fold>
  )
}

/** The shop's own probing macro lines for the start of the program. */
export function ProbingPanel({ code, control, onInsert }: { code: string; control: CamDialect; onInsert: (code: string) => void }) {
  const [forms, setForms] = useState<ProbeForm[]>(loadProbes)
  const [error, setError] = useState('')
  const [warning, setWarning] = useState('')
  const set = (kind: ProbeForm['kind'], p: Partial<ProbeForm>) => { const next = forms.map(f => (f.kind === kind ? { ...f, ...p } : f)); setForms(next); saveProbes(next) }
  const insert = useMutation({
    mutationFn: (templates: CamProbeTemplate[]) => camMachineApi.probing({ code, control, templates }),
    onSuccess: (r) => { onInsert(r.code); setWarning(r.warning); setError('') },
    onError: e => setError(apiMessage(e) ?? 'Could not put the probing lines in'),
  })
  return (
    <Fold title="Work-zero probing" summary="your own macro lines">
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground">
          CAM does not know your control&apos;s probe macros. Type the macro call lines from your probe or machine manual for each routine, with {'{X} {Y} {Z} {D}'} where the numbers go
          (for example <code>G65 P9810 X{'{X}'} Y{'{Y}'} Z{'{Z}'}</code>). The lines go into the program right after its work offset line, exactly as typed. An empty template, or a number that is not given, is refused.
        </p>
        {forms.map(f => (
          <div key={f.kind} className="space-y-2">
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={f.on} onChange={e => set(f.kind, { on: e.target.checked })} />{PROBE_TITLES[f.kind]}</label>
            {f.on && (
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Macro call lines (one per line)">
                  <textarea aria-label={`${PROBE_TITLES[f.kind]} lines`} rows={3} maxLength={1200} value={f.lines} onChange={e => set(f.kind, { lines: e.target.value })} className="w-full rounded-md border border-input bg-background p-2 font-mono text-sm" />
                </FormField>
                <div className="grid grid-cols-4 gap-2">
                  {(f.kind === 'CORNER' ? (['x', 'y', 'z'] as const) : (['x', 'y', 'z', 'd'] as const)).map(k => (
                    <FormField key={k} label={`{${k.toUpperCase()}}`}><Input type="number" inputMode="decimal" value={f[k]} onChange={e => set(f.kind, { [k]: e.target.value } as Partial<ProbeForm>)} /></FormField>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
        {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
        {warning && <Alert variant="destructive"><AlertDescription>{warning}</AlertDescription></Alert>}
        <Button size="sm" disabled={insert.isPending} onClick={() => { const r = buildProbes(forms); if ('error' in r) setError(r.error); else insert.mutate(r.templates) }}>Put at the start of this program</Button>
      </div>
    </Fold>
  )
}
