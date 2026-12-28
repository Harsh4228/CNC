// New batch — select item, edit operations (pre-loaded from routing), then create.
// Manager can remove unused operations, add extras, and reorder before submitting.
// Job cards are created immediately along with the batch.
import { useEffect, useMemo, useState, useCallback } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FormPage } from '@/components/shared/FormPage'
import { WithAdd } from '@/components/shared/AddNewButton'
import { FormField } from '@/components/shared/FormField'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { toast } from '@/components/ui/use-toast'
import { productionApi, salesApi, masterApi, storesApi } from '@/lib/api'
import { cn, formatDate } from '@/lib/utils'
import type { WoPriority } from '@/types/production'
import { SearchPicker } from '@/components/production/board/pickers'
import {
  errMsg, isoDate, todayIso, toNum, qtyOnWorkOrders, useRefreshProduction, type SoLine, type WoOfLine,
} from '@/components/production/board/boardUi'
import { GripVertical, Trash2, Plus, ChevronUp, ChevronDown, AlertCircle } from 'lucide-react'
import { confirmAction } from '@/lib/confirmAction'
import { DateInput } from '@/components/ui/date-input'

// ── Types ─────────────────────────────────────────────────────────────────────

interface RoutingOp {
  id: string           // routingOperationId
  operationId: string
  sequence: number
  isExternal: boolean
  vendorId: string | null
  firstOffQty: number | null
  settingApprovalRequired: boolean | null
  operation: { name: string; code: string; operationType: string } | null
}

interface WoOperation {
  key: string             // local unique key for React
  routingOperationId?: string
  operationId: string
  operationName: string
  sequence: number
  isExternal: boolean
}

/** A stock lot of the item (Stores → Stock → Items) that a batch can take its pieces from */
interface StockLot {
  id: string; lotNo: string; itemId: string; unit: string | null; status: string
  ownerType: 'OWN' | 'CUSTOMER'; customerName: string | null
  qtyAvailable: string | number; storageLocation: string | null; supplierLotNo: string | null
  challanNo: string | null; challanDate: string | null; createdAt: string
}

