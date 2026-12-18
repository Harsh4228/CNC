/**
 * Code step, mill programs: tombstone, pallet and fixture-plate setups. Several parts or faces are fixed at once and each
 * position has its OWN work offset (G54 to G59; G54.1 Pxx is refused in words) and, if the table turns, its angle. The
 * programs already made are given to the positions and ONE program runs them in order with a safe move between, checked
 * against the machine library from each position's own work zero. The setup sheet below the program lists every position.
 * Nothing is guessed: no work zero position, no travel check; a machine without the rotary axis, a refusal.
 */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Layers } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/use-toast'
import { EmptyState } from '@/components/shared/EmptyState'
import { FormField } from '@/components/shared/FormField'
import { StatTile } from '@/components/shared/StatTile'
import { usePermissions } from '@/hooks/usePermissions'
import { camMachineApi, camSetupApi, type CamSetupKind, type CamSetupPosition, type CamSetupProgram } from '@/lib/api'
import type { CamDialect } from '@/lib/camSettings'
import { buildPosition, EMPTY_POSITION, KIND_TITLES, nextFree, positionWords, WORK_OFFSETS, type PositionForm } from '@/lib/camSetups'
import { apiMessage } from '@/lib/errors'
import { Fold, SELECT } from './CamUi'
import { CamProgram } from './CamProgram'

const TONE = { refuse: 'text-red-700', warn: 'text-amber-700', note: 'text-muted-foreground' } as const

export interface SetupProgramChoice { id: string; label: string; code: string }

