/** Check step: the tool path pictures, the holes found, the lathe threads, the tolerances, and saving the setups to the route. */
import { useQuery } from '@tanstack/react-query'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { ProofBadge } from '@/components/engineering/ProofBadge'
import { proveOutApi, type CamHole, type CamResult, type CamRouteStep } from '@/lib/api'
import { threadsFor, type CamSettings } from '@/lib/camSettings'
import type { ProgramTab } from './CodeStep'
import { CamRoute, type CamSetupRow } from './CamRoute'
import { CamThreads } from './CamThreads'
import { Fold, Hint, SELECT } from './CamUi'
import { HoleMap } from './CamViews'
import { DfmReport } from './DfmReport'

const SIDE = { A: 'from end A', B: 'from end B', R: 'from the side' }

export function CheckStep({ made, programs, settings, onChange, revId, routeRows, route }: {
  made: CamResult | null; programs: ProgramTab[]; settings: CamSettings; onChange: (s: CamSettings) => void
  revId: string; routeRows: CamSetupRow[] | null; route: CamRouteStep[]
}) {
  const proof = useQuery({ queryKey: ['nc-proof-by-revision', revId], queryFn: () => proveOutApi.byRevision(revId), enabled: !!revId, retry: false })
  const pictures = programs.filter(p => p.picture)
  if (!made && !pictures.length) return <Hint>Nothing to check yet. Make code first (top right, or under Operations): the tool path pictures and the checks appear here.</Hint>
  return (
    <div className="min-w-0 space-y-3">
      <Fold title="Can it be made well?" summary="thin walls, deep holes, tight tolerances, set-ups"><DfmReport revId={revId} /></Fold>
      <Fold title="Proof on the machine" summary={proof.data?.length ? 'how far each saved program is proven on the machine' : 'no saved NC program for this part yet'}>
        {proof.isLoading && <p className="text-sm text-muted-foreground">Loading...</p>}
        {proof.error && <p role="alert" className="text-sm text-red-700">Could not read the proof state. <button type="button" className="underline" onClick={() => { void proof.refetch() }}>Try again</button></p>}
        {proof.data && proof.data.length === 0 && <p className="text-sm text-muted-foreground">No NC program is saved for this part yet. After you save one, its prove-out record (dry run, first part measured) is shown here.</p>}
        {proof.data && proof.data.length > 0 && (
          <ul className="space-y-2 text-sm">
            {proof.data.map(p => (
              <li key={p.versionId} className="flex min-w-0 flex-wrap items-center gap-2">
                <a className="min-w-0 break-all font-mono underline" href={`/engineering/nc-programs/${p.programId}/versions/${p.versionId}?tab=prove`}>{p.programNo} v{p.version}</a>
                <ProofBadge proof={p.proof} />
              </li>
            ))}
          </ul>
        )}
      </Fold>
      {made?.part.warnings.length ? (
        <Alert><AlertDescription><ul className="list-disc pl-4">{made.part.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></AlertDescription></Alert>
      ) : null}
      {pictures.length > 0 && (
        <Fold title="Tool path" summary="the pictures of what the tool does" defaultOpen>
          <div className="space-y-6">{pictures.map(p => <div key={p.id} className="space-y-2"><p className="text-sm font-semibold">{p.label}</p>{p.picture}</div>)}</div>
        </Fold>
      )}
      {made && <Fold title={`Holes (${made.part.holes.length})`} summary="and which ones are tapped"><Holes holes={made.part.holes} outerDia={made.part.maxDia} settings={settings} onChange={onChange} /></Fold>}
      {made && made.part.diameters.length > 0 && (
        <Fold title="Lathe threads" summary="mark the diameters that are threads"><CamThreads diameters={made.part.diameters} settings={settings} onChange={onChange} /></Fold>
      )}
      {made?.tolerance && (
        <Fold title="Tolerances" summary="what the code aims at">
          <div className="space-y-2 text-sm">
            <p>From {made.tolerance.drawing}. The code aims at the middle of the tolerance for these diameters:</p>
            {made.tolerance.matched.length === 0 && <p className="text-muted-foreground">None matched.</p>}
            <ul>
              {made.tolerance.matched.map((m, i) => (
                <li key={i}>
                  {m.balloonNo && <b className="mr-2">Balloon {m.balloonNo}</b>}
                  {m.from === 'MODEL' && <b className="mr-2">Model PMI {m.name.replace(' (model PMI)', '')}</b>}
                  {m.bore ? 'Bore' : 'Outside'} Ø{m.dia} → cut to Ø{m.aim}
                </li>
              ))}
            </ul>
            {made.tolerance.unmatched.length > 0 && (
              <p className="text-amber-700">No tolerance found for: {made.tolerance.unmatched.map(u => `Ø${u.dia}`).join(', ')}. Cut to the model size.</p>
            )}
            {made.tolerance.notes.map((n, i) => <p key={`n${i}`} className="text-amber-700">{n}</p>)}
          </div>
        </Fold>
      )}
      {routeRows && routeRows.length > 0 && (
        <Fold title="Save to the route" summary="add the setups as route steps or set their time"><CamRoute revId={revId} rows={routeRows} route={route} /></Fold>
      )}
    </div>
  )
}

function Holes({ holes, outerDia, settings, onChange }: { holes: CamHole[]; outerDia: number; settings: CamSettings; onChange: (s: CamSettings) => void }) {
  if (!holes.length) return <p className="text-sm text-muted-foreground">No holes found apart from the bore.</p>
  const sizes = [...new Set(holes.filter(h => !h.note && h.side !== 'R').map(h => h.dia))]
  const choose = (dia: number, name: string) => {
    const thread = threadsFor(dia).find(t => t.name === name)
    const others = settings.mill.taps.filter(t => t.holeDia !== dia)
    onChange({ ...settings, mill: { ...settings.mill, taps: thread ? [...others, { holeDia: dia, name, pitch: thread.pitch, drillDia: thread.drill }] : others } })
  }
  return (
    <div className="space-y-3">
      {sizes.length > 0 && (
        <div className="rounded-md border p-3">
          <p className="mb-2 text-sm font-semibold">Threads (the model does not say which holes are tapped. Take it from the drawing.)</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {sizes.map(dia => (
              <label key={dia} className="flex items-center gap-2 text-sm">
                <span className="w-24">Ø{dia} hole</span>
                <select className={SELECT} value={settings.mill.taps.find(t => t.holeDia === dia)?.name ?? ''} onChange={e => choose(dia, e.target.value)}>
                  <option value="">Drill only</option>
                  {threadsFor(dia).map(t => <option key={t.name} value={t.name}>Tap {t.name} (drill {t.drill})</option>)}
                </select>
              </label>
            ))}
          </div>
        </div>
      )}
      <HoleMap holes={holes.filter(h => h.side !== 'R')} outerDia={outerDia} />
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1">No</th><th>Ø</th><th>X</th><th>Y</th><th>Depth</th><th>Kind</th><th>Drilled</th><th>Note</th></tr></thead>
          <tbody>
            {[...holes.filter(h => h.side !== 'R'), ...holes.filter(h => h.side === 'R')].map((h, i) => (
              <tr key={i} className="border-b">
                <td className="py-1">{i + 1}</td><td>{h.dia}</td><td>{h.x}</td><td>{h.y}</td>
                <td>{Math.round((h.top - h.bottom) * 1000) / 1000}</td><td>{h.through ? 'Through' : 'Blind'}</td><td>{SIDE[h.side]}</td>
                <td className="text-amber-700">{h.note ?? (h.side === 'R' ? `4th axis: hole at ${h.angle}° round the part, from outside Ø${(2 * h.y).toFixed(1)}` : '')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
