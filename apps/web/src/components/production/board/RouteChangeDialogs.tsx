// Changing a released work order's route (this order only — the item's routing stays as it is):
// skip an operation, finish the order after an operation (every later one skipped), hold an operation, and add
// a new operation (machine / in-house / outside work) at a point the pieces have not reached yet.
import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { masterApi, productionApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { WORK_KINDS, WORK_TYPE_ORDER, defaultWorkTypeFor, type WorkType } from '@/lib/workType'
import type { BoardOperation } from '@/types/production'
import { SearchPicker } from './pickers'
import { errMsg, useRefreshProduction } from './boardUi'

const opName = (o: BoardOperation) => `${o.name ?? `Operation ${o.sequence}`} (${o.jcNo})`

export type RouteAction = { kind: 'skip' | 'finish' | 'hold'; op: BoardOperation }

/** Skip / finish after / hold: one reason, said in the consequence */
export function RouteReasonDialog({ woId, action, later, onClose }: {
  woId: string
  action: RouteAction | null
  /** Operations after this one that are still done (for "finish after") */
  later: BoardOperation[]
  onClose: () => void
}) {
  const refresh = useRefreshProduction()
  const [reason, setReason] = useState('')
  useEffect(() => { setReason('') }, [action])
  const op = action?.op
  const save = useMutation({
    mutationFn: async () => {
      if (!action || !op) return
      if (action.kind === 'skip') return productionApi.skipOperations(woId, { jobCardIds: [op.id], reason: reason.trim() })
      if (action.kind === 'finish') return productionApi.finishAfterOperation(woId, { jobCardId: op.id, reason: reason.trim() })
      return productionApi.holdOperation(woId, op.id, reason.trim() || undefined)
    },
    onSuccess: () => {
      toast({
        title: action?.kind === 'skip' ? `${op?.name ?? 'Operation'} skipped`
          : action?.kind === 'finish' ? `The work order now finishes after ${op?.name ?? 'this operation'}`
            : `${op?.name ?? 'Operation'} on hold`,
        description: action?.kind === 'finish' ? 'Pieces OK there are finished — move them to finished goods and dispatch.' : undefined,
      })
      refresh()
      onClose()
    },
    onError: (e) => toast({ title: 'Could not change the route', description: errMsg(e), variant: 'destructive' }),
  })
  if (!action || !op) return null
  const needsReason = action.kind !== 'hold'
  const title = action.kind === 'skip' ? `Skip ${opName(op)}` : action.kind === 'finish' ? `Finish after ${opName(op)}` : `Hold ${opName(op)}`
  return (
    <Modal open={!!action} onOpenChange={(o) => { if (!o) onClose() }} title={title} size="md"
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button variant={action.kind === 'hold' ? 'default' : 'destructive'} disabled={save.isPending || (needsReason && !reason.trim())} onClick={() => save.mutate()}>
          {save.isPending ? 'Saving…' : action.kind === 'skip' ? 'Skip operation' : action.kind === 'finish' ? `Skip ${later.length} later operation${later.length === 1 ? '' : 's'}` : 'Put on hold'}
        </Button>
      </>}>
      <div className="space-y-3 text-sm">
        {action.kind === 'skip' && (
          <p>Its open tasks are cancelled and the pieces go straight from the operation before it to the one after it. Pieces already done there keep their record. Only this work order changes — the item's routing stays.</p>
        )}
        {action.kind === 'finish' && (
          <>
            <p>These operations are skipped on this work order:</p>
            <ul className="list-inside list-disc text-muted-foreground">{later.map((o) => <li key={o.id}>{opName(o)}</li>)}</ul>
            <p>Pieces OK at <b>{op.name}</b> become the finished pieces: move them to finished goods and dispatch. Once every piece is OK there, the work order completes.</p>
          </>
        )}
        {action.kind === 'hold' && <p>Nothing new can be started at this operation until it is released. The rest of the work order goes on.</p>}
        <FormField label={needsReason ? 'Why' : 'Why (optional)'}>
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus
            placeholder={action.kind === 'hold' ? 'e.g. Waiting for the customer to confirm the drawing' : 'e.g. Customer will do the plating themselves'} />
        </FormField>
        <p className="text-xs text-muted-foreground">Work going on there (pieces in process, at the vendor or in rework) must be recorded or received first.</p>
      </div>
    </Modal>
  )
}

