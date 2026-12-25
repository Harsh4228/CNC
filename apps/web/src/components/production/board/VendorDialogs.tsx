// Outsourced steps: send ready pieces to the vendor (challan), receive them back OK / rejected.
import { useEffect, useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Printer } from 'lucide-react'
import { EwayBillButton } from '@/components/dispatch/EwayBillButton'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { toast } from '@/components/ui/use-toast'
import { productionApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { TaskSummary } from '@/types/production'
import { PiecePicker, useTaskPieces } from './pickers'
import { errMsg, useRefreshProduction } from './boardUi'
import { toLocalDay } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

export function SendToVendorDialog({ task, onClose }: { task: TaskSummary | null; onClose: () => void }) {
  const refresh = useRefreshProduction()
  const pieces = useTaskPieces(task?.id)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [vendorId, setVendorId] = useState('')
  const [challanNo, setChallanNo] = useState('')
  const [expectedReturn, setExpectedReturn] = useState('')
  /** The challan and its e-way bill: what the vendor does, value per piece, transport, notes */
  const [extra, setExtra] = useState({ process: '', valuePerPiece: '', vehicleNo: '', transporter: '', transporterId: '', lrNo: '', distanceKm: '', notes: '', transportName: '', loadingName: '', loadingTime: '' })
  const [sent, setSent] = useState<{ challanId: string | null; challanNo: string; vendor: string } | null>(null)
  const setX = (k: keyof typeof extra) => (e: React.ChangeEvent<HTMLInputElement>) => setExtra((x) => ({ ...x, [k]: e.target.value }))
  useEffect(() => {
    setExtra({ process: task?.operationName ?? '', valuePerPiece: '', vehicleNo: '', transporter: '', transporterId: '', lrNo: '', distanceKm: '', notes: '', transportName: '', loadingName: '', loadingTime: '' })
    setSent(null)
    setVendorId(task?.vendor?.id ?? '')
    setChallanNo('')
    // Back in the step's usual vendor days (routing → Outside → Back in)
    setExpectedReturn(task?.vendorDays ? toLocalDay(new Date(Date.now() + task.vendorDays * 86_400_000)) : '')
    setPicked(new Set())
  }, [task])
  // Default: every ready piece (once per opening, not on every refetch)
  const initFor = useRef<string | null>(null)
  useEffect(() => {
    if (!task) { initFor.current = null; return }
    if (pieces.data && initFor.current !== task.id) {
      initFor.current = task.id
      setPicked(new Set(pieces.data.filter((p) => p.state === 'READY' || p.state === 'REWORK').map((p) => p.id)))
    }
  }, [pieces.data, task])

  const send = useMutation({
    mutationFn: () => productionApi.sendTaskToVendor(task!.id, {
      pieceIds: [...picked], vendorId: vendorId || null, challanNo: challanNo.trim() || undefined, expectedReturn: expectedReturn || null,
      process: extra.process.trim() || undefined, valuePerPiece: extra.valuePerPiece === '' ? undefined : Number(extra.valuePerPiece),
      vehicleNo: extra.vehicleNo.trim() || undefined, transporter: extra.transporter.trim() || undefined, transporterId: extra.transporterId.trim().toUpperCase() || undefined,
      lrNo: extra.lrNo.trim() || undefined, distanceKm: extra.distanceKm === '' ? undefined : Number(extra.distanceKm), notes: extra.notes.trim() || undefined,
      transportName: extra.transportName.trim() || undefined, loadingName: extra.loadingName.trim() || undefined, loadingTime: extra.loadingTime || undefined,
    }),
    onSuccess: (r: { sent?: number; vendor?: { name?: string }; challanNo?: string; challanId?: string | null; outsourcedFrom?: string | null }) => {
      toast({ title: `${r?.sent ?? picked.size} pcs sent${r?.vendor?.name ? ` to ${r.vendor.name}` : ''}`, description: `Job-work challan ${r?.challanNo ?? challanNo.trim()}${r?.outsourcedFrom ? `. The rest stays on ${r.outsourcedFrom}` : ''}` })
      refresh()
      // Stay open on the challan: print it and make its e-way bill before the goods leave
      setSent({ challanId: r?.challanId ?? null, challanNo: r?.challanNo ?? challanNo.trim(), vendor: r?.vendor?.name ?? '' })
    },
    onError: (e) => toast({ title: 'Could not send to the vendor', description: errMsg(e), variant: 'destructive' }),
  })

  return (
    <Modal open={!!task} onOpenChange={(o) => { if (!o) onClose() }} size="lg" title={`Send to vendor — ${task?.taskNo ?? ''}`}
      description={task ? `Op ${task.sequence}${task.operationName ? ` · ${task.operationName}` : ''}. Pieces must be OK at the previous operation to be sent.${task.isExternal ? '' : ' This step is in-house: the pieces you pick are done outside this time (a job-work challan goes with them) and the rest stays here. The routing is not changed.'}` : undefined}
      footer={sent ? <Button onClick={onClose}>Done</Button> : <>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={() => send.mutate()} disabled={send.isPending || !picked.size || !vendorId}>
          {send.isPending ? 'Sending…' : `Send ${picked.size || ''} pcs`}
        </Button>
      </>}>
      {sent ? (
        <div className="space-y-3 rounded-md border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100">
          <p className="font-semibold">Sent to {sent.vendor} on job-work challan {sent.challanNo}.</p>
          <p>Before the goods leave: print the challan (3 copies) and, above ₹50,000, make the e-way bill.</p>
          {sent.challanId && (
            <div className="flex flex-wrap gap-4">
              <Link to={`/production/job-work/${sent.challanId}/print`} className="inline-flex items-center gap-1 font-semibold underline"><Printer className="h-4 w-4" />Print challan</Link>
              <EwayBillButton url={`/production/job-work/challans/${sent.challanId}/eway-bill`} className="inline-flex items-center gap-1 font-semibold underline" />
            </div>
          )}
          <p className="text-xs">When the pieces come back: task menu → Receive from vendor.</p>
        </div>
      ) : (
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <FormField label="Vendor" required className="sm:col-span-3">
            <VendorCombobox value={vendorId} onChange={setVendorId} addNew />
          </FormField>
          <FormField label="Challan no." hint="Blank = next number (JW-…)">
            <Input value={challanNo} maxLength={100} onChange={(e) => setChallanNo(e.target.value)} placeholder="Automatic" />
          </FormField>
          <FormField label="Expected return">
            <DateInput value={expectedReturn} onChange={(e) => setExpectedReturn(e.target.value)} />
          </FormField>
          <FormField label="Value / pc (₹)" hint="On the challan; blank = order rate">
            <Input type="number" min={0} step="0.01" value={extra.valuePerPiece} onChange={setX('valuePerPiece')} placeholder="Automatic" />
          </FormField>
          <FormField label="Work the vendor does" className="sm:col-span-3"><Input value={extra.process} maxLength={255} onChange={setX('process')} placeholder="e.g. VMC setup 2, plating, heat treatment" /></FormField>
          <FormField label="Vehicle no."><Input value={extra.vehicleNo} maxLength={50} onChange={setX('vehicleNo')} placeholder="GJ-01-AA-1234" /></FormField>
          <FormField label="Transport name" hint="Who takes it"><Input value={extra.transportName} maxLength={100} onChange={setX('transportName')} /></FormField>
          <FormField label="Transport" hint="e.g. Activa, tempo"><Input value={extra.transporter} maxLength={255} onChange={setX('transporter')} /></FormField>
          <FormField label="Loading name"><Input value={extra.loadingName} maxLength={100} onChange={setX('loadingName')} /></FormField>
          <FormField label="Time"><Input type="time" value={extra.loadingTime} onChange={setX('loadingTime')} /></FormField>
          <FormField label="Transporter ID" hint="GSTIN / TRANSIN"><Input value={extra.transporterId} maxLength={15} onChange={setX('transporterId')} className="font-mono uppercase" /></FormField>
          <FormField label="LR no."><Input value={extra.lrNo} maxLength={100} onChange={setX('lrNo')} /></FormField>
          <FormField label="Distance (km)" hint="For the e-way bill"><Input type="number" min={0} max={4000} value={extra.distanceKm} onChange={setX('distanceKm')} /></FormField>
          <FormField label="Notes"><Input value={extra.notes} maxLength={2000} onChange={setX('notes')} /></FormField>
        </div>
        <FormField label="Pieces to send" required>
          <PiecePicker pieces={pieces.data} isLoading={pieces.isLoading} allowed={['READY', 'REWORK']} selected={picked} onChange={setPicked}
            emptyText="No piece is ready to send yet — pieces become ready when they are OK at the previous operation." />
        </FormField>
      </div>
      )}
    </Modal>
  )
}

type Verdict = 'OK' | 'REJECTED'

export function ReceiveFromVendorDialog({ task, onClose }: { task: TaskSummary | null; onClose: () => void }) {
  const refresh = useRefreshProduction()
  const pieces = useTaskPieces(task?.id)
  const [verdict, setVerdict] = useState<Map<string, Verdict>>(new Map())
  const [reason, setReason] = useState('')
  useEffect(() => { setVerdict(new Map()); setReason('') }, [task])

  const atVendor = (pieces.data ?? []).filter((p) => p.state === 'AT_VENDOR')
  const okIds = [...verdict].filter(([, v]) => v === 'OK').map(([id]) => id)
  const rejIds = [...verdict].filter(([, v]) => v === 'REJECTED').map(([id]) => id)
  /** Tap: not received → OK → rejected → not received */
  const cycle = (id: string) => {
    const next = new Map(verdict)
    const v = next.get(id)
    if (!v) next.set(id, 'OK'); else if (v === 'OK') next.set(id, 'REJECTED'); else next.delete(id)
    setVerdict(next)
  }
  const all = (v: Verdict | null) => setVerdict(v ? new Map(atVendor.map((p) => [p.id, v])) : new Map())

  const receive = useMutation({
    mutationFn: () => productionApi.receiveTaskFromVendor(task!.id, { okPieceIds: okIds, rejectedPieceIds: rejIds, reason: reason.trim() || undefined }),
    onSuccess: (r: { ok?: number; rejected?: number; ncrNo?: string | null; done?: boolean }) => {
      toast({
        title: `Received: ${r?.ok ?? okIds.length} OK, ${r?.rejected ?? rejIds.length} rejected`,
        description: [r?.ncrNo ? `NCR ${r.ncrNo} raised` : '', r?.done ? `${task?.taskNo} is done` : ''].filter(Boolean).join(' · ') || undefined,
      })
      refresh()
      onClose()
    },
    onError: (e) => toast({ title: 'Could not record the receipt', description: errMsg(e), variant: 'destructive' }),
  })

  return (
    <Modal open={!!task} onOpenChange={(o) => { if (!o) onClose() }} size="lg" title={`Receive from vendor — ${task?.taskNo ?? ''}`}
      description={task?.vendor?.name ? `Pieces at ${task.vendor.name}. Tap a piece: OK → Rejected → not received.` : 'Tap a piece: OK → Rejected → not received.'}
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={() => receive.mutate()} disabled={receive.isPending || (!okIds.length && !rejIds.length) || (rejIds.length > 0 && !reason.trim())}>
          {receive.isPending ? 'Saving…' : `Receive ${okIds.length + rejIds.length || ''} pcs`}
        </Button>
      </>}>
      <div className="space-y-4">
        {pieces.isLoading ? <MachineLoader label="Loading vendor pieces..." size="sm" /> : atVendor.length === 0 ? (
          <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">No piece of this task is at the vendor.</p>
        ) : (<>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => all('OK')}>All OK ({atVendor.length})</Button>
            <Button size="sm" variant="outline" onClick={() => all('REJECTED')}>All rejected</Button>
            <Button size="sm" variant="outline" onClick={() => all(null)} disabled={!verdict.size}>Clear</Button>
            <span className="ml-auto text-sm"><b className="text-green-700">{okIds.length}</b> OK · <b className="text-red-600">{rejIds.length}</b> rejected</span>
          </div>
          <div className="grid max-h-64 grid-cols-6 gap-1.5 overflow-y-auto rounded-md border p-2 sm:grid-cols-8 md:grid-cols-10">
            {atVendor.map((p) => {
              const v = verdict.get(p.id)
              return (
                <button key={p.id} type="button" onClick={() => cycle(p.id)} title={p.serialNo}
                  className={cn('h-9 rounded border text-xs font-semibold tabular-nums',
                    v === 'OK' ? 'border-green-500 bg-green-500 text-white' : v === 'REJECTED' ? 'border-red-500 bg-red-500 text-white' : 'border-purple-200 bg-purple-50 text-purple-700')}>
                  {p.pieceNo}{v === 'OK' ? ' ✓' : v === 'REJECTED' ? ' ✗' : ''}
                </button>
              )
            })}
          </div>
        </>)}
        {rejIds.length > 0 && (
          <FormField label="Reject reason" required hint="An NCR is raised for the rejected pieces.">
            <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={100} placeholder="e.g. plating peel-off, wrong hardness" />
          </FormField>
        )}
      </div>
    </Modal>
  )
}
