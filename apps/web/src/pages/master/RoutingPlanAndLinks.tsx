/**
 * Routing tab helpers:
 *   PlanWithAiButton   — AI plans the operations from the item's PRIMARY drawing (current revision, all
 *                        dimensions verified) → review → confirm replaces the routing steps
 *   DimensionLinksCard — which operation makes / checks each dimension (feeds inspection plans and NC programs)
 */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle, Link2, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Modal } from '@/components/shared/Modal'
import { AiProgress } from '@/components/shared/AiProgress'
import { EDITABLE, useEditMode } from '@/components/shared/EditMode'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi, runAiJob } from '@/lib/api'
import { PlanReview, type Plan, type PlanOp, type DrawingRow } from './DrawingExtractionPanel'

const errMsg = (e: any) => e?.response?.data?.message ?? e?.message

/** The item's primary drawing, current revision (what the routing is planned from). */
function usePrimaryRevision(itemId: string) {
  const { data } = useQuery({
    queryKey: ['item-drawings', itemId],
    queryFn: () => engineeringApi.getDrawings({ itemId }),
    select: (d: any) => ((Array.isArray(d) ? d : d?.items ?? []) as DrawingRow[]).find(x => x.isPrimary) ?? null,
  })
  return { drawing: data ?? null, revId: data?.currentRevisionData?.id ?? null }
}

export function PlanWithAiButton({ itemId, hasOps }: { itemId: string; hasOps: boolean }) {
  const qc = useQueryClient()
  const { drawing, revId } = usePrimaryRevision(itemId)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const { data: aiStatus, isLoading: aiStatusLoading } = useQuery({ queryKey: ['ai-status'], queryFn: engineeringApi.getAiStatus, staleTime: 60_000 })
  const { data: ext, isLoading: extLoading } = useQuery({
    queryKey: ['item-dimensions', revId],
    queryFn: () => engineeringApi.getDrawingExtraction(revId!),
    enabled: !!revId,
    retry: false,
  })
  const unverified: number = ext?.checks?.unverified ?? 0
  const dimCount: number = ext?.dimensions?.length ?? 0

  const planMutation = useMutation({
    mutationFn: () => { setElapsed(0); return runAiJob<Plan>(() => engineeringApi.planProcess(revId!), setElapsed) },
    onSuccess: (p) => setPlan(p),
    onError: (e) => toast({ title: 'AI planning failed', description: errMsg(e), variant: 'destructive' }),
  })
  const confirm = useMutation({
    mutationFn: (ops: PlanOp[]) => engineeringApi.confirmPlan(revId!, { operations: ops }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['routing-full-bulk'] })
      qc.invalidateQueries({ queryKey: ['item-routing-ops', itemId] })
      qc.invalidateQueries({ queryKey: ['operations-master'] })
      qc.invalidateQueries({ queryKey: ['item-dimensions', revId] })
      qc.invalidateQueries({ queryKey: ['item', itemId] })
      toast({ title: 'Routing updated from the plan', description: 'It is a Draft until approved. Dimensions are linked to their operations.' })
      setPlan(null)
    },
    onError: (e) => toast({ title: 'Could not update the routing', description: errMsg(e), variant: 'destructive' }),
  })

  const blocked = !(aiStatus as any)?.configured ? 'AI is not configured'
    : !revId ? 'Upload the primary drawing first (Drawings tab)'
      : !dimCount ? 'Add the dimensions first (Dimensions tab)'
        : unverified ? `Verify all dimensions first (${unverified} not verified — Dimensions tab)` : null

  return (
    <>
      {blocked && !aiStatusLoading && !extLoading && <span className="self-center text-xs text-muted-foreground">{blocked}</span>}
      <Button size="sm" variant="outline" className="border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100"
        disabled={!!blocked || planMutation.isPending} title={blocked ?? `Plan from ${drawing?.drawingNo ?? 'the primary drawing'}`}
        onClick={() => (!hasOps || window.confirm('Plan the process again with AI? Confirming the plan replaces the current steps.')) && planMutation.mutate()}>
        <Sparkles className="mr-1 h-3 w-3" />{hasOps ? 'Re-plan with AI' : 'Plan with AI'}
      </Button>
      {planMutation.isPending && (
        <div className="basis-full"><AiProgress label="Planning the process — operations, machines, cutting data, work instructions…" elapsedSec={elapsed} /></div>
      )}
      <Modal open={!!plan} onOpenChange={(v) => { if (!v) setPlan(null) }} title="AI process plan — review before saving" size="xl"
        footer={plan ? (
          <>
            <span className="mr-auto text-xs text-muted-foreground">{hasOps ? 'Replaces the current steps (the routing goes back to Draft).' : 'Creates the routing steps.'}</span>
            <Button variant="outline" size="sm" onClick={() => setPlan(null)}>Cancel</Button>
            <Button size="sm" className="bg-purple-600 text-white hover:bg-purple-700" disabled={confirm.isPending || !plan.operations.length}
              onClick={() => confirm.mutate(plan.operations)}>
              <CheckCircle className="mr-1 h-3.5 w-3.5" />{confirm.isPending ? 'Saving…' : `Use these ${plan.operations.length} operations`}
            </Button>
          </>
        ) : undefined}>
        {plan && <PlanReview plan={plan} onChange={ops => setPlan({ ...plan, operations: ops })} />}
      </Modal>
    </>
  )
}

