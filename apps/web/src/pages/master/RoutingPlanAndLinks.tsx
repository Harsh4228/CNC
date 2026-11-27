/**
 * Routing tab helpers:
 *   PlanWithAiButton   — AI plans the operations from the item's PRIMARY drawing (current revision, all
 *                        dimensions verified) → review → confirm replaces the routing steps
 *   DimensionLinksCard — which operation makes / checks each dimension (feeds inspection plans and NC programs)
 */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle, Link2, MessageSquare, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Modal } from '@/components/shared/Modal'
import { AiProgress } from '@/components/shared/AiProgress'
import { EDITABLE, useEditMode } from '@/components/shared/EditMode'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi, runAiJob } from '@/lib/api'
import type { PreviousPlanStep } from '@/lib/api/engineering'
import { Textarea } from '@/components/ui/textarea'
import { PlanReview, type Plan, type PlanOp, type DrawingRow } from './DrawingExtractionPanel'
import { errorText } from '@/lib/errors'

const errMsg = (e: unknown) => errorText(e)

/** The item's primary drawing, current revision (what the routing is planned from). */
function usePrimaryRevision(itemId: string) {
  const { data } = useQuery({
    queryKey: ['item-drawings', itemId],
    queryFn: () => engineeringApi.getDrawings({ itemId }),
    select: (d: any) => ((Array.isArray(d) ? d : d?.items ?? []) as DrawingRow[]).find(x => x.isPrimary) ?? null,
  })
  return { drawing: data ?? null, revId: data?.currentRevisionData?.id ?? null }
}

/** The plan under review, as the AI reads it when asked to improve it */
const asPreviousPlan = (plan: Plan): PreviousPlanStep[] => {
  const dimById = new Map(plan.dimensions.map(d => [d.id, d]))
  return plan.operations.map(op => ({
    sequence: op.sequence, operationName: op.operationName, machineType: op.machineType, isExternal: op.isExternal,
    vendorCode: op.vendorCode ?? null, setupTimeMin: op.setupTimeMin, cycleTimeMin: op.cycleTimeMin,
    balloons: op.dimensionIds.flatMap(id => {
      const d = dimById.get(id)
      return d ? [(d.balloonNo ? `#${d.balloonNo}` : d.dimensionName).slice(0, 30)] : []
    }),
    tools: op.tools.map(t => (typeof t === 'string' ? t
      : [t.position, t.existingToolCode ?? t.name, t.existingInsertCode && `+ ${t.existingInsertCode}`, t.specification].filter(Boolean).join(' ')).slice(0, 300)),
  }))
}

const EXAMPLE = [
  'e.g.',
  '- Turning on CNC-02 (turning center), not on the VTL.',
  '- 1st setup: face, OD, bore and the 6-15/16-12 UN-2A thread. 2nd setup: the other side and 4-7/8-12 UN-2B.',
  '- VMC drilling and tapping in 2 setups (setup 1 and rotary setup 2) at VM Industries.',
  '- Use the holders and inserts from our tool master.',
].join('\n')