interface MasterOperation {
  id: string
  name: string
  code: string
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function makeKey() { return Math.random().toString(36).slice(2) }

function routingOpToWoOp(op: RoutingOp, seq: number): WoOperation {
  return {
    key: makeKey(),
    routingOperationId: op.id,
    operationId: op.operationId,
    operationName: op.operation?.name ?? op.operationId,
    sequence: seq,
    isExternal: op.isExternal,
  }
}

// ── Main component ─────────────────────────────────────────────────────────────

export default function WorkOrderNew() {
  const navigate = useNavigate()
  const refresh = useRefreshProduction()
  const qc = useQueryClient()
  const [params] = useSearchParams()
  const presetSo = params.get('soId') ?? ''
  const presetLine = params.get('soItemId') ?? ''

  // Basic fields
  const [soId, setSoId] = useState(presetSo)
  const [lineId, setLineId] = useState(presetLine)
  // Opened from an item's batches page (?itemId=): that item is picked
  const [itemId, setItemId] = useState(params.get('itemId') ?? '')
  const [qty, setQty] = useState('')
  const [priority, setPriority] = useState<WoPriority>('NORMAL')
  const [startDate, setStartDate] = useState(todayIso())
  const [dueDate, setDueDate] = useState('')
  const [notes, setNotes] = useState('')
  const [lotNo, setLotNo] = useState('')
  const [touchedQty, setTouchedQty] = useState(false)
  // Take the pieces from a stock lot of the item (Stores → Stock → Items → Make batch, here on the Batches page)
  const [fromLotId, setFromLotId] = useState('')
  // Two ways in: "Plan batch" (?mode absent) plans it and issues material later; "New batch" (?mode=stock) makes the batch from a
  // stock lot of the item — the same as Stores → Stock → Items → Make batch
  const fromStock = params.get('mode') === 'stock'

  // Operations list (editable)
  const [ops, setOps] = useState<WoOperation[]>([])
  const [showAddOp, setShowAddOp] = useState(false)
  const [addOpId, setAddOpId] = useState('')
  const [showErrors, setShowErrors] = useState(false)

  // ── Remote data ──────────────────────────────────────────────────────────────

  const { data: soList = [], isLoading: soLoading } = useQuery({
    queryKey: ['wo-new-open-sos'],
    staleTime: 30_000,
    queryFn: async () => {
      const [a, b] = await Promise.all([
        salesApi.getOrders({ pageSize: 100, status: 'OPEN' }),
        salesApi.getOrders({ pageSize: 100, status: 'IN_PROGRESS' }),
      ])
      return [...(a?.items ?? []), ...(b?.items ?? [])] as { id: string; soNo: string; deliveryDate?: string | null; customer?: { name?: string } | null }[]
    },
  })
  const so = soList.find((s) => s.id === soId)

  const { data: soDetail, isLoading: linesLoading, isError: linesError } = useQuery({
    queryKey: ['wo-new-so', soId],
    enabled: !!soId,
    queryFn: () => salesApi.getOrder(soId),
    retry: false,
  })
  const lines: SoLine[] = soDetail?.items ?? []
  const line = lines.find((l) => l.id === lineId)

  const { data: soWos } = useQuery({
    queryKey: ['so-work-orders', soId],
    enabled: !!soId,
    queryFn: () => productionApi.getWorkOrders({ soId, pageSize: 500 }).then((r: { items?: WoOfLine[] }) => r?.items ?? []),
  })
  const onWos = line ? qtyOnWorkOrders(soWos ?? [], line.id) : 0
  const remaining = line ? Math.max(0, toNum(line.qty) - onWos) : 0

  const { data: stock } = useQuery({
    queryKey: ['wo-new-stock', itemId, soId],
    enabled: !!itemId,
    queryFn: () => productionApi.getStockToPlan(itemId, soId || undefined) as Promise<{
      ownerType: 'OWN' | 'CUSTOMER'; onHand: number; committed: number; free: number; unit: string; itemCode: string; startFrom: 'BAR' | 'BOUGHT' | 'CUSTOMER' | null
      elsewhere?: number; ownStock?: number; customerStock?: number
    }>,
  })

  // The item's stock lots with pieces available (castings, forgings, customer's parts) — a batch can be made from one
  const { data: lotsData, isLoading: lotsLoading } = useQuery({
    queryKey: ['item-lots', 'for-batch', itemId],
    enabled: !!itemId,
    queryFn: () => storesApi.getItemLots({ itemId, stock: 'open', pageSize: 100 }) as Promise<{ items?: StockLot[] }>,
  })
  const stockLots = useMemo(() => (lotsData?.items ?? []).filter((l) => l.status === 'AVAILABLE' && Number(l.qtyAvailable) > 0), [lotsData])
  const fromLot = stockLots.find((l) => l.id === fromLotId)

  // Item routing — pre-load operations
  const { data: routing, isLoading: routingLoading } = useQuery({
    queryKey: ['wo-new-routing', itemId],
    enabled: !!itemId,
    queryFn: () => masterApi.getItemRouting(itemId),
    retry: false,
  })

  // All master operations (for "add operation" dropdown)
  const { data: masterOps = [] } = useQuery({
    queryKey: ['master-operations-list'],
    staleTime: 60_000,
    queryFn: () => masterApi.getOperations({ pageSize: 200 }).then((r: { items?: MasterOperation[] }) => r?.items ?? []),
  })

  // ── Side effects ─────────────────────────────────────────────────────────────

  // When the item's routing loads, list every step of it, all ticked: the manager unticks the ones this batch does
  // not need (e.g. tick only 1 and 2). Keyed by the item, so a routing already in the cache (item picked on opening,
  // ?itemId=) is listed too — the old "reset when the item changes" ran after it and left the list empty.
  const [opsFor, setOpsFor] = useState('')
  const [skipped, setSkipped] = useState<Set<string>>(new Set())
  useEffect(() => {
    if (!itemId || !routing || opsFor === itemId) return
    if (routing.itemId && routing.itemId !== itemId) return
    const routingOps: RoutingOp[] = routing.operations ?? []
    setOps(routingOps.map((op, i) => routingOpToWoOp(op, i + 1)))
    setSkipped(new Set())
    setOpsFor(itemId)
  }, [routing, itemId, opsFor])

  // Another item: its own routing steps (listed when its routing loads)
  useEffect(() => {
    if (opsFor && opsFor !== itemId) { setOps([]); setSkipped(new Set()); setOpsFor('') }
  }, [itemId]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggleOp = useCallback((key: string) => {
    setSkipped(prev => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next })
  }, [])
  const setAllOps = useCallback((on: boolean) => { setSkipped(on ? new Set() : new Set(ops.map(o => o.key))) }, [ops])
  const chosenOps = fromStock ? ops.filter(o => !skipped.has(o.key)) : ops

  // A stock lot of another item no longer fits; a lot picked first sets the item
  useEffect(() => {
    if (!fromLotId || !lotsData) return
    if (!stockLots.some((l) => l.id === fromLotId)) setFromLotId('')
  }, [itemId, lotsData]) // eslint-disable-line react-hooks/exhaustive-deps

  // When SO line selected, fill item/qty/due date
  useEffect(() => {
    if (!line) return
    setItemId(line.itemId)
    if (!touchedQty && soWos) setQty(remaining ? String(remaining) : '')
    const due = isoDate(line.deliveryDate ?? soDetail?.deliveryDate ?? so?.deliveryDate ?? null)
    if (due) setDueDate(due)
  }, [line?.id, soWos]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (lines.length === 1 && !lineId) setLineId(lines[0].id)
  }, [lines.length]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Operations actions ───────────────────────────────────────────────────────

  const removeOp = useCallback((key: string) => {
    setOps(prev => prev.filter(o => o.key !== key).map((o, i) => ({ ...o, sequence: i + 1 })))
  }, [])

  const moveUp = useCallback((key: string) => {
    setOps(prev => {
      const idx = prev.findIndex(o => o.key === key)
      if (idx <= 0) return prev
      const next = [...prev]
      ;[next[idx - 1], next[idx]] = [next[idx], next[idx - 1]]
      return next.map((o, i) => ({ ...o, sequence: i + 1 }))
    })
  }, [])

  const moveDown = useCallback((key: string) => {
    setOps(prev => {
      const idx = prev.findIndex(o => o.key === key)
      if (idx < 0 || idx >= prev.length - 1) return prev
      const next = [...prev]
      ;[next[idx], next[idx + 1]] = [next[idx + 1], next[idx]]
      return next.map((o, i) => ({ ...o, sequence: i + 1 }))
    })
  }, [])

  const addOp = useCallback(() => {
    if (!addOpId) return
    const master = masterOps.find((o: MasterOperation) => o.id === addOpId)
    if (!master) return
    setOps(prev => [
      ...prev,
      {
        key: makeKey(),
        operationId: master.id,
        operationName: master.name,
        sequence: prev.length + 1,
        isExternal: false,
      },
    ])
    setAddOpId('')
    setShowAddOp(false)
  }, [addOpId, masterOps])

  // ── Validation ────────────────────────────────────────────────────────────────

  const n = Number(qty)
  const errors = {
    item: !itemId ? 'Pick the item' : undefined,
    qty: !(n > 0) ? 'Enter the quantity' : !Number.isInteger(n) ? 'Whole pieces only'
      : fromLot && n > Number(fromLot.qtyAvailable) ? `Only ${Number(fromLot.qtyAvailable)} available in lot ${fromLot.lotNo}` : undefined,
    due: !dueDate ? 'Enter the due date' : startDate && dueDate < startDate ? 'Due date is before the start date' : undefined,
    ops: ops.length === 0 ? 'Add at least one operation' : fromStock && chosenOps.length === 0 ? 'Tick at least one operation' : undefined,
    lot: fromStock && itemId && !fromLot ? 'Pick the stock lot the pieces come from' : undefined,
  }
  // The automatic batch no. this batch gets when Batch no. is left blank: <customer part code>-<batch count>-<batch size>,
  // e.g. ITEM002-2-25 — the same number Stores → Stock → Items → Make batch shows (given when you save)
  const { data: nextBatch } = useQuery({
    queryKey: ['next-batch-no', itemId, n],
    queryFn: () => productionApi.getNextBatchNo(itemId, n),
    enabled: fromStock && !!itemId && n > 0 && Number.isInteger(n),
  })
  const lotNoError = fromStock && lotNo.trim() && !/^[A-Za-z0-9][A-Za-z0-9/_.-]*$/.test(lotNo.trim()) ? 'Letters, digits and - / _ . only' : undefined
  const valid = !errors.item && !errors.qty && !errors.due && !errors.ops && !errors.lot && !lotNoError

  // ── Submit ────────────────────────────────────────────────────────────────────

  const create = useMutation({
    mutationFn: () => productionApi.createWorkOrder({
      itemId,
      qty: n,
      priority,
      startDate: startDate || undefined,
      dueDate,
      notes: notes.trim() || undefined,
      lotNo: lotNo.trim() || undefined,
      ...(fromLot ? { fromItemLotId: fromLot.id } : {}),
      ...(soId ? { soId } : {}),
      ...(lineId ? { soItemId: lineId } : {}),
      operations: chosenOps.map((op, i) => ({
        routingOperationId: op.routingOperationId,
        operationId: op.operationId,
        sequence: i + 1,
        isExternal: op.isExternal,
      })),
    }),
    onSuccess: (wo: { id: string; woNo: string; jobCards?: { id: string }[] }) => {
      const jcCount = wo?.jobCards?.length ?? 0
      toast({
        title: `Batch ${wo?.woNo ?? ''} created`,
        description: (fromLot ? `${n} pcs taken from stock lot ${fromLot.lotNo}. ` : '') + (jcCount
          ? `${jcCount} operation${jcCount !== 1 ? 's' : ''} ready. Release it to start production.`
          : 'Release it to create the tasks for the shop floor.'),
      })
      for (const k of ['item-lots', 'item-stock-ledger', 'next-batch-no']) void qc.invalidateQueries({ queryKey: [k] })
      refresh()
      navigate(wo?.id ? `/production/work-orders/${wo.id}` : '/production/work-orders')
    },
    onError: (e) => toast({ title: 'Could not create the batch', description: errMsg(e), variant: 'destructive' }),
  })

  // ── Derived display ───────────────────────────────────────────────────────────

  const soOptions = useMemo(() => soList.map((s) => ({ value: s.id, label: s.soNo, sub: s.customer?.name ?? undefined })), [soList])
  const lineOptions = lines.map((l) => ({
    value: l.id,
    label: `${l.item?.code ?? ''} — ${l.item?.name ?? ''}`,
    sub: `${toNum(l.qty)} pcs${l.deliveryDate ? ` · delivery ${formatDate(l.deliveryDate)}` : ''}`,
  }))

  // Operations not yet in the list (exclude already-added ones)
  const usedOpIds = new Set(ops.map(o => o.operationId))
  const availableToAdd = masterOps.filter((o: MasterOperation) => !usedOpIds.has(o.id))

  // ── Render ────────────────────────────────────────────────────────────────────

  return (
    <FormPage
      title={fromStock ? 'New Batch from Stock' : 'New Batch'}
      description={so ? `${so.soNo}${so.customer?.name ? ` · ${so.customer.name}` : ''}`
        : fromStock ? 'Pick the item and the stock lot its pieces come from. The pieces leave the lot when you create the batch.'
        : 'Create a batch and define its operations in one step.'}
      breadcrumbs={[{ label: 'Production' }, { label: 'Batches', href: '/production/work-orders' }, { label: 'New' }]}
      backTo={presetSo ? `/sales/orders/${presetSo}` : '/production/work-orders'}
      onSubmit={async (e) => {
        e.preventDefault(); setShowErrors(true)
        if (!valid) return
        // More pieces than are free in stock (others already promised to batches): ask before making it
        const want = Number(qty) || 0
        if (!fromLot && stock && stock.startFrom !== 'BAR' && want > stock.free
          && !await confirmAction(`Only ${stock.free} ${stock.unit} of ${stock.itemCode} are free in stock (${stock.committed} already promised to other batches). Make a batch for ${want} anyway?`)) return
        create.mutate()
      }}
      saving={create.isPending}
      submitLabel={fromStock ? `Create Batch${!lotNo.trim() && nextBatch?.batchNo ? ` ${nextBatch.batchNo}` : ''}` : 'Create Batch'}
    >
      <div className="grid gap-6">

        {/* ── Section 1: Sales Order (optional) ── */}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Against Sales Order" className="sm:col-span-2" hint="Optional — pick the SO to fill in item, quantity and due date.">
            <WithAdd entity="salesOrder" tall>
              <SearchPicker
                value={soId}
                onChange={(v) => { setSoId(v); setLineId(''); setTouchedQty(false); if (!v) setItemId('') }}
                options={soOptions}
                loading={soLoading}
                clearLabel="No Sales Order (standalone batch)"
                emptyText="No open Sales Order"
              />
            </WithAdd>
          </FormField>

          {soId && (
            <FormField
              label="Sales Order line"
              className="sm:col-span-2"
              error={linesError ? 'Lines could not be loaded (Sales access needed) — pick the item below instead.' : undefined}
            >
              <SearchPicker
                value={lineId}
                onChange={(v) => { setLineId(v); setTouchedQty(false) }}
                options={lineOptions}
                loading={linesLoading}
                clearLabel="No specific line"
                emptyText="This Sales Order has no lines"
              />
            </FormField>
          )}

          {line && (
            <div className="rounded-md border bg-muted/40 p-3 text-sm sm:col-span-2">
              Line qty <b>{toNum(line.qty)}</b> · already on batches <b>{onWos}</b> · still to plan{' '}
              <b className={remaining ? 'text-green-700' : 'text-amber-700'}>{remaining}</b>
              {!remaining && <span className="text-amber-700"> — the whole line is planned; enter a quantity to make more.</span>}
            </div>
          )}
        </div>

        {/* ── Section 2: Item & basic fields ── */}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="Item / part"
            required
            className="sm:col-span-2"
            error={showErrors ? errors.item : undefined}
            hint={line ? 'From the Sales Order line' : 'Only released items (approved drawing and routing) can be made'}
          >
            <ItemCombobox addNew value={itemId} onChange={(v) => { setItemId(v) }} disabled={!!line} placeholder="Search and select the item…" />
          </FormField>

          {itemId && stock && (
            <div className="rounded-md border bg-muted/40 p-3 text-sm sm:col-span-2">
              {stock.startFrom === 'BAR' ? (
                <>{stock.itemCode} starts from bar: after creating the batch, issue its material under <b>Issued vs made</b>, then release it.</>
              ) : (
                <>
                  Available in stock — {stock.itemCode}:{' '}
                  <b className={stock.onHand ? 'text-green-700' : 'text-muted-foreground'}>{stock.onHand} {stock.unit}</b>
                  <span className="text-muted-foreground"> ({stock.ownerType === 'CUSTOMER'
                    ? (stock.ownStock ? `${stock.customerStock ?? 0} customer's + ${stock.ownStock} own` : "customer's stock")
                    : 'own stock'})</span>
                  {stock.committed > 0 && <span className="text-muted-foreground"> · {stock.committed} promised to other batches, <b className={stock.free ? 'text-green-700' : 'text-destructive'}>{stock.free} free</b></span>}
                  {Number(qty) > stock.free && <p className="mt-1 text-xs font-semibold text-destructive">{Number(qty)} pcs is more than the {stock.free} free — check that this batch is not made twice.</p>}
                  {!!stock.elsewhere && (
                    <p className="mt-1 text-xs text-amber-800">
                      {stock.elsewhere} {stock.unit} more of {stock.itemCode} are in stock but not counted here — they belong to another customer than this order's.
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {/* Take the pieces from stock: a casting / forging / customer's lot of this item. The pieces leave the lot when
              the batch is made and show on it as "In production" (same as Stores → Stock → Items → Make batch). */}
          {fromStock && itemId && (
            <FormField
              label="Take from stock lot"
              required
              className="sm:col-span-2"
              error={showErrors ? errors.lot : undefined}
              hint={lotsLoading ? 'Loading the stock lots…'
                : stockLots.length ? `${stockLots.length} lot${stockLots.length === 1 ? '' : 's'} with pieces available`
                : stock?.startFrom === 'BAR' ? 'This item starts from bar: use "Plan batch" and issue the bar material to it.'
                : 'No stock lot of this item has pieces available — receive it in Purchase → Goods Receipt first, or use "Plan batch".'}
            >
              <SearchPicker
                value={fromLotId}
                onChange={(v) => {
                  setFromLotId(v)
                  const l = stockLots.find((x) => x.id === v)
                  // The whole lot by default, never more than it holds
                  if (l && (!touchedQty || Number(qty) > Number(l.qtyAvailable) || !qty)) setQty(String(Number(l.qtyAvailable)))
                }}
                options={stockLots.map((l) => ({
                  value: l.id,
                  label: `${l.lotNo} — ${Number(l.qtyAvailable)} ${l.unit ?? 'pcs'} available`,
                  sub: [l.ownerType === 'CUSTOMER' ? `Customer's${l.customerName ? `: ${l.customerName}` : ''}` : 'Own stock',
                    l.challanNo ? `challan ${l.challanNo}` : null, l.supplierLotNo ? `heat ${l.supplierLotNo}` : null,
                    l.storageLocation, formatDate(l.challanDate ?? l.createdAt)].filter(Boolean).join(' · '),
                }))}
                loading={lotsLoading}
                placeholder="Select the stock lot…"
                emptyText="No stock lot with pieces available"
                disabled={!stockLots.length && !fromLotId}
              />
            </FormField>
          )}

          {fromLot && (
            <div className="grid grid-cols-2 gap-2 rounded-md border bg-muted/40 p-3 text-sm sm:col-span-2 sm:grid-cols-4">
              <div><p className="text-xs text-muted-foreground">Stock lot</p><p className="font-mono font-semibold">{fromLot.lotNo}</p></div>
              <div><p className="text-xs text-muted-foreground">Available</p><p className="font-semibold tabular-nums">{Number(fromLot.qtyAvailable)} {fromLot.unit ?? 'pcs'}</p></div>
              <div><p className="text-xs text-muted-foreground">Taken now</p><p className="font-semibold tabular-nums text-green-700 dark:text-green-400">{Math.min(n || 0, Number(fromLot.qtyAvailable))} {fromLot.unit ?? 'pcs'}</p></div>
              <div><p className="text-xs text-muted-foreground">Left in the lot</p><p className="font-semibold tabular-nums">{Math.max(Number(fromLot.qtyAvailable) - (n || 0), 0)} {fromLot.unit ?? 'pcs'}</p></div>
              <p className="col-span-full text-xs text-muted-foreground">
                {fromLot.ownerType === 'CUSTOMER' ? `Customer's material${fromLot.customerName ? ` (${fromLot.customerName})` : ''}. ` : ''}
                The pieces leave this lot when you create the batch and show on it under "In production".
              </p>
            </div>
          )}

          <FormField label="Quantity (pcs)" required error={qty || showErrors ? errors.qty : undefined}>
            <Input
              type="number"
              min={1}
              value={qty}
              onChange={(e) => { setQty(e.target.value); setTouchedQty(true) }}
              className="text-base font-semibold"
            />
          </FormField>

          <FormField label="Priority">
            <Select value={priority} onValueChange={(v) => setPriority(v as WoPriority)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="LOW">Low</SelectItem>
                <SelectItem value="NORMAL">Normal</SelectItem>
                <SelectItem value="HIGH">High</SelectItem>
                <SelectItem value="URGENT">Urgent</SelectItem>
              </SelectContent>
            </Select>
          </FormField>

          <FormField label="Start date">
            <DateInput value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </FormField>

          <FormField label="Due date" required error={dueDate || showErrors ? errors.due : undefined}>
            <DateInput value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </FormField>

          {fromStock ? (
            <FormField label="Batch no." error={lotNoError}
              hint={nextBatch?.batchNo
                ? `Leave blank → ${nextBatch.batchNo} (customer part code - batch count - batch size). Pieces, tasks, finished goods and dispatch carry it`
                : 'Leave blank for the automatic number: customer part code - batch count - batch size'}>
              <Input aria-label="Batch number" className="font-mono uppercase" value={lotNo} maxLength={50}
                onChange={(e) => setLotNo(e.target.value.toUpperCase())} placeholder={nextBatch?.batchNo ?? 'Automatic'} />
            </FormField>
          ) : (
            <FormField label="Batch no." hint="Leave empty: customer part code - batch count - batch size (e.g. PI1729-12-20), given when the batch is made">
              <Input aria-label="Batch number" className="font-mono uppercase" value={lotNo} maxLength={50}
                onChange={(e) => setLotNo(e.target.value.toUpperCase())} placeholder="e.g. PI1729-2611-01" />
            </FormField>
          )}

          <FormField label="Notes" className="sm:col-span-2">
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={5000} placeholder="Optional notes or instructions…" />
          </FormField>
        </div>

        {/* ── Section 3: Operations ── */}
        {itemId && (
          <div className="rounded-lg border">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
              <div className="min-w-0">
                <h3 className="font-medium text-sm">Operations</h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {fromStock
                    ? "Every step of the item's routing. Tick the ones this batch does — e.g. only 1 and 2 — or add extras."
                    : "Pre-loaded from the item's routing. Remove operations not needed for this job, or add extras."}
                </p>
              </div>
              {routingLoading ? (
                <span className="text-xs text-muted-foreground animate-pulse">Loading routing…</span>
              ) : fromStock && ops.length > 0 && (
                <div className="flex items-center gap-3 text-xs">
                  <span className="tabular-nums text-muted-foreground" aria-live="polite">{chosenOps.length} of {ops.length} selected</span>
                  <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setAllOps(chosenOps.length !== ops.length)}>
                    {chosenOps.length === ops.length ? 'Clear all' : 'Select all'}
                  </Button>
                </div>
              )}
            </div>

            {/* Error if no ops */}
            {showErrors && errors.ops && (
              <div className="flex items-center gap-2 px-4 py-2 bg-destructive/10 text-destructive text-sm border-b">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {errors.ops}
              </div>
            )}

            {/* No routing found */}
            {!routingLoading && itemId && (routing?.operations?.length === 0) && ops.length === 0 && (
              <div className="px-4 py-3 text-sm text-muted-foreground">
                No routing set up for this item yet. Add operations manually below.
              </div>
            )}

            {/* Operations list */}
            {ops.length > 0 && (
              <div className="divide-y">
                {ops.map((op, idx) => {
                  const on = !skipped.has(op.key)
                  // The step's number in this batch (only ticked steps are counted), shown beside its routing number
                  const batchSeq = on ? chosenOps.findIndex(o => o.key === op.key) + 1 : null
                  return (
                  <div key={op.key} className={cn('flex items-center gap-3 px-4 py-3 hover:bg-muted/30', !on && 'bg-muted/20')}>
                    {fromStock ? (
                      <>
                        {/* Tick = this batch does this step */}
                        <Checkbox checked={on} onCheckedChange={() => toggleOp(op.key)} id={`op-${op.key}`}
                          aria-label={`${on ? 'Skip' : 'Do'} step ${idx + 1} ${op.operationName}`} className="h-5 w-5 shrink-0" />

                        {/* Sequence badge: the step's place in this batch */}
                        <span className={cn('w-6 text-center text-xs font-bold shrink-0', on ? 'text-primary' : 'text-muted-foreground')} title={`Routing step ${idx + 1}`}>
                          {batchSeq ?? '–'}
                        </span>

                        {/* Operation name: clicking it ticks / unticks too */}
                        <label htmlFor={`op-${op.key}`} className={cn('flex-1 min-w-0 cursor-pointer text-sm font-medium', !on && 'text-muted-foreground line-through decoration-muted-foreground/50')}>
                          {op.operationName}
                          {!on && <span className="ml-2 text-xs font-normal no-underline">not in this batch</span>}
                        </label>
                      </>
                    ) : (
                      <>
                        {/* Drag handle (visual only) */}
                        <GripVertical className="h-4 w-4 text-muted-foreground/50 shrink-0" />

                        {/* Sequence badge */}
                        <span className="w-6 text-center text-xs font-bold text-muted-foreground shrink-0">
                          {idx + 1}
                        </span>

                        {/* Operation name */}
                        <span className="flex-1 text-sm font-medium">{op.operationName}</span>
                      </>
                    )}

                    {/* External badge */}
                    {op.isExternal && (
                      <Badge variant="outline" className="text-xs shrink-0">External</Badge>
                    )}

                    {/* Move up / down */}
                    <div className="flex gap-0.5 shrink-0">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        disabled={idx === 0}
                        onClick={() => moveUp(op.key)}
                      >
                        <ChevronUp className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        disabled={idx === ops.length - 1}
                        onClick={() => moveDown(op.key)}
                      >
                        <ChevronDown className="h-4 w-4" />
                      </Button>
                    </div>

                    {/* Remove */}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-destructive hover:text-destructive shrink-0"
                      onClick={() => removeOp(op.key)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                  )
                })}
              </div>
            )}

            {/* Add operation row */}
            <div className="px-4 py-3 border-t bg-muted/20">
              {showAddOp ? (
                <div className="flex items-center gap-2">
                  <Select value={addOpId} onValueChange={setAddOpId}>
                    <SelectTrigger className="flex-1 h-8 text-sm">
                      <SelectValue placeholder="Select operation to add…" />
                    </SelectTrigger>
                    <SelectContent>
                      {availableToAdd.length === 0
                        ? <div className="px-3 py-2 text-sm text-muted-foreground">All operations already added</div>
                        : availableToAdd.map((o: MasterOperation) => (
                          <SelectItem key={o.id} value={o.id}>{o.name} <span className="text-muted-foreground text-xs ml-1">{o.code}</span></SelectItem>
                        ))
                      }
                    </SelectContent>
                  </Select>
                  <Button type="button" size="sm" className="h-8" onClick={addOp} disabled={!addOpId}>Add</Button>
                  <Button type="button" variant="ghost" size="sm" className="h-8" onClick={() => { setShowAddOp(false); setAddOpId('') }}>Cancel</Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-sm text-muted-foreground hover:text-foreground gap-1.5"
                  onClick={() => setShowAddOp(true)}
                >
                  <Plus className="h-4 w-4" />
                  Add operation
                </Button>
              )}
            </div>
          </div>
        )}

      </div>
    </FormPage>
  )
}