export function SetupsPanel({ programs, dialect, fileName }: { programs: SetupProgramChoice[]; dialect: CamDialect; fileName: string }) {
  const { can } = usePermissions()
  const qc = useQueryClient()
  const positions = useQuery({ queryKey: ['cam-setups'], queryFn: () => camSetupApi.list() })
  const machines = useQuery({ queryKey: ['cam-machines'], queryFn: () => camMachineApi.list() })
  const [name, setName] = useState('')
  const [form, setForm] = useState<PositionForm>(EMPTY_POSITION)
  const [error, setError] = useState('')
  const [chosen, setChosen] = useState<Record<string, string>>({})
  const [result, setResult] = useState<CamSetupProgram | null>(null)

  const all = positions.data ?? []
  const names = [...new Set(all.map(p => p.setupName))]
  const setup = name || names[0] || ''
  const mine = all.filter(p => p.setupName === setup).sort((a, b) => a.positionNo - b.positionNo)
  const set = (p: Partial<PositionForm>) => setForm({ ...form, ...p })

  const add = useMutation({
    mutationFn: camSetupApi.create,
    onSuccess: (row: CamSetupPosition) => {
      void qc.invalidateQueries({ queryKey: ['cam-setups'] })
      setName(row.setupName); setResult(null); setError('')
      setForm({ ...form, setupName: row.setupName, ...nextFree([...mine, row]), label: '', zeroX: '', zeroY: '', zeroZ: '' })
      toast({ title: 'Position added' })
    },
    onError: e => toast({ title: 'Could not add the position', description: apiMessage(e), variant: 'destructive' }),
  })
  const off = useMutation({
    mutationFn: (id: string) => camSetupApi.update(id, { isActive: false }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['cam-setups'] }); setResult(null); toast({ title: 'Position switched off' }) },
    onError: e => toast({ title: 'Could not switch the position off', description: apiMessage(e), variant: 'destructive' }),
  })
  const make = useMutation({
    mutationFn: () => camSetupApi.program({
      setupName: setup, dialect,
      programs: mine.filter(p => chosen[p.id]).map(p => ({ positionId: p.id, code: programs.find(x => x.id === chosen[p.id])?.code ?? '' })),
    }),
    onSuccess: setResult,
    onError: e => toast({ title: 'Could not make the program', description: apiMessage(e), variant: 'destructive' }),
  })
  const missing = mine.filter(p => !chosen[p.id])
  const num = (key: keyof PositionForm, label: string, hint?: string) => (
    <FormField label={label} hint={hint}><Input type="number" inputMode="decimal" value={form[key]} onChange={e => set({ [key]: e.target.value } as Partial<PositionForm>)} /></FormField>
  )

  return (
    <Fold title="Tombstone, pallet and fixture setups" summary={setup ? `${setup}: ${mine.length} position${mine.length === 1 ? '' : 's'}` : 'several parts or faces, one program'}>
      <div className="min-w-0 space-y-4">
        <p className="text-xs text-muted-foreground">Each position has its own work offset (G54 to G59, six at most; G54.1 Pxx is not written). Give each position one of the programs made above; one program then runs them in order, with the tool raised to home between them.</p>
        {positions.isLoading && <Skeleton className="h-24 w-full" />}
        {positions.isError && <Alert variant="destructive"><AlertDescription>The setups could not be loaded. <Button size="sm" variant="outline" onClick={() => void positions.refetch()}>Try again</Button></AlertDescription></Alert>}
        {positions.isSuccess && !all.length && <EmptyState icon={Layers} title="No setup yet" description="Add the first position below: a name for the setup, a label, and its work offset." />}

        {names.length > 0 && (
          <FormField label="Setup" className="max-w-sm">
            <select aria-label="Setup" className={SELECT} value={setup} onChange={e => { setName(e.target.value); setResult(null); setForm({ ...form, setupName: e.target.value, ...nextFree(all.filter(p => p.setupName === e.target.value)) }) }}>
              {names.map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </FormField>
        )}

        {mine.length > 0 && (
          <ul className="space-y-2" aria-label="Positions">
            {mine.map(p => (
              <li key={p.id} className="grid min-w-0 gap-2 rounded-md border p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,16rem)_auto] sm:items-center">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium" title={p.label}>{p.positionNo}. {p.label} <span className="text-xs font-normal text-muted-foreground">({KIND_TITLES[p.kind]})</span></p>
                  <p className="break-words text-xs text-muted-foreground">{positionWords(p)}</p>
                </div>
                <select aria-label={`Program for position ${p.positionNo}`} className={SELECT} value={chosen[p.id] ?? ''} onChange={e => { setChosen({ ...chosen, [p.id]: e.target.value }); setResult(null) }}>
                  <option value="">Choose the program…</option>
                  {programs.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}
                </select>
                {can('cam.use') && <Button size="sm" variant="ghost" className="whitespace-nowrap" disabled={off.isPending} onClick={() => off.mutate(p.id)}>Switch off</Button>}
              </li>
            ))}
          </ul>
        )}

        {can('cam.use') && (
          <div className="space-y-3 rounded-md border p-3">
            <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
              <FormField label="Setup name"><Input value={form.setupName} maxLength={150} placeholder="Tombstone 1" onChange={e => set({ setupName: e.target.value })} /></FormField>
              <FormField label="Kind">
                <select aria-label="Kind" className={SELECT} value={form.kind} onChange={e => set({ kind: e.target.value as CamSetupKind })}>
                  {(Object.keys(KIND_TITLES) as CamSetupKind[]).map(k => <option key={k} value={k}>{KIND_TITLES[k]}</option>)}
                </select>
              </FormField>
              <FormField label="Machine" hint="From the machine library">
                <select aria-label="Machine" className={SELECT} value={form.machineId} onChange={e => set({ machineId: e.target.value })}>
                  <option value="">No machine: no travel check</option>
                  {(machines.data ?? []).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </FormField>
              {num('positionNo', 'Position number', 'The order they run in')}
              <FormField label="Label"><Input value={form.label} maxLength={150} placeholder="Face 1, part A" onChange={e => set({ label: e.target.value })} /></FormField>
              <FormField label="Work offset">
                <select aria-label="Work offset" className={SELECT} value={form.workOffset} onChange={e => set({ workOffset: e.target.value })}>
                  {WORK_OFFSETS.map(o => <option key={o} value={o}>{o}</option>)}
                </select>
              </FormField>
              <FormField label="Table turns about">
                <select aria-label="Rotary axis" className={SELECT} value={form.rotaryAxis} onChange={e => set({ rotaryAxis: e.target.value as PositionForm['rotaryAxis'] })}>
                  <option value="">Does not turn</option><option value="A">A</option><option value="B">B</option>
                </select>
              </FormField>
              {num('rotaryAngle', 'Angle (°)', 'Measure the offset at this angle')}
              {num('zeroX', 'Work zero machine X (mm)', 'As the position screen shows it')}{num('zeroY', 'Work zero machine Y (mm)')}{num('zeroZ', 'Work zero machine Z (mm)')}
            </div>
            {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
            <Button size="sm" variant="outline" disabled={add.isPending} onClick={() => { const r = buildPosition(form); if ('error' in r) setError(r.error); else { setError(''); add.mutate(r.body) } }}>Add position</Button>
          </div>
        )}

        {mine.length > 0 && (
          <div className="space-y-2">
            {!programs.length && <p className="text-xs text-muted-foreground">No program has been made yet. Press <b>Make code</b> at the top first, then give each position its program.</p>}
            {missing.length > 0 && programs.length > 0 && <p className="text-xs text-muted-foreground">Choose a program for {missing.map(p => `position ${p.positionNo}`).join(', ')}.</p>}
            <Button disabled={make.isPending || !can('cam.view') || missing.length > 0 || !programs.length} onClick={() => make.mutate()}>Make the one program</Button>
          </div>
        )}

        {result && (
          <div className="min-w-0 space-y-3" aria-label="Setup result">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <StatTile label="Positions" value={result.positions.length} />
              <StatTile label="Tools in all" value={result.tools.length} />
              <StatTile label="Run time" value={result.totalMin} unit="min" hint="Estimate from the program's own moves" />
              <StatTile label="Verdict" value={result.code ? (result.ok ? 'Inside limits' : 'Do not run') : 'Refused'} tone={result.ok ? 'success' : 'danger'} />
            </div>
            <Alert variant={result.ok ? 'default' : 'destructive'}>
              <AlertDescription>{result.ok ? `The positions are inside ${result.machine?.name ?? 'the limits that could be checked'}.` : result.code ? 'Do not run this as it is. Read the lines below.' : 'No program was made. Read the lines below.'}</AlertDescription>
            </Alert>
            <ul className="space-y-1 text-sm">{result.findings.map((f, i) => <li key={i} className={`break-words ${TONE[f.level]}`}>{f.text}</li>)}</ul>
            {result.sheet.length > 0 && (
              <div className="min-w-0 rounded-md border p-3" aria-label="Setup sheet">
                <p className="text-sm font-semibold">Setup sheet: {result.setupName}{result.machine ? ` on ${result.machine.name}` : ''}</p>
                <ol className="mt-2 space-y-1 text-sm">{result.sheet.map((l, i) => <li key={i} className="break-words">{l}</li>)}</ol>
                <p className="mt-2 text-xs text-muted-foreground">Touch off each work offset on the machine with the table at that position&apos;s angle, then type the offset values in before the first run.</p>
              </div>
            )}
            {result.code && <CamProgram code={result.code} notes={[]} steps={null} controller={dialect} fileName={fileName.replace(/(\.[^.]+)?$/, '-setup$1')} programNo="1000" />}
          </div>
        )}
      </div>
    </Fold>
  )
}
