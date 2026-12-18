/**
 * EXPERIMENTAL simultaneous multi-axis finishing on a surface the user types (wavy sheet, twisted blade face, cylinder patch).
 * The result goes to the machine simulation and into a PREVIEW program. A machine program is made only by the server and only
 * when the machine's kinematics are typed and confirmed and the control's own tool-centre-point words are typed; until then the
 * panel says in plain words what is missing. Not proven on a machine.
 */
import { useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { FormField } from '@/components/shared/FormField'
import { camMachineApi, type CamMachine } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { DEFAULT_FLOW, SURFACE_FIELDS, makeFlowFinish, type FlowSettings, type MultiAxisResult, type SurfaceDef, type SurfaceKind } from '@/lib/multiaxis'
import { Hint, SELECT } from './CamUi'

const START: Record<SurfaceKind, SurfaceDef> = {
  WAVE: { kind: 'WAVE', origin: [-20, -15, 0], length: 40, width: 30, p1: 3, p2: 20, side: 1 },
  BLADE: { kind: 'BLADE', origin: [0, 0, 0], length: 40, width: 50, p1: 30, p2: 10, side: 1 },
  CYLINDER: { kind: 'CYLINDER', origin: [0, 0, 0], length: 30, width: 90, p1: 25, p2: 0, side: 1 },
}

/** `simulated`: the last machine simulation (its program text and whether it found nothing wrong) */
export function MultiAxisPanel({ machine, onSimulate, simulated }: { machine: CamMachine; onSimulate: (code: string, label: string) => void; simulated: { code: string; clear: boolean } | null }) {
  const kin = machine.kinematics
  const [s, setS] = useState<SurfaceDef>(START.WAVE)
  const [fl, setFl] = useState<FlowSettings>(DEFAULT_FLOW)
  const [res, setRes] = useState<MultiAxisResult | null>(null)
  const [error, setError] = useState('')
  const status = useQuery({ queryKey: ['cam-multiaxis-status', machine.id, machine.kinematics?.confirmedAt ?? '', JSON.stringify(machine.kinematics?.tcp ?? null)], queryFn: () => camMachineApi.releaseStatus(machine.id) })
  const [program, setProgram] = useState('')
  const release = useMutation({
    mutationFn: () => camMachineApi.release(machine.id, {
      label: SURFACE_FIELDS[s.kind].title, feed: fl.feed,
      points: (res?.solution?.points ?? []).map(p => ({ x: p.tip[0], y: p.tip[1], z: p.tip[2], a: p.tilt, c: p.turn, ...(p.rapid ? { rapid: true } : {}) })),
    }),
    onSuccess: r => { setProgram(r.program); toast({ title: 'Experimental machine program made', description: r.warning }) },
    onError: e => { setProgram(''); toast({ title: 'Not released as a machine program', description: apiMessage(e), variant: 'destructive' }) },
  })
  const fields = SURFACE_FIELDS[s.kind]
  const blocked = res ? !res.solution || res.problems.length > 0 : true
  const simOk = !!res && simulated?.code === res.preview && simulated.clear
  const field = (label: string, value: number, on: (v: number) => void) => (
    <FormField label={label} className="min-w-0"><Input type="number" inputMode="decimal" value={Number.isFinite(value) ? value : ''} onChange={e => on(e.target.value === '' ? NaN : Number(e.target.value))} /></FormField>
  )
  const make = () => {
    if (!kin) return
    const nums = [...s.origin, s.length, s.width, s.p1, s.p2, fl.ballRadius, fl.leadDeg, fl.stepover, fl.pointStep, fl.retract, fl.feed]
    if (nums.some(n => !Number.isFinite(n))) { setError('Every number must be filled in.'); return }
    setError(''); setProgram('')
    setRes(makeFlowFinish(kin, s, fl, SURFACE_FIELDS[s.kind].title))
  }
  const stats = useMemo(() => {
    const c = res?.solution
    if (!c) return null
    const cut = c.points.filter(p => !p.rapid)
    return { points: c.points.length, tilt: [Math.min(...cut.map(p => p.tilt)), Math.max(...cut.map(p => p.tilt))], turn: [Math.min(...cut.map(p => p.turn)), Math.max(...cut.map(p => p.turn))] }
  }, [res])

  if (!kin) return <Hint>Type this machine&apos;s kinematics first (above). The multi-axis angles cannot be worked out without them.</Hint>
  return (
    <div className="space-y-3">
      <Alert variant="destructive"><AlertDescription>Experimental. Not proven on a machine. This makes a path on a surface you type, for the simulation. It does not look at the rest of the part, and it is not a finishing strategy for production.</AlertDescription></Alert>
      <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
        <FormField label="Surface" className="min-w-0">
          <select aria-label="Surface kind" className={SELECT} value={s.kind} onChange={e => { setS(START[e.target.value as SurfaceKind]); setRes(null); setProgram('') }}>
            {(Object.keys(SURFACE_FIELDS) as SurfaceKind[]).map(k => <option key={k} value={k}>{SURFACE_FIELDS[k].title}</option>)}
          </select>
        </FormField>
        {field(fields.length, s.length, v => setS({ ...s, length: v }))}{field(fields.width, s.width, v => setS({ ...s, width: v }))}
        {field(fields.p1, s.p1, v => setS({ ...s, p1: v }))}{field(fields.p2, s.p2, v => setS({ ...s, p2: v }))}
        {(['X', 'Y', 'Z'] as const).map((a, i) => field(`Position ${a} (mm)`, s.origin[i], v => setS({ ...s, origin: s.origin.map((o, j) => (j === i ? v : o)) as SurfaceDef['origin'] })))}
        <FormField label="Tool side" className="min-w-0">
          <select aria-label="Tool side" className={SELECT} value={s.side} onChange={e => setS({ ...s, side: Number(e.target.value) as 1 | -1 })}>
            <option value="1">One side of the surface</option><option value="-1">The other side</option>
          </select>
        </FormField>
      </div>
      <p className="text-xs text-muted-foreground">{fields.help}</p>
      <div className="grid gap-3 sm:grid-cols-3 md:grid-cols-6">
        {field('Ball radius (mm)', fl.ballRadius, v => setFl({ ...fl, ballRadius: v }))}{field('Lead angle (deg)', fl.leadDeg, v => setFl({ ...fl, leadDeg: v }))}
        {field('Stepover (mm)', fl.stepover, v => setFl({ ...fl, stepover: v }))}{field('Point spacing (mm)', fl.pointStep, v => setFl({ ...fl, pointStep: v }))}
        {field('Retract (mm)', fl.retract, v => setFl({ ...fl, retract: v }))}{field('Feed (mm/min)', fl.feed, v => setFl({ ...fl, feed: v }))}
        <FormField label="Rows run along" className="min-w-0">
          <select aria-label="Row direction" className={SELECT} value={fl.rows} onChange={e => setFl({ ...fl, rows: e.target.value as 'U' | 'V' })}>
            <option value="U">First direction</option><option value="V">Second direction</option>
          </select>
        </FormField>
      </div>
      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={make}>Make the preview path</Button>
        {res && !blocked && <Button size="sm" variant="outline" onClick={() => onSimulate(res.preview, 'Multi-axis preview')}>Show it in the machine simulation</Button>}
      </div>
      {res && (
        <div className="space-y-2" aria-label="Multi-axis result">
          {stats && <p className="text-sm">{stats.points} points. {kin.tiltAxis} from <b>{stats.tilt[0].toFixed(1)}</b> to <b>{stats.tilt[1].toFixed(1)}</b>, C from <b>{stats.turn[0].toFixed(1)}</b> to <b>{stats.turn[1].toFixed(1)}</b> degrees.</p>}
          {res.problems.length === 0 && res.solution && <Alert><AlertDescription>The angles are inside the typed limits and the travel. The preview below is for the simulator only.</AlertDescription></Alert>}
          <ul className="space-y-1 text-sm text-red-700">{res.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
          {res.preview && (
            <details>
              <summary className="cursor-pointer text-sm font-medium">Preview program, not for a machine ({res.preview.split('\n').length} lines)</summary>
              <pre className="mt-2 max-h-48 overflow-auto rounded-md border bg-muted/30 p-2 text-xs">{res.preview.split('\n').slice(0, 40).join('\n')}{res.preview.split('\n').length > 40 ? '\n…' : ''}</pre>
            </details>
          )}
          <div className="space-y-2 rounded-md border p-3">
            <p className="text-sm font-semibold">Machine program</p>
            {status.isLoading && <p className="text-sm text-muted-foreground">Checking what is typed…</p>}
            {status.isError && <p className="text-sm text-red-700">Could not check the machine&apos;s settings. Reload and try again.</p>}
            {status.data && !status.data.allowed && (
              <>
                <p className="text-sm font-medium text-amber-700">No machine program can be made yet:</p>
                <ul className="list-disc space-y-1 pl-5 text-sm">{status.data.blockers.map((b, i) => <li key={i}>{b}</li>)}</ul>
              </>
            )}
            {status.data?.allowed && (
              <>
                <p className="text-sm text-muted-foreground">Kinematics and the control&apos;s word are typed and confirmed. Run the simulation above first and fix every finding.</p>
                <Button size="sm" variant="outline" disabled={blocked || !simOk || release.isPending} onClick={() => release.mutate()}>{release.isPending ? 'Making…' : 'Make the experimental machine program'}</Button>
                {blocked ? <p className="text-xs text-muted-foreground">Fix the problems listed above first.</p> : !simOk && <p className="text-xs text-muted-foreground">Run this preview in the machine simulation first. It must show no travel, rotary or collision finding.</p>}
              </>
            )}
            {program && (
              <textarea readOnly aria-label="Experimental machine program" rows={8} value={program} className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs" />
            )}
          </div>
        </div>
      )}
    </div>
  )
}