export function PlanWithAiButton({ itemId, hasOps }: { itemId: string; hasOps: boolean }) {
  const qc = useQueryClient()
  const { drawing, revId } = usePrimaryRevision(itemId)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [elapsed, setElapsed] = useState(0)
  // The instructions box before planning, and the "tell the AI what to change" box in the review
  const [asking, setAsking] = useState(false)
  const [instructions, setInstructions] = useState('')
  const [followUp, setFollowUp] = useState('')
  // What was asked during this review, oldest first (shown like a chat)
  const [asked, setAsked] = useState<string[]>([])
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
    mutationFn: (req: { instructions?: string; previousPlan?: PreviousPlanStep[] }) => {
      setElapsed(0)
      return runAiJob<Plan>(() => engineeringApi.planProcess(revId!, req), setElapsed)
    },
    onSuccess: (p, req) => {
      setPlan(p)
      setAsking(false)
      setFollowUp('')
      const said = req.instructions?.trim()
      if (said) setAsked(a => [...a, said])
    },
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
      setAsked([])
    },
    onError: (e) => toast({ title: 'Could not update the routing', description: errMsg(e), variant: 'destructive' }),
  })

  const blocked = !(aiStatus as any)?.configured ? 'AI is not configured'
    : !revId ? 'Upload the primary drawing first (Drawings tab)'
      : !dimCount ? 'Add the dimensions first (Dimensions tab)'
        : unverified ? `Verify all dimensions first (${unverified} not verified — Dimensions tab)` : null

  const closeReview = () => { setPlan(null); setAsked([]); setFollowUp('') }

  return (
    <>
      {blocked && !aiStatusLoading && !extLoading && <span className="self-center text-xs text-muted-foreground">{blocked}</span>}
      <Button size="sm" variant="outline" className="border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100"
        disabled={!!blocked || planMutation.isPending} title={blocked ?? `Plan from ${drawing?.drawingNo ?? 'the primary drawing'}`}
        onClick={() => setAsking(true)}>
        <Sparkles className="mr-1 h-3 w-3" />{hasOps ? 'Re-plan with AI' : 'Plan with AI'}
      </Button>

      {/* Step 1: what the AI should know (optional) */}
      <Modal open={asking} onOpenChange={(v) => { if (!v && !planMutation.isPending) setAsking(false) }}
        title={hasOps ? 'Re-plan the routing with AI' : 'Plan the routing with AI'} size="lg"
        footer={(
          <>
            <span className="mr-auto text-xs text-muted-foreground">Nothing is saved until you click &quot;Use these operations&quot; in the review.</span>
            <Button variant="outline" size="sm" disabled={planMutation.isPending} onClick={() => setAsking(false)}>Cancel</Button>
            <Button size="sm" className="bg-purple-600 text-white hover:bg-purple-700" disabled={planMutation.isPending}
              onClick={() => planMutation.mutate({ instructions: instructions.trim() || undefined })}>
              <Sparkles className="mr-1 h-3.5 w-3.5" />{planMutation.isPending ? 'Planning…' : 'Plan'}
            </Button>
          </>
        )}>
        <div className="space-y-2 text-sm">
          <p className="text-muted-foreground">
            {hasOps
              ? 'The AI reads the drawing and your current routing, and improves it the way you tell it here.'
              : 'The AI reads the drawing, its verified dimensions, your machines, tools, inserts and vendors.'}
            {' '}Tell it what it cannot see on the drawing: which machine, how many setups, what goes outside and to which vendor.
          </p>
          <Textarea value={instructions} onChange={e => setInstructions(e.target.value)} rows={7} maxLength={4000} placeholder={EXAMPLE} className="text-sm" />
          {planMutation.isPending && <AiProgress label="Planning the process — operations, machines, cutting data, work instructions…" elapsedSec={elapsed} />}
        </div>
      </Modal>

      {/* Step 2: review; ask the AI to change it as many times as needed */}
      <Modal open={!!plan} onOpenChange={(v) => { if (!v && !planMutation.isPending) closeReview() }} title="AI process plan — review before saving" size="xl"
        footer={plan ? (
          <>
            <span className="mr-auto text-xs text-muted-foreground">{hasOps ? 'Replaces the current steps (the routing goes back to Draft).' : 'Creates the routing steps.'}</span>
            <Button variant="outline" size="sm" disabled={planMutation.isPending} onClick={closeReview}>Cancel</Button>
            <Button size="sm" className="bg-purple-600 text-white hover:bg-purple-700" disabled={confirm.isPending || planMutation.isPending || !plan.operations.length}
              onClick={() => confirm.mutate(plan.operations)}>
              <CheckCircle className="mr-1 h-3.5 w-3.5" />{confirm.isPending ? 'Saving…' : `Use these ${plan.operations.length} operations`}
            </Button>
          </>
        ) : undefined}>
        {plan && (
          <div className="space-y-4">
            <div className="space-y-2 rounded-md border border-purple-200 bg-purple-50/40 p-3">
              <p className="flex items-center gap-1 text-xs font-semibold text-purple-800"><MessageSquare className="h-3.5 w-3.5" />Not right? Tell the AI what to change</p>
              {asked.length > 0 && (
                <ol className="space-y-1">
                  {asked.map((a, i) => (
                    <li key={i} className="whitespace-pre-wrap rounded bg-background px-2 py-1 text-xs"><span className="text-muted-foreground">You asked:</span> {a}</li>
                  ))}
                </ol>
              )}
              <Textarea value={followUp} onChange={e => setFollowUp(e.target.value)} rows={3} maxLength={4000} className="bg-background text-sm"
                placeholder="e.g. Op 1 and 2 on the turning center, not VTL. Add VMC setup 1 and rotary setup 2 at VM Industries. Remove deburring." />
              <div className="flex items-center justify-end gap-2">
                <span className="mr-auto text-2xs text-muted-foreground">The AI gets this plan with your edits and improves it; what you do not mention stays.</span>
                <Button size="sm" variant="outline" className="border-purple-300 text-purple-700" disabled={!followUp.trim() || planMutation.isPending}
                  onClick={() => planMutation.mutate({ instructions: followUp.trim(), previousPlan: asPreviousPlan(plan) })}>
                  <Sparkles className="mr-1 h-3.5 w-3.5" />{planMutation.isPending ? 'Planning again…' : 'Plan again'}
                </Button>
              </div>
              {planMutation.isPending && <AiProgress label="Improving the plan with your instructions…" elapsedSec={elapsed} />}
            </div>
            <PlanReview plan={plan} onChange={ops => setPlan({ ...plan, operations: ops })} />
          </div>
        )}
      </Modal>
    </>
  )
}

/** Which operation makes each dimension of the primary drawing (set by the AI plan; adjust here). */
export function DimensionLinksCard({ itemId, ops }: { itemId: string; ops: any[] }) {
  const qc = useQueryClient()
  const { editing } = useEditMode()
  const { revId } = usePrimaryRevision(itemId)
  const { data: ext } = useQuery({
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
