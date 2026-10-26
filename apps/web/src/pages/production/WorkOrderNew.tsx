// New work order — a full page. Standalone, or from a Sales Order line (?soId=&soItemId=): item, qty still to plan and
// due date are filled in from the line, and the qty is capped by the received item stock behind it (the API enforces it).
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { FormPage } from '@/components/shared/FormPage'
import { WithAdd } from '@/components/shared/AddNewButton'
import { FormField } from '@/components/shared/FormField'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { productionApi, salesApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import type { WoPriority } from '@/types/production'
import { SearchPicker } from '@/components/production/board/pickers'
import {
  errMsg, isoDate, todayIso, toNum, qtyOnWorkOrders, useRefreshProduction, type SoLine, type WoOfLine,
} from '@/components/production/board/boardUi'

export default function WorkOrderNew() {
  const navigate = useNavigate()
  const refresh = useRefreshProduction()
  const [params] = useSearchParams()
  const presetSo = params.get('soId') ?? ''
  const presetLine = params.get('soItemId') ?? ''

  const [soId, setSoId] = useState(presetSo)
  const [lineId, setLineId] = useState(presetLine)
  const [itemId, setItemId] = useState('')
  const [qty, setQty] = useState('')
  const [priority, setPriority] = useState<WoPriority>('NORMAL')
  const [startDate, setStartDate] = useState(todayIso())
  const [dueDate, setDueDate] = useState('')
  const [notes, setNotes] = useState('')
  const [touchedQty, setTouchedQty] = useState(false)

  // Open Sales Orders to pick from (list endpoint is open to production staff)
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

  // The lines of the chosen SO
  const { data: soDetail, isLoading: linesLoading, isError: linesError } = useQuery({
    queryKey: ['wo-new-so', soId],
    enabled: !!soId,
    queryFn: () => salesApi.getOrder(soId),
    retry: false,
  })
  const lines: SoLine[] = soDetail?.items ?? []
  const line = lines.find((l) => l.id === lineId)

  // Work orders already raised against this SO (for "remaining to plan")
  const { data: soWos } = useQuery({
    queryKey: ['so-work-orders', soId],
    enabled: !!soId,
    queryFn: () => productionApi.getWorkOrders({ soId, pageSize: 500 }).then((r: { items?: WoOfLine[] }) => r?.items ?? []),
  })
  const onWos = line ? qtyOnWorkOrders(soWos ?? [], line.id) : 0
  const remaining = line ? Math.max(0, toNum(line.qty) - onWos) : 0

  // Received item stock behind this work order (owner follows the item: customer's for job work, own otherwise)
  const { data: stock } = useQuery({
    queryKey: ['wo-new-stock', itemId, soId],
    enabled: !!itemId,
    queryFn: () => productionApi.getStockToPlan(itemId, soId || undefined) as Promise<{
      ownerType: 'OWN' | 'CUSTOMER'; onHand: number; unit: string; itemCode: string
    }>,
  })

  // Picking a line fills item, qty (still to plan) and due date
  useEffect(() => {
    if (!line) return
    setItemId(line.itemId)
    if (!touchedQty && soWos) setQty(remaining ? String(remaining) : '')
    const due = isoDate(line.deliveryDate ?? soDetail?.deliveryDate ?? so?.deliveryDate ?? null)
    if (due) setDueDate(due)
  }, [line?.id, soWos]) // eslint-disable-line react-hooks/exhaustive-deps

  // One line only: pick it
  useEffect(() => {
    if (lines.length === 1 && !lineId) setLineId(lines[0].id)
  }, [lines.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const n = Number(qty)
  const errors = {
    item: !itemId ? 'Pick the item' : undefined,
    qty: !(n > 0) ? 'Enter the quantity' : !Number.isInteger(n) ? 'Whole pieces only' : undefined,
    due: !dueDate ? 'Enter the due date' : startDate && dueDate < startDate ? 'Due date is before the start date' : undefined,
  }
  const valid = !errors.item && !errors.qty && !errors.due
  const [showErrors, setShowErrors] = useState(false)

  const create = useMutation({
    mutationFn: () => productionApi.createWorkOrder({
      itemId, qty: n, priority, startDate: startDate || undefined, dueDate, notes: notes.trim() || undefined,
      ...(soId ? { soId } : {}), ...(lineId ? { soItemId: lineId } : {}),
    }),
    onSuccess: (wo: { id: string; woNo: string }) => {
      toast({ title: `Work order ${wo?.woNo ?? ''} created`, description: 'Release it to create the tasks for the shop floor.' })
      refresh()
      navigate(wo?.id ? `/production/work-orders/${wo.id}` : '/production/work-orders')
    },
    onError: (e) => toast({ title: 'Could not create the work order', description: errMsg(e), variant: 'destructive' }),
  })

  const soOptions = useMemo(() => soList.map((s) => ({ value: s.id, label: s.soNo, sub: s.customer?.name ?? undefined })), [soList])
  const lineOptions = lines.map((l) => ({
    value: l.id,
    label: `${l.item?.code ?? ''} — ${l.item?.name ?? ''}`,
    sub: `${toNum(l.qty)} pcs${l.deliveryDate ? ` · delivery ${formatDate(l.deliveryDate)}` : ''}`,
  }))

  return (
    <FormPage
      title="New Work Order"
      description={so ? `${so.soNo}${so.customer?.name ? ` · ${so.customer.name}` : ''}` : 'Standalone, or against a Sales Order line.'}
      breadcrumbs={[{ label: 'Production' }, { label: 'Work Orders', href: '/production/work-orders' }, { label: 'New' }]}
      backTo={presetSo ? `/sales/orders/${presetSo}` : '/production/work-orders'}
      onSubmit={(e) => { e.preventDefault(); setShowErrors(true); if (valid) create.mutate() }}
      saving={create.isPending}
      submitLabel="Create Work Order"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Against Sales Order" className="sm:col-span-2" hint="Optional — pick the SO, then its line, to fill in item, quantity and due date.">
          <WithAdd entity="salesOrder" tall>
            <SearchPicker value={soId} onChange={(v) => { setSoId(v); setLineId(''); setTouchedQty(false); if (!v) setItemId('') }}
              options={soOptions} loading={soLoading} clearLabel="No Sales Order (standalone work order)" emptyText="No open Sales Order" />
          </WithAdd>
        </FormField>
        {soId && (
          <FormField label="Sales Order line" className="sm:col-span-2"
            error={linesError ? 'The lines of this Sales Order could not be loaded (Sales access needed) — pick the item below instead.' : undefined}>
            <SearchPicker value={lineId} onChange={(v) => { setLineId(v); setTouchedQty(false) }} options={lineOptions} loading={linesLoading}
              clearLabel="No specific line" emptyText="This Sales Order has no lines" />
          </FormField>
        )}
        {line && (
          <div className="rounded-md border bg-muted/40 p-3 text-sm sm:col-span-2">
            Line qty <b>{toNum(line.qty)}</b> · already on work orders <b>{onWos}</b> · still to plan <b className={remaining ? 'text-green-700' : 'text-amber-700'}>{remaining}</b>
            {!remaining && <span className="text-amber-700"> — the whole line is planned; enter a quantity to make more.</span>}
          </div>
        )}
        <FormField label="Item / part" required className="sm:col-span-2" error={showErrors ? errors.item : undefined}
          hint={line ? 'From the Sales Order line' : 'Only released items (approved drawing and routing) can be made'}>
          <ItemCombobox addNew value={itemId} onChange={(v) => setItemId(v)} disabled={!!line} placeholder="Search and select the item…" />
        </FormField>
        {itemId && stock && (
          <div className="rounded-md border bg-muted/40 p-3 text-sm sm:col-span-2">
            Available in stock — {stock.itemCode}: <b className={stock.onHand ? 'text-green-700' : 'text-muted-foreground'}>{stock.onHand} {stock.unit}</b>
            <span className="text-muted-foreground"> ({stock.ownerType === 'CUSTOMER' ? "customer's stock" : 'own stock'})</span>
          </div>
        )}
        <FormField label="Quantity (pcs)" required error={qty || showErrors ? errors.qty : undefined}>
          <Input type="number" min={1} value={qty} onChange={(e) => { setQty(e.target.value); setTouchedQty(true) }} className="text-base font-semibold" />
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
          <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </FormField>
        <FormField label="Due date" required error={dueDate || showErrors ? errors.due : undefined}>
          <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </FormField>
        <FormField label="Notes" className="sm:col-span-2">
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={5000} placeholder="Optional notes or instructions…" />
        </FormField>
      </div>
    </FormPage>
  )
}
