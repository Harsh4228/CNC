// Step 4/5 (docs/chat-quotes.md): the routing the AI drafted once the drawing was approved — each step on the cheapest
// capable machine with its times, tools and inserts (shop price, or "market price" from the built-in list), material on
// the FULL input weight × ₹/kg — editable until approved. Approve routing writes the quote part and, when nothing is
// missing, sends the quotation to the chat by itself; the card says plainly when it will not, and why.
import { useMemo, useRef, useState, useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Loader2, RotateCcw, Save, Send, Sparkles } from 'lucide-react'
import { SectionCard } from '@/components/shared/SectionCard'
import { StatTile } from '@/components/shared/StatTile'
import { EmptyState } from '@/components/shared/EmptyState'
import { AiProgress } from '@/components/shared/AiProgress'
import { FormField } from '@/components/shared/FormField'
import { Modal } from '@/components/shared/Modal'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Skeleton } from '@/components/ui/skeleton'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import {
  chatQuotesPlanningApi, type ChatQuotePlan, type ChatQuotePlanTool, type ChatQuotePriceSource, type ChatQuoteRouting,
  type ChatQuoteRoutingEdit, type ChatQuoteRoutingMachine,
} from '@/lib/api'
import { errorText } from '@/lib/errors'
import { confirmAction } from '@/lib/confirmAction'
import { useElapsedSec } from '@/lib/serverClock'
import { formatDateTime } from '@/lib/utils'
import type { ChatQuoteCardProps } from './cardProps'

