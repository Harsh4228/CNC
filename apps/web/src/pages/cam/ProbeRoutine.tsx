/**
 * Code step, mill programs: probing routines written by CAM for Fanuc and Haas (surface, bore, boss, web, pocket, corner, tool length,
 * tool diameter, in-process check). The top view shows the ball and the path; the sheet lists the variables and settings.
 * Other controls: no primary source was found, so nothing is written for them: use the typed templates above.
 */
import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import { camProbeApi, type CamRoutineResult } from '@/lib/api'
import type { CamDialect } from '@/lib/camSettings'
import { buildRoutine, EMPTY_ROUTINE, KIND_FIELDS, pictureBox, ROUTINE_TITLES, type RoutineField, type RoutineForm } from '@/lib/camProbeRoutine'
import { apiMessage } from '@/lib/errors'
import { Fold, Hint, SELECT } from './CamUi'

const STROKE = { rapid: '#9ca3af', pos: '#2563eb', probe: '#dc2626' } as const

/** Top view (X to the right, Y up): the feature, the path (grey rapid, blue positioning feed, red probe feed) and the ball at each touch */
export function RoutinePicture({ p }: { p: CamRoutineResult['picture'] }) {
  const b = pictureBox(p)
  const sw = Math.max(b.w, b.h) / 300
  return (
    <svg viewBox={`${b.x} ${-(b.y + b.h)} ${b.w} ${b.h}`} role="img" aria-label="Top view of the probe path" className="h-64 w-full rounded-md border bg-muted/20">
      <g transform="scale(1,-1)" fill="none" strokeWidth={sw}>
        {p.shape.type === 'circle' && <circle cx={p.cx} cy={p.cy} r={p.shape.w / 2} stroke="#374151" strokeDasharray={p.shape.inside ? undefined : `${sw * 6} ${sw * 3}`} />}
        {p.shape.type === 'rect' && <rect x={p.cx - p.shape.w / 2} y={p.cy - p.shape.h / 2} width={Math.max(p.shape.w, sw)} height={Math.max(p.shape.h, sw)} stroke="#374151" />}
        {p.segments.map((s, i) => <line key={i} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke={STROKE[s.t]} strokeDasharray={s.t === 'rapid' ? `${sw * 5} ${sw * 4}` : undefined} />)}
        {p.touches.map((t, i) => <circle key={i} cx={t.x} cy={t.y} r={p.ball} stroke="#dc2626" fill="#dc262622" />)}
      </g>
    </svg>
  )
}

function Words() {
  const q = useQuery({ queryKey: ['cam-probe-words'], queryFn: camProbeApi.words, staleTime: 300_000 })
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading the word table…</p>
  if (q.isError || !q.data) return <p className="text-sm text-red-700" role="alert">Could not load the word table. Reload the page.</p>
  return (
    <div className="space-y-2 text-sm">
      <ul className="space-y-1">
        {q.data.words.map(w => (
          <li key={w.control + w.word} className="min-w-0 break-words">
            <b>{w.control} {w.word}</b>: {w.meaning}. {w.rule}. <span className={w.confidence === 'high' ? '' : 'font-medium text-amber-700'}>Source: {w.source}, confidence {w.confidence}.</span>{w.note ? ` ${w.note}.` : ''}
          </li>
        ))}
      </ul>
      <p className="font-semibold">Nothing is written for these controls (no primary source was found). Use the typed templates:</p>
      <ul className="list-disc space-y-1 pl-5">{q.data.notFound.map(n => <li key={n.control} className="break-words"><b>{n.control}</b> {n.topic}. {n.text}</li>)}</ul>
    </div>
  )
}

