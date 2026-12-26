/**
 * Routing tab helpers:
 *   PlanWithAiButton   — AI plans the operations from the item's PRIMARY drawing (current revision, all
 *                        dimensions verified) → review → confirm replaces the routing steps
 *   DimensionLinksCard — which operation makes / checks each dimension (feeds inspection plans and NC programs)
 */
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle, ChevronDown, ChevronUp, Link2, MessageSquare, PanelRightOpen, Sparkles } from 'lucide-react'
import { FloatingWindow } from '@/components/shared/FloatingWindow'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Modal } from '@/components/shared/Modal'
import { AiProgress } from '@/components/shared/AiProgress'
import { EDITABLE, useEditMode } from '@/components/shared/EditMode'
import { useEditAction } from '@/components/shared/editModeContext'
import { toast } from '@/components/ui/use-toast'
import { byNumber } from '@/lib/ballooning'
import { engineeringApi, runAiJob } from '@/lib/api'
import type { PreviousPlanStep } from '@/lib/api/engineering'
import { Textarea } from '@/components/ui/textarea'
import { PlanReview, type Plan, type PlanOp, type DrawingRow } from './DrawingExtractionPanel'
import { errorText } from '@/lib/errors'
import { NeedsModelBox, isNoModel, useMissingModel } from '@/components/engineering/NeedsModelBox'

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
    // Which CAM setup the step runs and what the engineer set: changed times are found by the server, against the program
    camProgramRef: op.camProgram?.ref ?? null, fromInstructions: op.fromInstructions ?? [],
    cuttingSpeedMmin: op.cuttingSpeedMmin, feedMmRev: op.feedMmRev,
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
  '- Radial holes on the 4th axis. Turning setup time 45 min; turn at Vc 150 m/min, feed 0.25.',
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
  // The setups and code are made from the 3D model: asked for here when the item has none
  const [needsModel, setNeedsModel] = useState(false)
  const [withoutModel, setWithoutModel] = useState(false)
  const missingModel = useMissingModel(itemId)
  // Why the last try failed, shown in the dialog with what to do next
  const [failed, setFailed] = useState<string | null>(null)
  const withEdit = useEditAction()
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
    mutationFn: (req: { instructions?: string; previousPlan?: PreviousPlanStep[]; withoutModel?: boolean }) => {
      setElapsed(0)
      setNeedsModel(false)
      setFailed(null)
      return runAiJob<Plan>(() => engineeringApi.planProcess(revId!, req), setElapsed)
    },
    onSuccess: (p, req) => {
      setPlan(p)
      setAsking(false)
      setFollowUp('')
      const said = req.instructions?.trim()
      if (said) setAsked(a => [...a, said])
    },
    onError: (e) => {
      if (isNoModel(errMsg(e))) setNeedsModel(true)
      else if (plan) toast({ title: 'The plan was not changed', description: errMsg(e), variant: 'destructive' })
      else setFailed(errMsg(e) ?? 'No answer came from the server.')
    },
  })
  const ask = () => ({ instructions: instructions.trim() || undefined, ...(withoutModel ? { withoutModel: true } : {}) })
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

  const waitingForModel = (missingModel || needsModel) && !withoutModel

  const closeReview = () => { setPlan(null); setAsked([]); setFollowUp('') }

  return (
    <>
      {blocked && !aiStatusLoading && !extLoading && <span className="self-center text-xs text-muted-foreground">{blocked}</span>}
      <Button size="sm" variant="outline" className="border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100"
        disabled={!!blocked || planMutation.isPending} title={blocked ?? `Plan from ${drawing?.drawingNo ?? 'the primary drawing'}`}
        onClick={withEdit(() => { setFailed(null); setAsking(true) })}>
        <Sparkles className="mr-1 h-3 w-3" />{hasOps ? 'Re-plan with AI' : 'Plan with AI'}
      </Button>

      {/* Step 1: what the AI should know (optional) */}
      <Modal open={asking} onOpenChange={(v) => { if (!v && !planMutation.isPending) setAsking(false) }}
        title={hasOps ? 'Re-plan the routing with AI' : 'Plan the routing with AI'} size="lg"
        footer={(
          <>
            <span className="mr-auto text-xs text-muted-foreground">Nothing is saved until you click &quot;Use these operations&quot; in the review.</span>
            <Button variant="outline" size="sm" disabled={planMutation.isPending} onClick={() => setAsking(false)}>Cancel</Button>
            <Button size="sm" className="bg-purple-600 text-white hover:bg-purple-700" disabled={planMutation.isPending || waitingForModel}
              title={waitingForModel ? 'Upload the 3D model first (above)' : undefined}
              onClick={() => planMutation.mutate(ask())}>
              <Sparkles className="mr-1 h-3.5 w-3.5" />{planMutation.isPending ? 'Planning…' : 'Plan'}
            </Button>
          </>
        )}>
        <div className="space-y-2 text-sm">
          {waitingForModel && !planMutation.isPending && (
            <NeedsModelBox itemId={itemId} revId={revId}
              onUploaded={() => { if (needsModel) planMutation.mutate(ask()) }}
              onWithout={() => { setWithoutModel(true); setNeedsModel(false) }} />
          )}
          <p className="text-muted-foreground">
            {hasOps
              ? 'The AI reads the drawing and your current routing, and improves it the way you tell it here.'
              : 'The AI reads the drawing, its verified dimensions, your machines, tools, inserts and vendors.'}
            {' '}Tell it what it cannot see on the drawing: which machine, how many setups, what goes outside and to which vendor.
          </p>
          <Textarea value={instructions} onChange={e => setInstructions(e.target.value)} rows={7} maxLength={4000} placeholder={EXAMPLE} className="text-sm" />
          {failed && !planMutation.isPending && (
            <div role="alert" className="space-y-1 rounded-md border border-red-300 bg-red-50 p-3 text-red-900">
              <p className="font-semibold">The plan was not made. Nothing was changed.</p>
              <p>{failed}</p>
              <p><b>What to do:</b> press <b>Plan</b> to try again. If it fails again, send this message to SpindleIQ support.</p>
            </div>
          )}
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
                  onClick={() => planMutation.mutate({ instructions: followUp.trim(), previousPlan: asPreviousPlan(plan), ...(withoutModel ? { withoutModel: true } : {}) })}>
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
/** Where the "Dimensions → operations" list sits on the Routing tab. Show / Hide is remembered on this device; the
 *  window beside the setups is not — it opens when asked and closes by itself when editing ends. */
export type LinksPlace = 'closed' | 'open' | 'window'
export function useLinksPlace() {
  const [place, setPlace] = useState<LinksPlace>(() => {
    try { return localStorage.getItem('routing-dimension-links-place') === 'open' ? 'open' : 'closed' } catch { return 'closed' }
  })
  const choose = (p: LinksPlace) => {
    setPlace(p)
    if (p !== 'window') { try { localStorage.setItem('routing-dimension-links-place', p) } catch { /* not kept */ } }
  }
  return [place, choose] as const
}

export function DimensionLinksCard({ itemId, ops, place = 'open', onPlace, focusStep }: { itemId: string; ops: any[]; place?: LinksPlace; onPlace?: (p: LinksPlace) => void; focusStep?: { id: string; at: number } | null }) {
  const qc = useQueryClient()
  const { editing } = useEditMode()
  const { revId } = usePrimaryRevision(itemId)
  const { data: ext } = useQuery({
    queryKey: ['item-dimensions', revId],
    queryFn: () => engineeringApi.getDrawingExtraction(revId!),
    enabled: !!revId,
    retry: false,
  })
  // Every setup each dimension is on — asked again whenever the setups change (one deleted takes its links along)
  const opKey = ops.map(o => o.id).join(',')
  const { data: stepsOf = {} } = useQuery({
    queryKey: ['dimension-steps', revId, opKey],
    queryFn: () => engineeringApi.dimensionSteps(revId!),
    enabled: !!revId,
  })
  const dims: any[] = [...(ext?.dimensions ?? [])].sort(byNumber)

  // Edit: tick dimensions, pick the setup, "Add" — they become that setup's checks (also when on another setup)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [target, setTarget] = useState('')
  const [show, setShow] = useState<string>('ALL') // ALL | NONE (not linked) | a step id
  const [tall, setTall] = useState(false)

  // The window beside the setups belongs to editing: it closes by itself when editing ends (saved or cancelled)
  useEffect(() => {
    if (!editing && place === 'window') onPlace?.('closed')
  }, [editing]) // eslint-disable-line react-hooks/exhaustive-deps

  const assign = useMutation({
    mutationFn: ({ ids, opId, mode }: { ids: string[]; opId: string | null; mode: 'add' | 'remove' }) => engineeringApi.assignDimensions(revId!, ids, opId, mode),
    onSuccess: (r, v) => {
      qc.invalidateQueries({ queryKey: ['item-dimensions', revId] })
      qc.invalidateQueries({ queryKey: ['dimension-steps', revId] })
      qc.invalidateQueries({ queryKey: ['routing-full-bulk'] })
      setPicked(new Set())
      const op = ops.find(o => o.id === v.opId)
      const n = `${r.linked} dimension${r.linked === 1 ? '' : 's'}`
      toast({
        title: v.mode === 'add' ? `${n} added to Op ${op?.sequence}` : op ? `${n} taken off Op ${op.sequence}` : `${n} taken off every setup`,
        description: v.mode === 'add' ? `${r.checksAdded} check${r.checksAdded === 1 ? '' : 's'} added to its Quality tab.` : undefined,
      })
    },
    onError: (e) => toast({ title: 'Could not link', description: errMsg(e), variant: 'destructive' }),
  })

  const on = (d: any): string[] => (stepsOf[d.id] ?? (d.routingOperationId ? [d.routingOperationId] : [])).filter((id: string) => ops.some(o => o.id === id))
  const linked = dims.filter(d => on(d).length).length
  const opLabel = (o: any) => `Op ${o.sequence} — ${o.operation?.name ?? '?'}${o.machineType ? ` (${o.machineType})` : ''}`
  const shown = dims.filter(d => show === 'ALL' || (show === 'NONE' ? !on(d).length : on(d).includes(show)))
  // Opened from a setup: that setup is picked, all dimensions shown, the ones already on it ticked
  useEffect(() => {
    if (!focusStep || !ops.some(o => o.id === focusStep.id)) return
    setTarget(focusStep.id)
    // Every dimension listed; the ones already on this setup come ticked
    setShow('ALL')
    setPicked(new Set(dims.filter(d => on(d).includes(focusStep.id)).map(d => d.id)))
  }, [focusStep]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!revId || !dims.length || !ops.length) return null
  const allShownPicked = shown.length > 0 && shown.every(d => picked.has(d.id))
  const toggle = (id: string) => setPicked(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const toggleAll = () => setPicked(prev => {
    const n = new Set(prev)
    for (const d of shown) { if (allShownPicked) n.delete(d.id); else n.add(d.id) }
    return n
  })
  const countOn = (id: string) => dims.filter(d => on(d).includes(id)).length
  const opsByStep = [...ops].sort((a, b) => a.sequence - b.sequence)

  // Like the drawing on the Dimensions tab: a small bar on top of the routing — "Open beside" (a window you move
  // and size next to the setups, while editing) or "Show" (the list right here)
  const placeButtons = onPlace && (
    <span className="flex items-center gap-1">
      {editing && place === 'window' && (
        <Button size="sm" variant="default" className="h-7 text-xs" onClick={() => onPlace('closed')}>
          <PanelRightOpen className="mr-1 h-3.5 w-3.5" />Close window
        </Button>
      )}
      {place !== 'window' && (
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onPlace(place === 'open' ? 'closed' : 'open')}>
          {place === 'open' ? <><ChevronUp className="mr-1 h-3.5 w-3.5" />Hide</> : <><ChevronDown className="mr-1 h-3.5 w-3.5" />Show</>}
        </Button>
      )}
    </span>
  )
  const titleRow = (
    <CardTitle className="flex flex-wrap items-center gap-2 text-base">
      <Link2 className="h-4 w-4" />Dimensions → operations
      <Badge variant={linked === dims.length ? 'success' : 'warning'} className="text-xs">{linked}/{dims.length} linked</Badge>
      <div className="ml-auto flex items-center gap-2 text-xs font-normal">
        {place !== 'closed' && (
          <select value={show} onChange={e => setShow(e.target.value)} className="h-7 rounded-md border bg-background px-1 text-xs" title="Which dimensions to show">
            <option value="ALL">All dimensions ({dims.length})</option>
            <option value="NONE">Not linked ({dims.length - linked})</option>
            {opsByStep.map(o => <option key={o.id} value={o.id}>{opLabel(o)} ({countOn(o.id)})</option>)}
          </select>
        )}
        {place === 'open' && <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setTall(v => !v)}>{tall ? 'Shorter list' : 'Show all rows'}</Button>}
        {placeButtons}
      </div>
    </CardTitle>
  )
  // Closed, or open in the window: only the bar stays on the page
  const bar = <Card><CardHeader className="py-2.5">{titleRow}</CardHeader></Card>

  const body = (
    <>
      <CardHeader className="space-y-2 pb-2">
        {titleRow}
        {editing && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs">
            <span className="font-medium">{picked.size ? `${picked.size} ticked —` : 'Tick dimensions below, then'}</span>
            <select value={target} onChange={e => setTarget(e.target.value)} className={`h-7 max-w-[260px] rounded-md border px-1 text-xs ${EDITABLE}`}>
              <option value="">— choose the setup —</option>
              {opsByStep.map(o => <option key={o.id} value={o.id}>{opLabel(o)}</option>)}
            </select>
            <Button size="sm" className="h-7 text-xs" disabled={!picked.size || !target || assign.isPending}
              onClick={() => assign.mutate({ ids: [...picked], opId: target, mode: 'add' })}>
              Add {picked.size || ''} to setup
            </Button>
            <Button size="sm" variant="outline" className="h-7 text-xs" disabled={!picked.size || assign.isPending}
              onClick={() => assign.mutate({ ids: [...picked], opId: target || null, mode: 'remove' })}>
              {target ? 'Take off this setup' : 'Take off every setup'}
            </Button>
            <span className="text-muted-foreground">A dimension can be on several setups; each one gets the check on its Quality tab.</span>
          </div>
        )}
      </CardHeader>
      <CardContent className="p-0">
        <div className={place === 'window' ? '' : tall ? '' : 'max-h-96 overflow-auto'}>
          <table className="w-full text-xs">
            <thead className="sticky top-0 z-10 bg-muted"><tr className="text-left text-muted-foreground">
              {editing && (
                <th className="w-8 px-3 py-1.5">
                  <input type="checkbox" checked={allShownPicked} onChange={toggleAll} title="Tick every dimension shown" />
                </th>
              )}
              <th className="px-3 py-1.5 font-medium">Bal</th>
              <th className="px-3 py-1.5 font-medium">Dimension</th>
              <th className="px-3 py-1.5 font-medium">Nominal / tolerance</th>
              <th className="px-3 py-1.5 font-medium">Made / checked in</th>
            </tr></thead>
            <tbody className="divide-y">
              {shown.map(d => {
                const steps = opsByStep.filter(o => on(d).includes(o.id))
                const free = opsByStep.filter(o => !on(d).includes(o.id))
                return (
                  <tr key={d.id} className={`${picked.has(d.id) ? 'bg-primary/5' : d.isCritical ? 'bg-amber-50/40' : ''} ${editing ? 'cursor-pointer' : ''}`}
                    onClick={editing ? (e) => { if (!(e.target as HTMLElement).closest('select,input,button')) toggle(d.id) } : undefined}>
                    {editing && <td className="px-3 py-1.5"><input type="checkbox" checked={picked.has(d.id)} onChange={() => toggle(d.id)} /></td>}
                    <td className="whitespace-nowrap px-3 py-1.5 font-mono font-semibold">{d.balloonNo ?? '—'}{d.isCritical && <span className="ml-1 text-amber-500">★</span>}</td>
                    <td className="px-3 py-1.5">{d.dimensionName}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 font-mono">{d.nominalValue ?? ''} {d.toleranceText ?? ''}{d.unit && d.unit !== 'mm' ? <span className="ml-1 text-muted-foreground">{d.unit}</span> : null}</td>
                    <td className="px-3 py-1.5">
                      <div className="flex flex-wrap items-center gap-1">
                        {steps.map(o => (
                          <span key={o.id} className="inline-flex items-center gap-1 rounded border bg-background px-1.5 py-0.5 whitespace-nowrap" title={opLabel(o)}>
                            Op {o.sequence}<span className="max-w-[9rem] truncate text-muted-foreground">{o.operation?.name ?? ''}</span>
                            {editing && (
                              <button type="button" disabled={assign.isPending} aria-label={`Take off Op ${o.sequence}`}
                                onClick={() => assign.mutate({ ids: [d.id], opId: o.id, mode: 'remove' })}
                                className="ml-0.5 rounded px-0.5 text-muted-foreground hover:bg-red-50 hover:text-red-600">×</button>
                            )}
                          </span>
                        ))}
                        {!steps.length && !editing && <span className="text-amber-700">not linked</span>}
                        {editing && free.length > 0 && (
                          <select value="" disabled={assign.isPending}
                            onChange={e => { if (e.target.value) assign.mutate({ ids: [d.id], opId: e.target.value, mode: 'add' }) }}
                            className={`h-6 max-w-[9rem] rounded-md border px-1 text-xs ${EDITABLE}`}>
                            <option value="">{steps.length ? '+ setup' : '— not linked — add'}</option>
                            {free.map(o => <option key={o.id} value={o.id}>{opLabel(o)}</option>)}
                          </select>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
              {!shown.length && <tr><td colSpan={editing ? 5 : 4} className="px-3 py-4 text-center text-muted-foreground">No dimension here.</td></tr>}
            </tbody>
          </table>
        </div>
      </CardContent>
    </>
  )
  if (place === 'window' && editing) {
    return (
      <>
        {bar}
        <FloatingWindow id="routing-dimension-links" title={`Dimensions → operations (${linked}/${dims.length} linked)`} onClose={() => onPlace?.('closed')}>
          <div className="h-full overflow-auto">{body}</div>
        </FloatingWindow>
      </>
    )
  }
  if (place !== 'open') return bar
  return <Card>{body}</Card>
}