const money = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `₹${Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
/** Tool costs are small: up to 4 decimals (₹1.1875) */
const paise = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `₹${Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`)
const str = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v))
const numOrNull = (s: string) => (s.trim() === '' || !Number.isFinite(Number(s)) ? null : Number(s))
const minutes = (s: string) => Math.max(0, Number(s) || 0)
/** The step's machine "any machine of the type" in the picker (Select needs a non-empty value) */
const ON_TYPE = '__type__'

interface ToolDraft { toolPrice: string; lifePieces: string; insertPrice: string; insertEdges: string; piecesPerEdge: string }
interface StepDraft { machineId: string; setupMin: string; cycleMin: string; loadMin: string; unloadMin: string; otherCost: string; tools: ToolDraft[] }
interface Draft { ratePerKg: string; inputWeightKg: string; steps: StepDraft[] }

const draftOf = (p: ChatQuotePlan): Draft => ({
  ratePerKg: str(p.material.ratePerKg), inputWeightKg: str(p.material.inputWeightKg),
  steps: p.steps.map((s) => ({
    machineId: s.machineId ?? '', setupMin: str(s.setupMin), cycleMin: str(s.cycleMin), loadMin: str(s.loadMin), unloadMin: str(s.unloadMin),
    otherCost: str(s.otherCost),
    tools: s.tools.map((t) => ({ toolPrice: str(t.toolPrice), lifePieces: str(t.lifePieces), insertPrice: str(t.insertPrice), insertEdges: str(t.insertEdges), piecesPerEdge: str(t.piecesPerEdge) })),
  })),
})

/** What is sent: prices only by people who may see them (the server refuses them otherwise) */
const editOf = (d: Draft, seeCosts: boolean): ChatQuoteRoutingEdit => ({
  steps: d.steps.map((s) => ({
    machineId: s.machineId || null, setupMin: minutes(s.setupMin), cycleMin: minutes(s.cycleMin), loadMin: minutes(s.loadMin), unloadMin: minutes(s.unloadMin),
    ...(seeCosts ? { otherCost: minutes(s.otherCost) } : {}),
    tools: s.tools.map((t) => ({
      lifePieces: numOrNull(t.lifePieces), insertEdges: numOrNull(t.insertEdges), piecesPerEdge: numOrNull(t.piecesPerEdge),
      ...(seeCosts ? { toolPrice: numOrNull(t.toolPrice), insertPrice: numOrNull(t.insertPrice) } : {}),
    })),
  })),
  material: { inputWeightKg: numOrNull(d.inputWeightKg), ...(seeCosts ? { ratePerKg: numOrNull(d.ratePerKg) } : {}) },
})

const STATUS: Record<string, { label: string; variant: 'outline' | 'info' | 'warning' | 'error' | 'success' }> = {
  NONE: { label: 'Not drafted', variant: 'outline' },
  RUNNING: { label: 'Drafting…', variant: 'info' },
  DONE: { label: 'Draft — check it', variant: 'warning' },
  FAILED: { label: 'Failed', variant: 'error' },
  APPROVED: { label: 'Approved', variant: 'success' },
}

function SourceBadge({ source }: { source: ChatQuotePriceSource | null }) {
  if (source === 'MARKET') return <Badge variant="warning" title="No price in the shop's masters: typical Indian dealer price">Market price</Badge>
  if (source === 'TYPED') return <Badge variant="info">Typed</Badge>
  if (source === 'MASTER') return <Badge variant="outline">Shop price</Badge>
  return null
}

/** One number field with its label and unit (inputs read big enough for the shop) */
function NumField({ label, value, onChange, disabled, step = 'any' }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean; step?: string }) {
  return (
    <FormField label={label}>
      <Input type="number" inputMode="decimal" min={0} step={step} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className="tabular-nums" />
    </FormField>
  )
}

function ToolLine({ tool, draft, editing, seeCosts, onChange }: {
  tool: ChatQuotePlanTool; draft: ToolDraft; editing: boolean; seeCosts: boolean; onChange: (k: keyof ToolDraft, v: string) => void
}) {
  const isInsert = tool.insertEdges !== null || tool.insertPrice !== null
  const isSolid = !isInsert && (tool.toolPrice !== null || tool.lifePieces !== null)
  return (
    <div className="min-w-0 space-y-2 border-t border-border pt-2 first:border-t-0 first:pt-0">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium" title={tool.name}>{tool.name}{tool.quantity > 1 ? <span className="ml-1 text-muted-foreground">× {tool.quantity}{isInsert ? ' inserts' : ''}</span> : null}</p>
          {(tool.specification || tool.toolCode || tool.insertCode) && (
            <p className="truncate text-xs text-muted-foreground" title={tool.specification ?? undefined}>
              {[tool.specification, tool.toolCode && `tool ${tool.toolCode}`, tool.insertCode && `insert ${tool.insertCode}`].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {seeCosts && <SourceBadge source={tool.priceSource} />}
          {seeCosts && <span className="text-sm font-semibold tabular-nums">{paise(tool.costPerPiece)} / pc</span>}
        </div>
      </div>
      {!isInsert && !isSolid && <p className="text-xs text-muted-foreground">Holder — not charged per piece.</p>}
      {editing && isInsert && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {seeCosts && <NumField label="Insert price (₹)" value={draft.insertPrice} onChange={(v) => onChange('insertPrice', v)} />}
          <NumField label="Cutting edges" value={draft.insertEdges} onChange={(v) => onChange('insertEdges', v)} step="1" />
          <NumField label="Pieces per edge" value={draft.piecesPerEdge} onChange={(v) => onChange('piecesPerEdge', v)} step="1" />
        </div>
      )}
      {editing && isSolid && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {seeCosts && <NumField label="Tool price (₹)" value={draft.toolPrice} onChange={(v) => onChange('toolPrice', v)} />}
          <NumField label="Life (pieces)" value={draft.lifePieces} onChange={(v) => onChange('lifePieces', v)} step="1" />
        </div>
      )}
      {!editing && (isInsert || isSolid) && (
        <p className="text-xs text-muted-foreground tabular-nums">
          {isInsert
            ? `${seeCosts ? `${money(tool.insertPrice)} per insert · ` : ''}${tool.insertEdges ?? '?'} edges · ${tool.piecesPerEdge ?? '?'} pcs per edge`
            : `${seeCosts ? `${money(tool.toolPrice)} per tool · ` : ''}${tool.lifePieces ?? '?'} pcs life`}
        </p>
      )}
    </div>
  )
}

export function RoutingCard({ request, canEdit, onChanged }: ChatQuoteCardProps) {
  const qc = useQueryClient()
  const key = ['chat-quote-routing', request.id, request.planStatus, request.readingStatus, request.quoteRevision, request.status]
  const { data, isLoading, error, refetch } = useQuery<ChatQuoteRouting>({
    queryKey: key,
    queryFn: () => chatQuotesPlanningApi.getRouting(request.id),
    placeholderData: (prev) => prev,
    // The AI drafts in the background: follow it while it runs
    refetchInterval: (q) => (q.state.data?.status === 'RUNNING' ? 4000 : false),
  })
  const [draft, setDraft] = useState<Draft | null>(null)
  const [replanOpen, setReplanOpen] = useState(false)
  const [instructions, setInstructions] = useState('')
  const elapsed = Math.floor(useElapsedSec(data?.status === 'RUNNING' ? data.startedAt : null))

  // When a draft finishes, the rest of the page (quote part, costs) reloads too
  const lastStatus = useRef(data?.status)
  useEffect(() => {
    if (lastStatus.current === 'RUNNING' && data?.status && data.status !== 'RUNNING') {
      onChanged()
      if (data.status === 'DONE') toast({ title: 'Routing drafted', description: 'Check the machines, times and prices, then approve it.' })
    }
    lastStatus.current = data?.status
  }, [data?.status, onChanged])

  const plan = data?.plan ?? null
  const serverDraft = useMemo(() => (plan ? draftOf(plan) : null), [plan])
  const shown = draft ?? serverDraft
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(serverDraft)
  const after = (d?: ChatQuoteRouting) => {
    setDraft(null)
    if (d) qc.setQueryData(key, d)
    onChanged()
  }

  const save = useMutation({
    mutationFn: (d: Draft) => chatQuotesPlanningApi.saveRouting(request.id, editOf(d, !!data?.seeCosts)),
    onSuccess: (d) => { after(d); toast({ title: 'Routing saved', description: 'The price below is worked out again.' }) },
    onError: (e) => toast({ title: 'Not saved', description: errorText(e), variant: 'destructive' }),
  })
  const replan = useMutation({
    mutationFn: () => chatQuotesPlanningApi.replan(request.id, instructions),
    onSuccess: () => { setReplanOpen(false); setInstructions(''); after(); void refetch() },
    onError: (e) => toast({ title: 'The routing is not being drafted', description: errorText(e), variant: 'destructive' }),
  })
  const approve = useMutation({
    mutationFn: () => chatQuotesPlanningApi.approve(request.id),
    onSuccess: (res) => {
      after()
      if (res.sentRevision !== null) toast({ title: `Routing approved — quotation Rev ${res.sentRevision} sent`, description: `It is on its way to ${res.request.requestedByName ?? res.request.requestedBy}'s chat.` })
      else toast({ title: 'Routing approved — not sent', description: res.notSendingBecause.join(' · ') })
    },
    onError: (e) => toast({ title: 'Not approved', description: errorText(e), variant: 'destructive' }),
  })
  const reopen = useMutation({
    mutationFn: () => chatQuotesPlanningApi.reopen(request.id),
    onSuccess: (d) => { after(d); toast({ title: 'Routing re-opened', description: 'Change it, then approve it again.' }) },
    onError: (e) => toast({ title: 'Not re-opened', description: errorText(e), variant: 'destructive' }),
  })

  const status = data?.status ?? request.planStatus
  const badge = STATUS[status] ?? STATUS.NONE
  const open = data?.requestOpen ?? false
  const editing = canEdit && open && status === 'DONE'
  const busy = save.isPending || replan.isPending || approve.isPending || reopen.isPending
  const who = request.requestedByName ?? request.requestedBy
  const nextRev = request.quoteRevision + 1
  const canReplan = canEdit && open && !!data?.aiAvailable && !!data?.drawingApproved && (status === 'DONE' || status === 'FAILED' || status === 'NONE')

  const setStep = (i: number, k: keyof Omit<StepDraft, 'tools'>, v: string) => {
    const base = shown
    if (base) setDraft({ ...base, steps: base.steps.map((s, j) => (j === i ? { ...s, [k]: v } : s)) })
  }
  const setTool = (i: number, t: number, k: keyof ToolDraft, v: string) => {
    const base = shown
    if (base) setDraft({ ...base, steps: base.steps.map((s, j) => (j === i ? { ...s, tools: s.tools.map((x, n) => (n === t ? { ...x, [k]: v } : x)) } : s)) })
  }
  const setMaterial = (k: 'ratePerKg' | 'inputWeightKg', v: string) => { if (shown) setDraft({ ...shown, [k]: v }) }

  const askApprove = async () => {
    const text = data?.willSend
      ? `Approve the routing? The quote part gets these steps and this material, and quotation Rev ${nextRev} goes to ${who}'s chat in CellMate.`
      : `Approve the routing? The quote part gets these steps and this material. It will NOT be sent by itself: ${data?.notSendingBecause.join('; ')}.`
    if (await confirmAction(text)) approve.mutate()
  }
  const askReopen = async () => {
    const text = request.quoteRevision >= 0
      ? `Re-open the routing? Rev ${request.quoteRevision} stays with the requester; approving again sends Rev ${nextRev}.`
      : 'Re-open the routing to change it?'
    if (await confirmAction(text)) reopen.mutate()
  }

  const machineOptions = (machineType: string): ChatQuoteRoutingMachine[] => {
    const all = data?.machines ?? []
    return [...all.filter((m) => m.machineType === machineType), ...all.filter((m) => m.machineType !== machineType)]
  }

  const body = () => {
    if (isLoading && !data) return <div className="space-y-3"><Skeleton className="h-16 w-full" /><Skeleton className="h-28 w-full" /><Skeleton className="h-28 w-full" /></div>
    if (error && !data) {
      return <p className="text-sm text-destructive">{errorText(error) ?? 'The routing could not be loaded.'} <Button variant="outline" size="sm" onClick={() => void refetch()}>Try again</Button></p>
    }
    if (!data) return null
    if (status === 'RUNNING') return <AiProgress label="Drafting the routing from the approved drawing…" elapsedSec={elapsed} hint="Machines, times, tools and prices. This usually takes 1–3 minutes; you can keep working." />
    if (status === 'NONE') {
      return (
        <EmptyState
          icon={Sparkles}
          title="No routing yet"
          description={!data.aiAvailable
            ? 'AI is not available for your company — price the quote part by hand (Make quote at the top).'
            : data.drawingApproved ? 'The drawing is approved: draft the routing.' : 'It is drafted by itself once the drawing above is approved.'}
          action={canReplan ? <Button onClick={() => replan.mutate()} disabled={busy}>{replan.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}Draft routing</Button> : undefined}
        />
      )
    }
    if (status === 'FAILED') {
      return (
        <div className="space-y-3">
          <p className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{data.error ?? 'The routing could not be drafted.'}
          </p>
          {canReplan && <Button onClick={() => setReplanOpen(true)} disabled={busy}><RotateCcw className="mr-2 h-4 w-4" />Re-plan</Button>}
        </div>
      )
    }
    if (!plan || !shown) return null
    const t = data.totals
    const lineOf = (seq: number) => t?.lines?.find((l) => l.sequence === seq)
    return (
      <div className="space-y-5">
        {plan.summary && <p className="text-sm">{plan.summary}</p>}

        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold">Material{plan.material.name ? ` — ${plan.material.name}` : ''}</h3>
            {data.seeCosts && !plan.material.suppliedByCustomer && <SourceBadge source={plan.material.rateSource} />}
          </div>
          {plan.material.suppliedByCustomer && (
            <p className="text-sm text-muted-foreground">
              Job work: the customer sends the material{plan.material.stock ? ` (${plan.material.stock} per piece)` : ''} — it is not charged.
            </p>
          )}
          {editing ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <NumField label="Input weight of one piece (kg)" value={shown.inputWeightKg} onChange={(v) => setMaterial('inputWeightKg', v)} />
              {data.seeCosts && <NumField label="Material price (₹/kg)" value={shown.ratePerKg} onChange={(v) => setMaterial('ratePerKg', v)} />}
              {data.seeCosts && <StatTile label="Material per piece" value={money(plan.material.costPerPiece)} hint="Full input weight × ₹/kg — scrap is not taken off" />}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <StatTile label="Input weight" value={plan.material.inputWeightKg ?? '—'} unit="kg / pc" />
              {data.seeCosts && <StatTile label="Material price" value={plan.material.ratePerKg ?? '—'} unit="₹/kg" />}
              {data.seeCosts && <StatTile label="Material per piece" value={money(plan.material.costPerPiece)} hint="Full input weight — scrap is not taken off" />}
            </div>
          )}
        </div>

        <div className="space-y-3">
          <h3 className="text-sm font-semibold">Steps</h3>
          {plan.steps.map((s, i) => {
            const d = shown.steps[i]
            const line = lineOf(s.sequence)
            const typeName = data.typeRates.find((x) => x.machineType === s.machineType)?.name ?? s.machineType
            return (
              <div key={s.sequence} className="min-w-0 space-y-3 rounded-md border border-border p-3">
                <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold"><span className="mr-2 tabular-nums text-muted-foreground">{s.sequence}</span>{s.name}</p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <Badge variant="outline">{s.isExternal ? 'Outside work' : typeName}</Badge>
                      {!s.isExternal && !editing && <Badge variant="outline">{s.machineCode ?? `Any ${typeName} machine`}</Badge>}
                    </div>
                  </div>
                  {data.seeCosts && line && (
                    <div className="text-right">
                      <p className="text-lg font-semibold tabular-nums">{money(line.costPerPiece)} <span className="text-sm font-normal text-muted-foreground">/ pc</span></p>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {s.isExternal ? 'vendor price' : `time ${money(line.timeCost)}${line.rate ? ` at ₹${line.rate}/h` : ''} · tools ${paise(s.toolCostPerPiece)}`}
                      </p>
                    </div>
                  )}
                </div>

                {editing && !s.isExternal && (
                  <FormField label="Machine">
                    <Select value={d.machineId || ON_TYPE} onValueChange={(v) => setStep(i, 'machineId', v === ON_TYPE ? '' : v)}>
                      <SelectTrigger aria-label={`Machine for step ${s.sequence}`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ON_TYPE}>Any {typeName} machine (type rate)</SelectItem>
                        {machineOptions(s.machineType).map((m) => (
                          <SelectItem key={m.id} value={m.id}>{m.code} · {m.typeName}{m.rate ? ` — ₹${m.rate}/h` : ''}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FormField>
                )}

                {s.isExternal ? (
                  editing && data.seeCosts
                    ? <div className="max-w-xs"><NumField label="Vendor price (₹ per piece)" value={d.otherCost} onChange={(v) => setStep(i, 'otherCost', v)} /></div>
                    : null
                ) : editing ? (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <NumField label="Setup (min, once)" value={d.setupMin} onChange={(v) => setStep(i, 'setupMin', v)} />
                    <NumField label="Cycle (min / pc)" value={d.cycleMin} onChange={(v) => setStep(i, 'cycleMin', v)} />
                    <NumField label="Load (min / pc)" value={d.loadMin} onChange={(v) => setStep(i, 'loadMin', v)} />
                    <NumField label="Unload (min / pc)" value={d.unloadMin} onChange={(v) => setStep(i, 'unloadMin', v)} />
                  </div>
                ) : (
                  <p className="text-sm tabular-nums text-muted-foreground">
                    Setup {s.setupMin} min · cycle {s.cycleMin} min{s.loadMin || s.unloadMin ? ` · load ${s.loadMin} + unload ${s.unloadMin} min` : ''} per piece
                  </p>
                )}

                {s.tools.length > 0 && (
                  <div className="space-y-2 rounded-md bg-muted/50 p-3">
                    {s.tools.map((tool, n) => (
                      <ToolLine key={n} tool={tool} draft={d.tools[n]} editing={editing} seeCosts={data.seeCosts} onChange={(k, v) => setTool(i, n, k, v)} />
                    ))}
                  </div>
                )}
                {s.note && <p className="text-xs text-muted-foreground">{s.note}</p>}
              </div>
            )
          })}
        </div>

        {t && (
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Price{dirty ? <span className="ml-2 font-normal text-muted-foreground">(save to work out your changes)</span> : null}</h3>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
              {data.seeCosts && t.cost !== undefined && (
                <>
                  <StatTile label="Material / pc" value={money(t.material)} />
                  <StatTile label="Machine time / pc" value={money(t.machineTime)} hint={t.setupInfo ? `Setup ${money(t.setupInfo)} once — not in the piece price` : undefined} />
                  <StatTile label="Tools / pc" value={money(t.tools)} />
                  <StatTile label="Outside work and charges / pc" value={money((t.stepOther ?? 0) + (t.other ?? 0))} />
                  <StatTile label="Cost / pc" value={money(t.cost)} />
                </>
              )}
              <StatTile label="Price / pc" value={money(t.price)} tone="success" hint={t.marginPct !== undefined ? `Margin ${t.marginPct}% · ${t.qty} pcs` : `${t.qty} pcs`} />
            </div>
          </div>
        )}

        {plan.assumptions.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">What the AI assumed ({plan.assumptions.length})</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">{plan.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
          </details>
        )}

        {status === 'APPROVED' ? (
          <div className="space-y-3">
            <p className="flex items-start gap-2 text-sm">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <span>
                Approved{data.approvedAt ? ` on ${formatDateTime(data.approvedAt)}` : ''}: the quote part has these steps and this material.{' '}
                {request.quoteRevision >= 0 ? `Rev ${request.quoteRevision} is the current quotation in the chat.` : 'Not sent yet.'}
                {request.quoteRevision < 0 && data.notSendingBecause.length > 0 && ` Missing: ${data.notSendingBecause.join('; ')}.`}
                {request.quoteRevision < 0 && ' Send it with Send to chat at the top once it is right.'}
              </span>
            </p>
            {canEdit && open && <Button variant="outline" onClick={() => void askReopen()} disabled={busy}>{reopen.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-2 h-4 w-4" />}Re-open routing</Button>}
          </div>
        ) : editing ? (
          <div className="space-y-3">
            {dirty ? (
              <p className="text-sm text-muted-foreground">Save your changes to see the new price, then approve.</p>
            ) : data.willSend ? (
              <p className="flex items-start gap-2 text-sm"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />Nothing is missing: approving writes the quote part and sends quotation Rev {nextRev} to {who}'s chat by itself.</p>
            ) : (
              <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="min-w-0">
                  <p className="font-medium">Approving will NOT send the quotation by itself:</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5">{data.notSendingBecause.map((x) => <li key={x}>{x}</li>)}</ul>
                </div>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {dirty ? (
                <>
                  <Button onClick={() => { if (draft) save.mutate(draft) }} disabled={busy}>{save.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}Save changes</Button>
                  <Button variant="outline" onClick={() => setDraft(null)} disabled={busy}>Undo changes</Button>
                </>
              ) : (
                <Button onClick={() => void askApprove()} disabled={busy || !data.drawingApproved}>
                  {approve.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : data.willSend ? <Send className="mr-2 h-4 w-4" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}
                  {data.willSend ? `Approve routing and send Rev ${nextRev}` : 'Approve routing'}
                </Button>
              )}
              {canReplan && !dirty && <Button variant="outline" onClick={() => setReplanOpen(true)} disabled={busy}><RotateCcw className="mr-2 h-4 w-4" />Re-plan</Button>}
            </div>
          </div>
        ) : !open ? (
          <p className="text-sm text-muted-foreground">The request is closed — the routing can no longer be changed.</p>
        ) : null}
      </div>
    )
  }

  return (
    <SectionCard
      title="Routing and price"
      description="Machines, times, tools and inserts drafted by the AI from the approved drawing; material on the full input weight."
      actions={<Badge variant={badge.variant}>{badge.label}</Badge>}
    >
      {body()}
      <Modal
        open={replanOpen}
        onOpenChange={setReplanOpen}
        title="Re-plan the routing"
        description="The AI drafts the routing again from the approved drawing. Each run is billed to this quote."
        size="md"
        footer={
          <>
            <Button variant="outline" onClick={() => setReplanOpen(false)} disabled={replan.isPending}>Cancel</Button>
            <Button onClick={() => replan.mutate()} disabled={replan.isPending}>{replan.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}Re-plan</Button>
          </>
        }
      >
        <FormField label="What should change? (optional)" hint="For example: do all milling on the VMC in one setup; use Ø55 bar; add a washing step.">
          <Textarea rows={4} maxLength={2000} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
        </FormField>
      </Modal>
    </SectionCard>
  )
}
