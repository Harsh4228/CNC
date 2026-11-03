import { DataTable } from '@/components/shared/DataTable'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Search, Upload, Download, FileSpreadsheet, CheckCircle2, XCircle, AlertTriangle, Fingerprint } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { FormField } from '@/components/shared/FormField'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { qualityApi, productionApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { formatDateTime } from '@/lib/utils'
import type { LotOption, MeasurementUploadResult, PieceHistory, PieceSearchHit } from '@/types'

const ACTIVITY_LABEL: Record<string, string> = {
  SETUP: 'Setup', FIRST_PIECE: 'First piece', LOADING: 'Loading', CYCLE: 'Cycle', UNLOADING: 'Unloading',
  INSPECTION: 'Inspection', DEBURRING: 'Deburring', TOOL_CHANGE: 'Tool change', WAITING: 'Waiting', OTHER: 'Other',
}
const errMsg = (e: any) => e?.response?.data?.message || 'Something went wrong'
const statusVariant = (s: string | null) =>
  s === 'OK' ? 'success' : s === 'REJECTED' || s === 'NG' ? 'error' : s === 'REWORK' ? 'warning' : s === 'IN_PROCESS' ? 'info' : 'outline'

/**
 * Quality → Piece Records. Every piece has a serial (lot no. + piece no.). Find one to see its whole life —
 * material lot, every operation with operator, machine and times, and its measurements — or upload an
 * inspection report for a lot: rows are matched to pieces, columns to the drawing's balloon numbers.
 */
export default function PieceRecords() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') ?? 'find'
  return (
    <div className="space-y-6">
      <PageHeader
        title="Piece Records"
        description="Trace any piece by its serial number, and record inspection results piece by piece."
        breadcrumbs={[{ label: 'Quality' }, { label: 'Piece Records' }]}
      />
      <Tabs value={tab} onValueChange={(t) => setParams(t === 'find' ? {} : { tab: t })}>
        <TabsList>
          <TabsTrigger value="find"><Fingerprint className="mr-2 h-4 w-4" />Find a piece</TabsTrigger>
          <TabsTrigger value="upload"><Upload className="mr-2 h-4 w-4" />Upload inspection report</TabsTrigger>
        </TabsList>
        <TabsContent value="find" className="mt-4"><FindPiece /></TabsContent>
        <TabsContent value="upload" className="mt-4"><UploadReport /></TabsContent>
      </Tabs>
    </div>
  )
}

// ── Find a piece ─────────────────────────────────────────────────────────────