export function ProbeRoutinePanel({ code, control, onInsert }: { code: string; control: CamDialect; onInsert: (code: string) => void }) {
  const supported = control === 'FANUC' || control === 'HAAS'
  const [f, setF] = useState<RoutineForm>({ ...EMPTY_ROUTINE, control: control === 'FANUC' ? 'FANUC' : 'HAAS' })
  const [error, setError] = useState('')
  const [result, setResult] = useState<CamRoutineResult | null>(null)
  const set = (p: Partial<RoutineForm>) => { setF({ ...f, ...p }); setResult(null) }
  const make = useMutation({
    mutationFn: (insert: boolean) => {
      const r = buildRoutine({ ...f, control: control === 'FANUC' ? 'FANUC' : 'HAAS' }, insert ? code : undefined)
      if ('error' in r) return Promise.reject(new Error(r.error))
      return camProbeApi.routine(r.body)
    },
    onSuccess: (r, insert) => { setError(''); setResult(r); if (insert && r.code) onInsert(r.code) },
    onError: e => setError(e instanceof Error && !('response' in e) ? e.message : apiMessage(e) ?? 'Could not make the routine'),
  })
  const fields = KIND_FIELDS[f.kind]
  const tool = f.kind.startsWith('TOOL')
  const isDir = (k: RoutineField) => k === 'dir' || k === 'dirX' || k === 'dirY'
  return (
    <Fold title="Probing routines made by CAM" summary={supported ? 'Fanuc and Haas' : 'not for this control'}>
      <div className="space-y-3">
        {!supported ? (
          <Hint>CAM writes probing routines for Fanuc and Haas only. No primary source was found for this control&apos;s probing words, so nothing is written. Use the typed templates above.</Hint>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">
              Every move toward the part is a slow G1, then one G31 probe move. The program stops with an alarm if the probe did not touch, was already on, or reads out of tolerance. Offsets are changed only after all checks pass.
              Not run on a real machine: prove it with the tool and probe raised.
            </p>
            <div className="grid gap-3 sm:grid-cols-3">
              <FormField label="Routine">
                <select aria-label="Routine" className={SELECT} value={f.kind} onChange={e => set({ kind: e.target.value as RoutineForm['kind'] })}>
                  {Object.entries(ROUTINE_TITLES).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
                </select>
              </FormField>
              {!tool && (
                <FormField label="What to do" hint="Set offsets, or only check the size while machining">
                  <select aria-label="What to do" className={SELECT} value={f.mode} onChange={e => set({ mode: e.target.value as RoutineForm['mode'] })}>
                    <option value="SET">Set the offsets</option><option value="CHECK">Measure only (in-process)</option>
                  </select>
                </FormField>
              )}
              <FormField label="Probe tool number" hint="Optional: T and G43 are put in"><Input type="number" inputMode="numeric" value={f.probeToolNo} onChange={e => set({ probeToolNo: e.target.value })} /></FormField>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
              {(Object.entries(fields) as [RoutineField, string][]).filter(([k]) => !(f.mode === 'CHECK' && !tool && k.startsWith('offset'))).map(([k, label]) => (
                <FormField key={k} label={label}>
                  <Input type={k.startsWith('offset') || k === 'axis' || k === 'store' ? 'text' : 'number'} inputMode={k.startsWith('offset') || k === 'axis' || k === 'store' ? 'text' : 'decimal'}
                    placeholder={isDir(k) ? '1 or -1' : undefined} value={f[k]} onChange={e => set({ [k]: e.target.value } as Partial<RoutineForm>)} />
                </FormField>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
              <FormField label="Safe Z (mm)"><Input type="number" inputMode="decimal" value={f.safeZ} onChange={e => set({ safeZ: e.target.value })} /></FormField>
              <FormField label="Approach distance (mm)"><Input type="number" inputMode="decimal" value={f.approach} onChange={e => set({ approach: e.target.value })} /></FormField>
              <FormField label="Over-travel (mm)"><Input type="number" inputMode="decimal" value={f.overTravel} onChange={e => set({ overTravel: e.target.value })} /></FormField>
              <FormField label="Stylus ball radius (mm)"><Input type="number" inputMode="decimal" value={f.ballRadius} onChange={e => set({ ballRadius: e.target.value })} /></FormField>
              <FormField label="Positioning feed (mm/min)"><Input type="number" inputMode="decimal" value={f.positioningFeed} onChange={e => set({ positioningFeed: e.target.value })} /></FormField>
              <FormField label="Probe feed (mm/min)" hint="2500 at most"><Input type="number" inputMode="decimal" value={f.probeFeed} onChange={e => set({ probeFeed: e.target.value })} /></FormField>
              <FormField label="Tolerance (mm)"><Input type="number" inputMode="decimal" value={f.tolerance} onChange={e => set({ tolerance: e.target.value })} /></FormField>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Your lines before the routine (probe on)" hint="Optional, as typed">
                <textarea aria-label="Probe on lines" rows={2} maxLength={600} value={f.probeOn} onChange={e => set({ probeOn: e.target.value })} className="w-full rounded-md border border-input bg-background p-2 font-mono text-sm" />
              </FormField>
              <FormField label="Your lines after the routine (probe off)" hint="Optional, as typed">
                <textarea aria-label="Probe off lines" rows={2} maxLength={600} value={f.probeOff} onChange={e => set({ probeOff: e.target.value })} className="w-full rounded-md border border-input bg-background p-2 font-mono text-sm" />
              </FormField>
            </div>
            {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant={result ? 'outline' : 'default'} disabled={make.isPending} onClick={() => make.mutate(false)}>{make.isPending ? 'Making…' : 'Make the routine'}</Button>
              {result && <Button size="sm" disabled={make.isPending} onClick={() => make.mutate(true)}>Put in this program</Button>}
            </div>
            {result && (
              <div className="space-y-3" aria-label="Probing sheet">
                <h4 className="text-sm font-semibold">Probing sheet: {result.title}</h4>
                {result.warnings.map(w => <Alert key={w} variant="destructive"><AlertDescription>{w}</AlertDescription></Alert>)}
                <RoutinePicture p={result.picture} />
                <p className="text-xs text-muted-foreground">Top view: grey dashed = rapid at safe Z, blue = positioning feed, red = probe feed, circles = the ball at the expected touch.</p>
                <div className="grid gap-3 md:grid-cols-2">
                  <pre className="max-h-72 overflow-auto rounded-md border bg-muted/30 p-2 font-mono text-xs">{result.lines.join('\n')}</pre>
                  <table className="w-full text-xs"><thead><tr className="text-left"><th className="pr-2">Variable</th><th>Holds</th></tr></thead>
                    <tbody>{result.variables.map(v => <tr key={v.name}><td className="pr-2 font-mono">{v.name}</td><td className="break-words">{v.meaning}</td></tr>)}</tbody></table>
                </div>
              </div>
            )}
          </>
        )}
        <Fold title="Probing words, sources and what is not written"><Words /></Fold>
      </div>
    </Fold>
  )
}