/** Which operation makes each dimension of the primary drawing (set by the AI plan; adjust here). */
export function DimensionLinksCard({ itemId, ops }: { itemId: string; ops: any[] }) {
  const qc = useQueryClient()
  const { editing } = useEditMode()
  const { revId } = usePrimaryRevision(itemId)
  const { data: ext, isLoading: dimsLoading } = useQuery({
    queryKey: ['item-dimensions', revId],
    queryFn: () => engineeringApi.getDrawingExtraction(revId!),
    enabled: !!revId,
    retry: false,
  })
  const dims: any[] = [...(ext?.dimensions ?? [])].sort((a, b) =>
    String(a.balloonNo ?? '~').localeCompare(String(b.balloonNo ?? '~'), undefined, { numeric: true }))

  const link = useMutation({
    mutationFn: ({ dimId, opId }: { dimId: string; opId: string | null }) => engineeringApi.updateDimension(dimId, { routingOperationId: opId }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['item-dimensions', revId] })
      qc.invalidateQueries({ queryKey: ['routing-full-bulk'] })
    },
    onError: (e) => toast({ title: 'Could not link', description: errMsg(e), variant: 'destructive' }),
  })

  if (!revId || !dims.length || !ops.length) return null
  const linked = dims.filter(d => d.routingOperationId).length
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Link2 className="h-4 w-4" />Dimensions → operations
          <Badge variant={linked === dims.length ? 'success' : 'warning'} className="text-xs">{linked}/{dims.length} linked</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <div className="max-h-96 overflow-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-muted"><tr className="text-left text-muted-foreground">
              <th className="px-3 py-1.5 font-medium">Bal</th>
              <th className="px-3 py-1.5 font-medium">Dimension</th>
              <th className="px-3 py-1.5 font-medium">Nominal / tolerance</th>
              <th className="px-3 py-1.5 font-medium">Made / checked in</th>
            </tr></thead>
            <tbody className="divide-y">
              {dims.map(d => {
                const op = ops.find(o => o.id === d.routingOperationId)
                return (
                  <tr key={d.id} className={d.isCritical ? 'bg-amber-50/40' : ''}>
                    <td className="px-3 py-1.5 font-mono font-semibold">{d.balloonNo ?? '—'}{d.isCritical && <span className="ml-1 text-amber-500">★</span>}</td>
                    <td className="px-3 py-1.5">{d.dimensionName}</td>
                    <td className="px-3 py-1.5 font-mono">{d.nominalValue ?? ''} {d.toleranceText ?? ''}</td>
                    <td className="px-3 py-1.5">
                      {editing ? (
                        <select value={d.routingOperationId ?? ''} disabled={link.isPending}
                          onChange={e => link.mutate({ dimId: d.id, opId: e.target.value || null })}
                          className={`h-7 max-w-[240px] rounded-md border px-1 text-xs ${EDITABLE}`}>
                          <option value="">— not linked —</option>
                          {ops.map(o => <option key={o.id} value={o.id}>Op {o.sequence} — {o.operation?.name ?? '?'}{o.machineType ? ` (${o.machineType})` : ''}</option>)}
                        </select>
                      ) : op
                        ? <span>Op {op.sequence} — {op.operation?.name ?? '?'}</span>
                        : <span className="text-amber-700">not linked</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  )
}