function FindPiece() {
  const [params, setParams] = useSearchParams()
  const [term, setTerm] = useState(params.get('serial') ?? '')
  const serial = params.get('serial')
  const { data: hits = [] } = useQuery<PieceSearchHit[]>({
    queryKey: ['piece-search', term],
    queryFn: () => qualityApi.searchPieces(term),
    enabled: term.trim().length >= 3 && term !== serial,
  })
  const { data: history, error, isFetching } = useQuery<PieceHistory>({
    queryKey: ['piece-history', serial],
    queryFn: () => qualityApi.pieceHistory(serial!),
    enabled: !!serial,
    retry: false,
  })
  const open = (s: string) => { setTerm(s); setParams({ serial: s }) }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="pt-6">
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (term.trim()) open(term.trim().toUpperCase()) }}>
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-9 font-mono" placeholder="Serial number, e.g. PL-26-00007-009" value={term} onChange={(e) => setTerm(e.target.value)} />
            </div>
            <Button type="submit">Find</Button>
          </form>
          {hits.length > 0 && term !== serial && (
            <ul className="mt-2 divide-y rounded-md border">
              {hits.map((h) => (
                <li key={h.id}>
                  <button type="button" className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-accent" onClick={() => open(h.serialNo)}>
                    <span className="font-mono">{h.serialNo}</span>
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      {h.itemCode}<Badge variant={statusVariant(h.status) as any}>{h.status.replace('_', ' ')}</Badge>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {serial && isFetching && !history && <MachineLoader label="Loading piece history..." />}
      {serial && error && <p className="text-sm text-destructive">{errMsg(error)}</p>}
      {history && <PieceView h={history} />}
    </div>
  )
}

function PieceView({ h }: { h: PieceHistory }) {
  const p = h.piece
  const ng = h.measurements.filter((m) => m.result === 'NG').length
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="font-mono text-2xl">{p.serialNo}</CardTitle>
              <CardDescription>{p.itemName} · <span className="font-mono">{p.itemCode}</span>{p.drawingNo ? ` · drawing ${p.drawingNo}` : ''}</CardDescription>
            </div>
            <div className="flex gap-2">
              <Badge variant={statusVariant(p.status) as any}>{p.status.replace('_', ' ')}</Badge>
              {p.inspectionResult && <Badge variant={statusVariant(p.inspectionResult) as any}>Inspection {p.inspectionResult}</Badge>}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
            <Info label="Lot" value={<span className="font-mono">{p.lotNo}</span>} />
            <Info label="Piece" value={`${p.pieceNo} of ${p.lotQty}`} />
            <Info label="Work order" value={p.woId
              ? <Link to={`/production/work-orders/${p.woId}`} className="font-mono text-primary hover:underline">{p.woNo}</Link>
              : <span className="font-mono">{p.woNo}</span>} />
            <Info label="Material lot / heat" value={p.materialLotNo ? <span className="font-mono">{p.materialLotNo}{p.supplierLotNo ? ` (${p.supplierLotNo})` : ''}</span> : 'Not recorded'} />
            {p.rejectReason && <Info label="Reject reason" value={p.rejectReason.replace(/_/g, ' ')} />}
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Route through the shop</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <DataTable<NonNullable<NonNullable<typeof h>['operations']>[number], unknown> tableId="pages-quality-piece-records-detail-h-operations" data={h.operations ?? []} columns={[
              {
                  id: 'sequence', header: "Step", accessorFn: (o, index) => o?.sequence, cell: ({ row: tableRow }) => {
                      const o = tableRow.original;
                      return <div className="py-2">{o.sequence}</div>;
                  }
              },
              {
                  id: 'jobCardId', header: "Operation", accessorFn: (o, index) => [o?.operationName ?? `Op ${o?.sequence}`, o?.jcNo, o?.isExternal ? ' · outsourced' : '']?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row: tableRow }) => {
                      const o = tableRow.original;
                      return <div className="py-2">{o.jobCardId
                              ? <Link to={`/production/job-cards/${o.jobCardId}`} className="text-primary hover:underline">{o.operationName ?? `Op ${o.sequence}`}</Link>
                              : o.operationName}<span className="block font-mono text-xs text-muted-foreground">{o.jcNo}{o.isExternal ? ' · outsourced' : ''}</span></div>;
                  }
              },
              {
                  id: 'status', header: "Result", accessorFn: (o, index) => [o?.status, o?.rejectReason]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row: tableRow }) => {
                      const o = tableRow.original;
                      return <div className="py-2">{o.status ? <Badge variant={statusVariant(o.status) as any}>{o.status.replace('_', ' ')}</Badge> : <span className="text-muted-foreground">—</span>}{o.rejectReason && <span className="block text-xs text-destructive">{o.rejectReason.replace(/_/g, ' ')}</span>}</div>;
                  }
              },
              {
                  id: 'operatorName', header: "Operator · machine", accessorFn: (o, index) => [o?.operatorName, o?.machineName]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row: tableRow }) => {
                      const o = tableRow.original;
                      return <div className="py-2">{o.operatorName ?? '—'}<span className="block text-xs text-muted-foreground">{o.machineName ?? ''}</span></div>;
                  }
              },
              {
                  id: 'completedAt', header: "Finished", accessorFn: (o, index) => o?.completedAt, meta: { filterType: 'date' }, cell: ({ row: tableRow }) => {
                      const o = tableRow.original;
                      return <div className="py-2 text-xs">{o.completedAt ? formatDateTime(o.completedAt) : '—'}</div>;
                  }
              },
              {
                  id: 'minutesByActivity', header: "Time on this piece", accessorFn: (o) => o?.minutesByActivity, meta: { filterType: 'date' }, cell: ({ row: tableRow }) => {
                      const o = tableRow.original;
                      return <div className="py-2 text-xs">{Object.keys(o.minutesByActivity).length
                              ? Object.entries(o.minutesByActivity).map(([a, m]) => <span key={a} className="mr-2 inline-block">{ACTIVITY_LABEL[a] ?? a} {m} min</span>)
                              : '—'}</div>;
                  }
              }
          ]} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Measurements</CardTitle>
          <CardDescription>{h.measurements.length ? `${h.measurements.length} values · ${ng} not OK` : 'No inspection results recorded for this piece yet.'}</CardDescription>
        </CardHeader>
        {h.measurements.length > 0 && (
          <CardContent className="overflow-x-auto">
            <DataTable<NonNullable<NonNullable<typeof h>['measurements']>[number], unknown> tableId="pages-quality-piece-records-detail-2" data={h.measurements ?? []} columns={[
                {
                    id: 'balloonNo', header: "Balloon", accessorFn: (m, index) => m?.balloonNo, cell: ({ row }) => {
                        const m = row.original;
                        return <div className="py-1.5 font-mono">{m.balloonNo ?? '—'}</div>;
                    }
                },
                {
                    id: 'characteristic', header: "Characteristic", accessorFn: (m, index) => m?.characteristic, cell: ({ row }) => {
                        const m = row.original;
                        return <div className="py-1.5">{m.characteristic}</div>;
                    }
                },
                {
                    id: 'lowerLimit', header: "Limits", accessorFn: (m, index) => `${m?.lowerLimit ?? '−∞'} – ${m?.upperLimit ?? '∞'}`, cell: ({ row }) => {
                        const m = row.original;
                        return <div className="py-1.5 text-xs">{m.lowerLimit !== null || m.upperLimit !== null ? `${m.lowerLimit ?? '−∞'} – ${m.upperLimit ?? '∞'}` : m.nominal ?? '—'}{m.unit ?? ''}</div>;
                    }, meta: { filterType: 'number' }
                },
                {
                    id: 'measured', header: "Measured", accessorFn: (m, index) => m?.measured ?? m?.measuredText, cell: ({ row }) => {
                        const m = row.original;
                        return <div className="py-1.5 text-right font-mono">{m.measured ?? m.measuredText ?? '—'}</div>;
                    }, meta: { filterType: 'number' }
                },
                {
                    id: 'result', header: "Result", accessorFn: (m, index) => m?.result, cell: ({ row }) => {
                        const m = row.original;
                        return <div className="py-1.5">{m.result ? <Badge variant={statusVariant(m.result) as any}>{m.result}</Badge> : '—'}</div>;
                    }
                },
                {
                    id: 'measuredAt', header: "Recorded", accessorFn: (m, index) => m?.measuredAt, cell: ({ row }) => {
                        const m = row.original;
                        return <div className="py-1.5 text-xs text-muted-foreground">{formatDateTime(m.measuredAt)}· {m.source === 'UPLOAD' ? 'report' : 'typed'}</div>;
                    }, meta: { filterType: 'date' }
                }
            ]} />
          </CardContent>
        )}
      </Card>
    </div>
  )
}

