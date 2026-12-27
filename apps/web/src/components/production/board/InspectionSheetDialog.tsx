// Quality reports of a batch (print / save as PDF), laid out like the shop's paper forms:
//   - FINAL INSPECTION REPORT of the batch: every dimension of the item's drawing × every piece
//   - per setup: SETTING APPROVAL REPORT (F QA 11, first trial pieces) and INPROCESS INSPECTION REPORT PIECE WISE (F QA 13)
//   - the whole pack in one PDF (plus the saved F-QA-11 reports when filled)
// Blank to fill in by hand, or filled with the readings recorded (out of limits in red). Before release the setups
// are the item's routing steps and pieces are numbered 1…N; after release, the job cards and the piece serials.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ClipboardCheck, FileDown, FileStack, ListChecks } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { useAuth } from '@/hooks/useAuth'
import { useTenantSettings } from '@/hooks/useTenantSettings'
import { productionApi, qualityApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import {
  coverPart, firstPieces, pieceWisePart, printInNewWindow, qualityDocument, settingApprovalPart, setupApprovalPart, withLetterhead,
  type InspectionSheet, type PrintContext, type SettingApprovalDoc,
} from '@/lib/qualityDocs'

type Setup = Awaited<ReturnType<typeof productionApi.getQualitySetups>>[number]
type Report = 'final' | 'setting' | 'inprocess' | 'pack'

const errText = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? (e as Error)?.message

export function InspectionSheetDialog({ woId, open, onClose, jobCardId }: {
  woId: string | null
  open: boolean
  onClose: () => void
  /** Opened from a job card: its setup is shown first */
  jobCardId?: string | null
}) {
  const { user } = useAuth()
  const company = (useTenantSettings() as { company_name?: string }).company_name ?? ''
  const ctx: PrintContext = { company, printedBy: user?.employeeCode ?? user?.username ?? user?.name ?? '' }
  const { data: board } = useQuery({
    queryKey: ['wo-board', woId],
    queryFn: () => productionApi.getBoard(woId!),
    enabled: open && !!woId,
  })
  const { data: setups = [], isLoading } = useQuery({
    queryKey: ['wo-quality-setups', woId],
    queryFn: () => productionApi.getQualitySetups(woId!),
    enabled: open && !!woId,
  })
  const [blank, setBlank] = useState(true)
  const [count, setCount] = useState('5')
  // Final inspection report: all pieces, or only the first N
  const [finalQty, setFinalQty] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  const wo = board?.wo
  const qty = Math.round(Number(wo?.qty ?? 0))
  const released = !!board?.lots?.length
  const ordered = jobCardId ? [...setups].sort((a, b) => Number(b.jobCardId === jobCardId) - Number(a.jobCardId === jobCardId)) : setups
  const tag = blank ? ' (blank)' : ''

  const sheet = (s: Setup | null, kind: 'setting' | 'all' | 'final') =>
    productionApi.getInspectionSheet(woId!, s ?? {}, kind === 'setting' ? Number(count) : kind) as Promise<InspectionSheet>
  const finalN = Math.round(Number(finalQty)) || 0
  const finalSheet = async () => firstPieces(await sheet(null, 'final'), finalN)
  const finalLabel = finalN > 0 && finalN < qty ? `first ${finalN} of ${qty} pcs` : `${qty} pcs`

  const buildPack = async () => {
    const parts: string[] = []
    const contents: string[] = []
    const notes: string[] = []
    const tryPart = async (label: string, load: () => Promise<string>) => {
      try { parts.push(await load()); contents.push(label) } catch (e) { notes.push(`${label} left out: ${errText(e) ?? 'not ready'}`) }
    }
    for (const s of setups) {
      await tryPart(`Setup ${s.setupNo} · ${s.label} — Setting approval report (F QA 11)${tag}`, async () => setupApprovalPart(await sheet(s, 'setting'), ctx, blank))
      await tryPart(`Setup ${s.setupNo} · ${s.label} — In-process inspection piece wise (F QA 13)${tag}`, async () => pieceWisePart(await sheet(s, 'all'), ctx, blank))
    }
    await tryPart(`Final inspection report — all dimensions, ${finalLabel}${tag}`, async () => pieceWisePart(await finalSheet(), ctx, blank))
    if (!blank) {
      const savedCtx = withLetterhead(ctx, await qualityApi.getLetterhead())
      const list = await qualityApi.getSettingApprovals({ woId, pageSize: 100 }) as { items?: { id: string }[] }
      const saved = await Promise.all((list.items ?? []).map((x) => qualityApi.getSettingApproval(x.id) as Promise<SettingApprovalDoc>))
      for (const sa of saved.reverse()) {
        parts.push(settingApprovalPart(sa, false, savedCtx))
        contents.push(`Saved setting approval report ${sa.approvalNo} — ${sa.machineCode ?? sa.machineName ?? ''} · ${sa.status.replace(/_/g, ' ').toLowerCase()}`)
      }
    }
    if (!parts.length) throw new Error(notes[0] ?? 'Nothing to print yet')
    const cover = coverPart(company, { woNo: wo!.woNo, item: `${wo!.item?.code ?? ''} — ${wo!.item?.name ?? ''}`, qty, lotNo: board!.lots?.[0]?.lotNo, status: wo!.status }, contents, notes)
    return qualityDocument(`${wo!.woNo} — quality documents${tag}`, [cover, ...parts])
  }

  const print = async (report: Report, s: Setup | null = null) => {
    const key = `${report}-${s?.setupNo ?? ''}`
    setBusy(key)
    try {
      const ok = await printInNewWindow(async () => {
        if (report === 'pack') return buildPack()
        if (report === 'final') return qualityDocument(`${wo?.woNo ?? ''} — Final inspection${tag}`, [pieceWisePart(await finalSheet(), ctx, blank)])
        if (report === 'setting') return qualityDocument(`${wo?.woNo ?? ''} setup ${s!.setupNo} — Setting approval${tag}`, [setupApprovalPart(await sheet(s, 'setting'), ctx, blank)])
        return qualityDocument(`${wo?.woNo ?? ''} setup ${s!.setupNo} — In-process inspection${tag}`, [pieceWisePart(await sheet(s, 'all'), ctx, blank)])
      })
      if (!ok) toast({ title: 'Allow pop-ups to print the reports', variant: 'destructive' })
    } catch (e) {
      toast({ title: 'Report not ready', description: errText(e), variant: 'destructive' })
    } finally {
      setBusy(null)
    }
  }

  const btn = (report: Report, label: string, s: Setup | null = null, primary = false) => {
    const key = `${report}-${s?.setupNo ?? ''}`
    return (
      <Button type="button" size="sm" variant={primary ? 'default' : 'outline'} disabled={!!busy} onClick={() => { void print(report, s) }}>
        <FileDown className="mr-1.5 h-3.5 w-3.5" />{busy === key ? 'Preparing…' : label}
      </Button>
    )
  }

  return (
    <Modal
      open={open}
      onOpenChange={(o) => { if (!o) onClose() }}
      title="Quality reports"
      description={wo ? `${wo.woNo} · ${wo.item?.code ?? ''} ${wo.item?.name ?? ''} · ${qty} pieces${board?.lots?.[0]?.lotNo ? ` · lot ${board.lots[0].lotNo}` : ''}` : undefined}
      size="lg"
      footer={<>
        <Button variant="outline" onClick={onClose}>Close</Button>
        <Button onClick={() => { void print('pack') }} disabled={!!busy || !board}>
          <FileStack className="mr-2 h-4 w-4" />{busy === 'pack-' ? 'Preparing…' : `All reports in one PDF${tag}`}
        </Button>
      </>}
    >
      {isLoading || !board ? <MachineLoader label="Loading setups..." size="sm" /> : (
        <div className="space-y-4">
          {/* Blank / filled */}
          <div className="grid grid-cols-2 gap-2">
            {([[true, 'Blank', 'Empty forms to fill in by hand'], [false, 'Filled', 'With the readings recorded so far']] as const).map(([v, l, d]) => (
              <button key={l} type="button" aria-pressed={blank === v} onClick={() => setBlank(v)}
                className={cn('rounded-lg border p-3 text-left text-sm', blank === v ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:bg-muted/60')}>
                <span className="block font-semibold">{l}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{d}</span>
              </button>
            ))}
          </div>

          {/* Final inspection: the whole batch */}
          <div className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
            <ListChecks className="h-5 w-5 shrink-0 text-primary" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">Final inspection report</p>
              <p className="text-xs text-muted-foreground">Every dimension of the item's drawing — {finalN > 0 && finalN < qty ? `the first ${finalN} of ${qty} pieces` : `all ${qty} pieces`}</p>
            </div>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">Pieces
              <Input type="number" min={1} max={qty || undefined} value={finalQty} placeholder={`all ${qty}`} onChange={(e) => setFinalQty(e.target.value)}
                className="h-8 w-24 text-right" aria-label="How many pieces on the final inspection report" />
            </label>
            {btn('final', 'Download', null, true)}
          </div>

          {/* Setups */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold">Setups {!released && <span className="font-normal text-muted-foreground">· from the item's routing (not released yet)</span>}</p>
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground" role="group" aria-label="Pieces on the setting approval">
                Setting approval pieces
                {['5', '6', '7', '8', '9', '10'].map((n) => (
                  <button key={n} type="button" aria-pressed={count === n} onClick={() => setCount(n)}
                    className={cn('h-7 w-8 rounded-md border text-xs font-semibold', count === n ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}>
                    {n}
                  </button>
                ))}
              </div>
            </div>
            {!ordered.length ? (
              <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">No in-house setup: the item has no active routing yet.</p>
            ) : ordered.map((s) => (
              <div key={`${s.jobCardId ?? s.routingOperationId}`}
                className={cn('flex flex-wrap items-center gap-3 rounded-lg border p-3', jobCardId && s.jobCardId === jobCardId && 'border-primary/50 bg-primary/5')}>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-bold">{s.setupNo}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{s.label}</p>
                  <p className="truncate text-xs text-muted-foreground">{[s.jcNo, s.machine].filter(Boolean).join(' · ') || 'No machine yet'}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {btn('setting', 'Setting approval', s)}
                  {btn('inprocess', 'In-process', s)}
                </div>
              </div>
            ))}
          </div>

          <p className="flex gap-2 rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            <ClipboardCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Characteristics and limits come from the drawing dimensions (linked to each routing step for the setup reports).
              {released ? ' Pieces carry their serial numbers.' : ' Pieces are numbered 1, 2, 3… until release.'}
              {' '}In the print window choose "Save as PDF" to download.
            </span>
          </p>
        </div>
      )}
    </Modal>
  )
}
