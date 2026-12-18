/**
 * "Propose operations": from the model's holes and pockets and the CAM tool library, a suggested operation list that
 * is shown first and only added to the by-hand list when the person says so. Nothing is cut or generated from here.
 */
import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { AlertTriangle, Wand2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { FormField } from '@/components/shared/FormField'
import { CAM_MATERIAL_GROUPS, camApi, type CamFeature, type CamManualOperation, type CamMaterialGroup } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { kindName, operationSummary } from '@/lib/camWorkspace'
import { SELECT } from './CamUi'

interface Props {
  revId: string
  /** The holes and pockets to propose for: the picked ones, or every one when none is picked */
  scope: CamFeature[]
  all: boolean
  ops: CamManualOperation[]
  material: CamMaterialGroup
  onMaterial: (g: CamMaterialGroup) => void
  onAdd: (added: CamManualOperation[]) => void
}

export function ByHandPropose({ revId, scope, all, ops, material, onMaterial, onAdd }: Props) {
  const [edge, setEdge] = useState('0.5')
  const [callouts, setCallouts] = useState<Record<string, string>>({})
  const holes = scope.filter(f => f.kind === 'HOLE')
  const run = useMutation({
    mutationFn: () => camApi.propose(revId, {
      materialGroup: material,
      ...(all ? {} : { features: scope.map(f => f.id) }),
      callouts: Object.fromEntries(Object.entries(callouts).filter(([id, t]) => t.trim() && holes.some(h => h.id === id))),
      reservedToolNos: ops.map(o => o.toolNo),
      edgeBreakMm: Math.max(0, Number(edge) || 0),
    }),
    onError: (e) => toast({ title: 'Could not propose operations', description: apiMessage(e), variant: 'destructive' }),
  })
  const result = run.data
  const add = () => {
    if (!result?.operations.length) return
    onAdd(result.operations.map(p => p.op))
    toast({ title: `${result.operations.length} operations added`, description: 'Check them in the list, edit what you need, then make the code.' })
    run.reset()
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Suggests spotting, drilling, tapping and pocket milling for {all ? 'every hole and pocket of the model' : `the ${scope.length} you picked`}, with tools from the tool library. You see the list first. Nothing is made until you press <b>Make code</b>.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Work material">
          <select aria-label="Work material for the proposal" className={SELECT} value={material} onChange={e => { onMaterial(e.target.value as CamMaterialGroup); run.reset() }}>
            {CAM_MATERIAL_GROUPS.map(([g, label]) => <option key={g} value={g}>{g} · {label}</option>)}
          </select>
        </FormField>
        <FormField label="Edge break on pockets (mm)" hint="0 leaves it out">
          <Input type="number" inputMode="decimal" min={0} max={5} step="0.1" value={edge} onChange={e => { setEdge(e.target.value); run.reset() }} />
        </FormField>
      </div>
      {holes.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-xs text-muted-foreground">Hole notes from the drawing, for tapping or chamfering ({holes.length} holes)</summary>
          <p className="mt-1 text-xs text-muted-foreground">Type what the drawing says, such as M8x1.25, M10 LH, C0.5 or countersink. Left empty, a hole is only spotted and drilled.</p>
          <ul className="mt-1 grid max-h-44 gap-1 overflow-y-auto sm:grid-cols-2">
            {holes.map(h => (
              <li key={h.id} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-xs" title={h.label}>{h.label}</span>
                <Input aria-label={`Note for ${h.label}`} className="h-8 w-28" maxLength={60} value={callouts[h.id] ?? ''} onChange={e => { setCallouts(c => ({ ...c, [h.id]: e.target.value })); run.reset() }} />
              </li>
            ))}
          </ul>
        </details>
      )}
      <Button variant="outline" disabled={run.isPending || scope.length === 0} onClick={() => run.mutate()}>
        <Wand2 className="mr-2 h-4 w-4" />{run.isPending ? 'Working it out…' : 'Propose operations'}
      </Button>
      {scope.length === 0 && <p className="text-xs text-muted-foreground">This model has no holes or pockets to propose for.</p>}

      {result && (
        <div className="space-y-2" aria-live="polite">
          {result.operations.length > 0 ? (
            <>
              <ol className="space-y-1">
                {result.operations.map((p, i) => (
                  <li key={i} className="rounded-md border bg-background p-2 text-xs">
                    <p className="font-medium">{i + 1}. {kindName(p.op.kind)} · T{p.op.toolNo} · {p.tool.code}{operationSummary(p.op) ? ` · ${operationSummary(p.op)}` : ''}</p>
                    <p className="text-muted-foreground">{p.why}</p>
                    {p.warnings.map((w, k) => <p key={k} className="text-amber-700">{w}</p>)}
                  </li>
                ))}
              </ol>
              <Button onClick={add}>Add these {result.operations.length} operations to the list{ops.length ? ' (after the ones already there)' : ''}</Button>
            </>
          ) : <p className="text-sm">Nothing could be proposed.</p>}
          {result.notes.length > 0 && (
            <ul className="space-y-1">
              {result.notes.map((n, i) => (
                <li key={i} className={`flex gap-1 text-xs ${n.level === 'refused' ? 'text-amber-700' : 'text-muted-foreground'}`}>
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{n.text}
                </li>
              ))}
            </ul>
          )}
          {result.libraryTools === 0 && <p className="text-xs text-muted-foreground">The tool library has no drills, end mills, taps or chamfer mills yet. Add them under CAM tool library.</p>}
        </div>
      )}
    </div>
  )
}