function Info({ label, value }: { label: string; value: React.ReactNode }) {
 ; return <div><dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-medium">{value}</dd></div>
}

// ── Upload an inspection report ─────────────────────────────────────────────

function UploadReport() {
  const { can } = usePermissions()
  const mayUpload = can('quality.edit')
  const [lotSearch, setLotSearch] = useState('')
  const { data: lots = [] } = useQuery<LotOption[]>({ queryKey: ['lot-options', lotSearch], queryFn: () => qualityApi.searchLots(lotSearch || undefined) })
  const [lotId, setLotId] = useState('')
  const lot = lots.find((l) => l.id === lotId)
  const { data: jobCards } = useQuery({
    queryKey: ['wo-job-cards', lot?.woId],
    queryFn: () => productionApi.getWorkOrderJobCards(lot!.woId),
    enabled: !!lot,
  })
  const ops: any[] = Array.isArray(jobCards) ? jobCards : (jobCards as any)?.items ?? []
  const [jobCardId, setJobCardId] = useState('none')
  const [inspectionType, setInspectionType] = useState<'FINAL' | 'PATROL' | 'FIRST_PIECE'>('FINAL')
  const [file, setFile] = useState<File | null>(null)
  const [result, setResult] = useState<MeasurementUploadResult | null>(null)
  useEffect(() => { setJobCardId('none'); setResult(null) }, [lotId])

  const download = async () => {
    try {
      const blob = await qualityApi.measurementTemplate(lotId)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${lot?.lotNo ?? 'lot'}-inspection.xlsx`
      a.click()
      URL.revokeObjectURL(url)
    } catch (e) { toast({ title: 'Cannot create the template', description: errMsg(e), variant: 'destructive' }) }
  }

  const upload = useMutation({
    mutationFn: () => {
      const fd = new FormData()
      fd.append('file', file!)
      fd.append('lotId', lotId)
      if (jobCardId !== 'none') fd.append('jobCardId', jobCardId)
      fd.append('inspectionType', inspectionType)
      return qualityApi.uploadMeasurements(fd)
    },
    onSuccess: (r) => {
      setResult(r)
      toast({ title: `${r.values} values recorded on ${r.pieces} pieces`, description: r.ng ? `${r.ng} not OK` : 'All within limits' })
    },
    onError: (e) => toast({ title: 'Upload failed', description: errMsg(e), variant: 'destructive' }),
  })

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><FileSpreadsheet className="h-5 w-5" />Inspection report</CardTitle>
          <CardDescription>
            One row per piece (lot no. + piece no., or the serial), one column per characteristic. Column headers that start with the
            drawing's balloon number (e.g. "3 | Ø25 OD") are matched to that dimension and judged against its limits.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <FormField label="Lot">
            <Input placeholder="Search lot, work order or item…" value={lotSearch} onChange={(e) => setLotSearch(e.target.value)} className="mb-2" />
            <Select value={lotId} onValueChange={setLotId}>
              <SelectTrigger><SelectValue placeholder="Pick the lot" /></SelectTrigger>
              <SelectContent>
                {lots.map((l) => (
                  <SelectItem key={l.id} value={l.id}><span className="font-mono">{l.lotNo}</span> · {l.itemCode} · {l.qty} pcs · {l.woNo}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <Button variant="outline" disabled={!lotId} onClick={download}>
            <Download className="mr-2 h-4 w-4" />Download template for this lot
          </Button>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Operation (optional)" hint="Links the results to the operation and creates an inspection record">
              <Select value={jobCardId} onValueChange={setJobCardId} disabled={!lot}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Not linked</SelectItem>
                  {ops.map((o: any) => <SelectItem key={o.id} value={o.id}>Step {o.sequence} · {o.operation?.name ?? o.operationName ?? o.jcNo}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Type">
              <Select value={inspectionType} onValueChange={(v) => setInspectionType(v as typeof inspectionType)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="FINAL">Final</SelectItem>
                  <SelectItem value="PATROL">In-process (patrol)</SelectItem>
                  <SelectItem value="FIRST_PIECE">First piece</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
          </div>
          <FormField label="Filled report (.xlsx or .csv)">
            <Input type="file" accept=".xlsx,.csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </FormField>
          <Button disabled={!mayUpload || !lotId || !file || upload.isPending} onClick={() => upload.mutate()}>
            <Upload className="mr-2 h-4 w-4" />{upload.isPending ? 'Uploading…' : 'Upload & match to pieces'}
          </Button>
          {!mayUpload && <p className="text-xs text-muted-foreground">Uploading needs the quality edit permission.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Result</CardTitle></CardHeader>
        <CardContent>
          {!result ? (
            <p className="text-sm text-muted-foreground">After the upload, this shows how many pieces and values were matched and which are not OK.</p>
          ) : (
            <div className="space-y-3 text-sm">
              <p className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-emerald-600" />{result.values} values on {result.pieces} pieces · {result.matchedColumns} characteristics matched</p>
              <p className="flex items-center gap-2">
                {result.ng ? <XCircle className="h-4 w-4 text-red-600" /> : <CheckCircle2 className="h-4 w-4 text-emerald-600" />}
                {result.ng ? `${result.ng} values outside the limits` : 'Every judged value is within its limits'}
              </p>
              {result.unmatchedColumns.length > 0 && (
                <p className="flex items-start gap-2 text-amber-800"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  Not matched to a drawing dimension (kept as free checks): {result.unmatchedColumns.join(', ')}</p>
              )}
              {result.unknownRows.length > 0 && (
                <p className="flex items-start gap-2 text-amber-800"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  Rows with no matching piece (skipped): {result.unknownRows.join(', ')}</p>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
