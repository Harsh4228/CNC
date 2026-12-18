/**
 * Code step, mill programs: machine simulation with kinematics. The shop types its machine's kinematic chain once; then any
 * program (or the experimental multi-axis preview) is moved through the machine: table, rotary axes, spindle head, tool. Travel,
 * rotary limits and collisions of tool, holder and head with stock, fixtures and table are reported by line. Boxes and cylinders of
 * the sizes the user types; not the machine's real shape. Not proven on a machine.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Pause, Play } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { FormField } from '@/components/shared/FormField'
import { StatTile } from '@/components/shared/StatTile'
import { usePermissions } from '@/hooks/usePermissions'
import { camMachineApi } from '@/lib/api'
import { EMPTY_BOX, MAX_FIXTURES, buildSim, loadSim, saveSim, type BoxForm, type SimForm } from '@/lib/camKinematics'
import { simulateMachine, type SimResult, type SimSetup } from '@/lib/machineSim'
import { Fold, Hint, SELECT } from './CamUi'
import { KinematicsForm } from './KinematicsForm'
import { MachineSimView } from './MachineSimView'
import { MultiAxisPanel } from './MultiAxisPanel'

const SEL_KEY = 'cam-machine-id'
const TONE = { travel: 'text-red-700', rotary: 'text-red-700', collision: 'text-red-700', program: 'text-amber-700' } as const

function BoxFields({ value, onChange, onRemove }: { value: BoxForm; onChange: (b: BoxForm) => void; onRemove?: () => void }) {
  const f = (k: keyof BoxForm, label: string) => (
    <FormField label={label} className="min-w-0"><Input type="number" inputMode="decimal" value={value[k]} onChange={e => onChange({ ...value, [k]: e.target.value })} /></FormField>
  )
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <FormField label="Name" className="min-w-40"><Input value={value.name} maxLength={40} onChange={e => onChange({ ...value, name: e.target.value })} /></FormField>
        {onRemove && <Button size="sm" variant="ghost" onClick={onRemove}>Remove</Button>}
      </div>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">{f('x0', 'X lowest')}{f('y0', 'Y lowest')}{f('z0', 'Z lowest')}{f('x1', 'X highest')}{f('y1', 'Y highest')}{f('z1', 'Z highest')}</div>
    </div>
  )
}

export function MachineSimPanel({ label, code }: { label: string; code: string }) {
  const { can } = usePermissions()
  const machines = useQuery({ queryKey: ['cam-machines'], queryFn: () => camMachineApi.list() })
  const [pick, setPick] = useState(() => localStorage.getItem(SEL_KEY) ?? '')
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState<SimForm>(loadSim)
  const [error, setError] = useState('')
  const [run, setRun] = useState<{ result: SimResult; setup: SimSetup; code: string; title: string } | null>(null)
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const list = machines.data ?? []
  const machine = list.find(m => m.id === pick) ?? null
  const kin = machine?.kinematics ?? null

  const simulate = (text: string, title: string) => {
    if (!kin) return
    const r = buildSim(form)
    if ('error' in r) { setError(r.error); return }
    setError(''); saveSim(form)
    const result = simulateMachine(text, kin, r.setup)
    setRun({ result, setup: r.setup, code: text, title }); setIndex(0); setPlaying(false)
  }
  const frames = run?.result.frames.length ?? 0
  const timer = useRef<number | null>(null)
  useEffect(() => {
    if (!playing || !frames) return
    timer.current = window.setInterval(() => setIndex(i => { if (i >= frames - 1) { setPlaying(false); return i }; return Math.min(frames - 1, i + Math.max(1, Math.round(frames / 400))) }), 40)
    return () => { if (timer.current) window.clearInterval(timer.current) }
  }, [playing, frames])
  const here = run?.result.frames[Math.min(index, Math.max(0, frames - 1))]
  const bad = useMemo(() => run?.result.events.filter(e => e.kind !== 'program') ?? [], [run])
  const setFix = (i: number, b: BoxForm) => setForm({ ...form, fixtures: form.fixtures.map((x, j) => (j === i ? b : x)) })
  const num = (k: 'toolDia' | 'toolLength' | 'holderDia' | 'holderLength', label: string) => (
    <FormField label={label} className="min-w-0"><Input type="number" inputMode="decimal" value={form[k]} onChange={e => setForm({ ...form, [k]: e.target.value })} /></FormField>
  )

  return (
    <Fold title="Machine simulation (5-axis, kinematics)" summary={kin ? `${machine?.name}: ${kin.type.replace('_', '-').toLowerCase()}${kin.confirmedAt ? '' : ', not confirmed'}` : 'experimental, not proven on a machine'}>
      <div className="space-y-4">
        <Alert variant="destructive"><AlertDescription>Experimental. Not proven on a machine. It moves boxes and cylinders of the sizes you type through the kinematics you type, so it is only as true as those numbers. It does not replace the control&apos;s graphics and a dry run.</AlertDescription></Alert>
        {machines.isLoading && <Skeleton className="h-10 w-full" />}
        {machines.isError && <p className="text-sm text-red-700">Could not load the machines. Reload the page and try again.</p>}
        {!machines.isLoading && !list.length && <Hint>No machine in the library yet. Add one under <b>Machine check, time and cost</b>, then type its kinematics here.</Hint>}
        {list.length > 0 && (
          <FormField label="Machine" className="min-w-48 max-w-sm">
            <select aria-label="Machine for the simulation" className={SELECT} value={machine?.id ?? ''} onChange={e => { setPick(e.target.value); localStorage.setItem(SEL_KEY, e.target.value); setRun(null); setEditing(false) }}>
              <option value="">Choose…</option>{list.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </FormField>
        )}
        {machine && (
          <div className="space-y-2">
            {kin
              ? <p className="text-sm">Kinematics: <b>{kin.type.replace('_', '-').toLowerCase()}</b>, {kin.tiltAxis} tilt {kin.tiltMin} to {kin.tiltMax}, C {kin.turnMin < -9999 ? 'endless' : `${kin.turnMin} to ${kin.turnMax}`}. {kin.confirmedAt ? <span className="text-emerald-700">Confirmed {new Date(kin.confirmedAt).toLocaleString()}.</span> : <span className="text-amber-700">Not confirmed.</span>}</p>
              : <Hint>This machine has no kinematics typed. {can('cam.use') ? <>Press <b>Type the kinematics</b> and enter the axis layout, pivots and travel.</> : 'Ask someone with CAM change rights to type them.'}</Hint>}
            {can('cam.use') && !editing && <Button size="sm" variant="outline" onClick={() => setEditing(true)}>{kin ? 'Change the kinematics' : 'Type the kinematics'}</Button>}
            {editing && <KinematicsForm key={machine.id + (kin?.confirmedAt ?? '')} machine={machine} onDone={() => setEditing(false)} />}
          </div>
        )}
        {machine && kin && !editing && (
          <>
            <div className="space-y-3 rounded-md border p-3">
              <p className="text-sm font-semibold">Tool and shapes to check against (typed by you, in mm)</p>
              <p className="text-xs text-muted-foreground">One tool and holder size is used for every tool of the program. Stock and fixtures are boxes in the part frame (origin at work zero). Shapes that are not boxes are not modelled: use the smallest box that holds them.</p>
              <div className="grid gap-3 sm:grid-cols-4">{num('toolDia', 'Tool diameter')}{num('toolLength', 'Tool length below the holder')}{num('holderDia', 'Holder diameter')}{num('holderLength', 'Holder length')}</div>
              {form.stock ? <BoxFields value={form.stock} onChange={b => setForm({ ...form, stock: b })} onRemove={() => setForm({ ...form, stock: null })} /> : <Button size="sm" variant="outline" onClick={() => setForm({ ...form, stock: EMPTY_BOX('stock') })}>Add the stock box</Button>}
              {form.fixtures.map((b, i) => <BoxFields key={i} value={b} onChange={x => setFix(i, x)} onRemove={() => setForm({ ...form, fixtures: form.fixtures.filter((_, j) => j !== i) })} />)}
              {form.fixtures.length < MAX_FIXTURES && <Button size="sm" variant="outline" onClick={() => setForm({ ...form, fixtures: [...form.fixtures, EMPTY_BOX(`fixture ${form.fixtures.length + 1}`)] })}>Add a fixture box</Button>}
              {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
              <div><Button onClick={() => simulate(code, label)}>Run the simulation of this program</Button></div>
              <p className="text-xs text-muted-foreground">X Y Z are read as the tool tip in the part frame, A/B and C as the rotary command. A program with a work offset for each tilted plane (3+2 code with G55 and more) is not placed correctly; the notes say so.</p>
            </div>
            {run && (
              <div className="space-y-3" aria-label="Machine simulation result">
                <p className="text-sm font-medium">{run.title}</p>
                <Alert variant={run.result.clear ? 'default' : 'destructive'}><AlertDescription>{run.result.clear ? 'Nothing wrong found within what is modelled (travel, rotary limits, boxes and cylinders you typed).' : `${run.result.events.length} finding(s). Do not run this on the machine as it is.`}</AlertDescription></Alert>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  <StatTile label="Moves followed" value={run.result.stats.moves} />
                  <StatTile label={`${kin.tiltAxis} reached`} value={run.result.stats.tilt ? `${run.result.stats.tilt[0].toFixed(0)} to ${run.result.stats.tilt[1].toFixed(0)}` : '—'} unit="deg" />
                  <StatTile label="Travel / rotary / collision" value={`${bad.filter(e => e.kind === 'travel').length} / ${bad.filter(e => e.kind === 'rotary').length} / ${bad.filter(e => e.kind === 'collision').length}`} tone={bad.length ? 'danger' : 'success'} />
                  <StatTile label="Checked positions" value={run.result.stats.samples} />
                </div>
                {frames > 0 && (
                  <>
                    <MachineSimView kin={kin} setup={run.setup} frames={run.result.frames} index={index} />
                    <div className="flex flex-wrap items-center gap-3">
                      <Button size="sm" variant="outline" aria-label={playing ? 'Pause' : 'Play'} onClick={() => { if (index >= frames - 1) setIndex(0); setPlaying(!playing) }}>{playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}</Button>
                      <input type="range" aria-label="Position in the program" className="min-w-40 flex-1" min={0} max={Math.max(0, frames - 1)} value={Math.min(index, frames - 1)} onChange={e => { setIndex(Number(e.target.value)); setPlaying(false) }} />
                      {here && <span className="min-w-0 text-xs tabular-nums text-muted-foreground">line {here.line} · X{here.tip[0].toFixed(1)} Y{here.tip[1].toFixed(1)} Z{here.tip[2].toFixed(1)} · {kin.tiltAxis}{here.tilt.toFixed(1)} C{here.turn.toFixed(1)}{here.bad ? ' · PROBLEM' : ''}</span>}
                    </div>
                  </>
                )}
                {run.result.events.length > 0 && (
                  <ul className="space-y-1 text-sm">
                    {run.result.events.map((e, i) => (
                      <li key={i} className={`${TONE[e.kind]} break-words`}>
                        <button type="button" className="text-left underline-offset-2 hover:underline" onClick={() => { setIndex(e.frame); setPlaying(false) }}>Line {e.line}: {e.text}</button>
                      </li>
                    ))}
                  </ul>
                )}
                <ul className="space-y-1 text-xs text-muted-foreground">{run.result.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
              </div>
            )}
            <Fold title="Experimental multi-axis finishing" summary="typed surface, preview only until the control's word is typed">
              <MultiAxisPanel machine={machine} onSimulate={simulate} simulated={run ? { code: run.code, clear: run.result.clear } : null} />
            </Fold>
          </>
        )}
      </div>
    </Fold>
  )
}