/** A new operation on this work order, after `after` (null = at the start) */
export function AddOperationDialog({ woId, open, after, operations, onClose }: {
  woId: string
  open: boolean
  after: BoardOperation | null
  operations: BoardOperation[]
  onClose: () => void
}) {
  const refresh = useRefreshProduction()
  const [operationId, setOperationId] = useState('')
  const [kind, setKind] = useState<WorkType>('MACHINE')
  const [vendorId, setVendorId] = useState('')
  const [position, setPosition] = useState<string>('')
  useEffect(() => {
    if (!open) return
    setOperationId(''); setKind('MACHINE'); setVendorId('')
    setPosition(after?.id ?? (operations.length ? operations[operations.length - 1].id : 'start'))
  }, [open, after, operations])
  const { data: allOps = [], isLoading } = useQuery({
    queryKey: ['operations-all'],
    queryFn: () => masterApi.getOperations({ limit: 200 }),
    select: (d: any) => (d?.items ?? d ?? []) as { id: string; name: string; code?: string; operationType?: string }[],
    enabled: open,
  })
  const save = useMutation({
    mutationFn: () => productionApi.addWoOperation(woId, {
      operationId, afterJobCardId: position === 'start' ? null : position, workType: kind, vendorId: kind === 'OUTSIDE' ? vendorId || null : null,
    }),
    onSuccess: (r: { name?: string }) => {
      toast({ title: `${r?.name ?? 'Operation'} added`, description: 'Every piece still in the order goes through it.' })
      refresh()
      onClose()
    },
    onError: (e) => toast({ title: 'Could not add the operation', description: errMsg(e), variant: 'destructive' }),
  })
  const live = operations.filter((o) => !o.skippedAt)
  return (
    <Modal open={open} onOpenChange={(o) => { if (!o) onClose() }} title="Add an operation to this work order" size="md"
      description="Only this work order changes — the item's routing stays as it is."
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button disabled={!operationId || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Adding…' : 'Add operation'}</Button>
      </>}>
      <div className="space-y-4">
        <FormField label="Operation">
          <SearchPicker value={operationId} loading={isLoading} placeholder="Choose the operation…" createEntity="operation"
            options={allOps.map((o) => ({ value: o.id, label: o.name, sub: o.operationType?.replace(/_/g, ' ') }))}
            onChange={(v) => { setOperationId(v); setKind(defaultWorkTypeFor(allOps.find((o) => o.id === v)?.operationType)) }} />
        </FormField>
        <FormField label="How it is done">
          <div role="radiogroup" className="grid grid-cols-3 gap-2">
            {WORK_TYPE_ORDER.map((k) => {
              const K = WORK_KINDS[k]
              return (
                <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}
                  className={cn('flex flex-col items-center gap-1 rounded-lg border p-2.5 text-sm font-medium', kind === k ? cn('border-primary bg-primary/5 ring-1 ring-primary', K.tone) : 'text-muted-foreground hover:bg-muted/60')}>
                  <K.icon className="h-5 w-5" />{K.label}
                </button>
              )
            })}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{WORK_KINDS[kind].hint}.</p>
        </FormField>
        {kind === 'OUTSIDE' && (
          <FormField label="Vendor (optional)"><VendorCombobox addNew value={vendorId} onChange={setVendorId} /></FormField>
        )}
        <FormField label="Where" hint="Only a point the pieces have not reached yet.">
          <select value={position} onChange={(e) => setPosition(e.target.value)}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
            <option value="start">At the start</option>
            {live.map((o) => <option key={o.id} value={o.id}>After {opName(o)}</option>)}
          </select>
        </FormField>
      </div>
    </Modal>
  )
}
