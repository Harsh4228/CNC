import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Wand2 } from 'lucide-react'
import { FormPage } from '@/components/shared/FormPage'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from '@/components/ui/use-toast'
import { masterApi, qualityApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { confirmAction } from '@/lib/confirmAction'
import { todayISO } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

const OBS = 8
const EMPTY_MACHINE_PARAM = { seqNo: 1, tooling: '', rpm: '', feed: '', coolantRatio: '', checkPressure: '', remarks: '' }
const EMPTY_PRODUCT_PARAM = { seqNo: 1, productCharacteristic: '', productSpecification: '', toleranceUpperMm: '', toleranceLowerMm: '', instrument: '', observations: Array(OBS).fill('') }

function defaultMachineParams(n = 5) {
  return Array.from({ length: n }, (_, i) => ({ ...EMPTY_MACHINE_PARAM, seqNo: i + 1 }))
}
function defaultProductParams(n = 5) {
  return Array.from({ length: n }, (_, i) => ({ ...EMPTY_PRODUCT_PARAM, seqNo: i + 1, observations: Array(OBS).fill('') }))
}

const blankForm = () => ({
  itemCode: '', itemName: '', partNo: '', material: '', heatNo: '', lotNo: '',
  remarks: '', date: todayISO(),
  // Links set by the prefill (not typed)
  itemId: '', routingOperationId: '', jobCardId: '', operationId: '', machineId: '', operatorId: '',
})

/** Observation within the limits? null when it cannot be judged */
const judge = (v: string | number | null | undefined, upper: string | number | null | undefined, lower: string | number | null | undefined) => {
  if (v === '' || v == null || !Number.isFinite(Number(v))) return null
  const u = upper === '' || upper == null ? null : Number(upper)
  const l = lower === '' || lower == null ? null : Number(lower)
  if (u == null && l == null) return null
  return (u == null || Number(v) <= u + 1e-9) && (l == null || Number(v) >= l - 1e-9) ? 'OK' : 'NG'
}

type Prefill = {
  header: Record<string, string | null>
  context: { step: string; machineType: string | null; machine: string | null; operator: string | null; jobCard: string | null; source: string }
  machineParams: any[]
  productParams: any[]
  warnings: string[]
}

/**
 * New setting approval report (F-QA-11). Opened prefilled with ?routingOperationId= (item Routing tab) or
 * ?jobCardId= (job card); the list page forwards those links here.
 */
export default function SettingApprovalForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const [activeTab, setActiveTab] = useState('header')

  // Form state
  const [form, setForm] = useState(blankForm)
  const [machineParams, setMachineParams] = useState(defaultMachineParams())
  const [productParams, setProductParams] = useState(defaultProductParams())
  const [prefillInfo, setPrefillInfo] = useState<Pick<Prefill, 'context' | 'warnings'> | null>(null)
  // "Fill from routing" pickers
  const [pickItemId, setPickItemId] = useState('')
  const [pickStepId, setPickStepId] = useState('')

  const { data: steps = [], isLoading: stepsLoading } = useQuery({
    queryKey: ['setting-approval-steps', pickItemId],
    queryFn: () => masterApi.getItemRouting(pickItemId),
    enabled: !!pickItemId,
    select: (r: any) => (r?.operations ?? []) as any[],
  })

  const applyPrefill = (p: Prefill) => {
    const h = Object.fromEntries(Object.entries(p.header).map(([k, v]) => [k, v ?? '']))
    setForm(f => ({ ...blankForm(), date: f.date, remarks: f.remarks, heatNo: f.heatNo, ...h }))
    setMachineParams(p.machineParams.length ? p.machineParams.map(m => ({ ...EMPTY_MACHINE_PARAM, ...m })) : defaultMachineParams())
    setProductParams(p.productParams.length
      ? p.productParams.map(r => ({
        ...r,
        toleranceUpperMm: r.toleranceUpperMm ?? '',
        toleranceLowerMm: r.toleranceLowerMm ?? '',
        observations: Array(OBS).fill(''),
      }))
      : defaultProductParams())
    setPrefillInfo({ context: p.context, warnings: p.warnings })
    if (p.header.itemId) setPickItemId(p.header.itemId)
    if (p.header.routingOperationId) setPickStepId(p.header.routingOperationId)
  }

  const prefillMutation = useMutation({
    mutationFn: (params: { routingOperationId?: string; jobCardId?: string }) => qualityApi.getSettingApprovalPrefill(params),
    onSuccess: (p: Prefill) => {
      applyPrefill(p)
      setActiveTab('product')
      toast({ title: 'Filled from the routing', description: `${p.context.step}: ${p.machineParams.length} machine setting row(s), ${p.productParams.length} characteristic(s). Record the observations.` })
    },
    onError: (e: any) => toast({ title: 'Could not fill the report', description: e?.response?.data?.message ?? e?.message, variant: 'destructive' }),
  })
  // Opened from the item's Routing tab (?routingOperationId=) or a job card (?jobCardId=)
  useEffect(() => {
    const routingOperationId = searchParams.get('routingOperationId') ?? undefined
    const jobCardId = searchParams.get('jobCardId') ?? undefined
    if (!routingOperationId && !jobCardId) return
    setForm(blankForm())
    prefillMutation.mutate({ routingOperationId, jobCardId })
    setSearchParams({}, { replace: true })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const hasRows = productParams.some(p => p.productCharacteristic || p.observations.some((o: string) => o !== ''))
    || machineParams.some(m => m.tooling || m.rpm || m.feed)
  const fillFromStep = async () => {
    if (!pickStepId) return
    if (hasRows && !await confirmAction('Replace the machine settings and characteristics with the ones of this routing step? Observations typed so far are cleared.')) return
    prefillMutation.mutate({ routingOperationId: pickStepId })
  }
  const createMutation = useMutation({
    mutationFn: () => qualityApi.createSettingApproval({
      ...form,
      machineParams: machineParams.map((p) => ({
        ...p,
        seqNo: Number(p.seqNo),
      })),
      productParams: productParams.map((p) => ({
        ...p,
        seqNo: Number(p.seqNo),
        toleranceUpperMm: p.toleranceUpperMm !== '' ? Number(p.toleranceUpperMm) : undefined,
        toleranceLowerMm: p.toleranceLowerMm !== '' ? Number(p.toleranceLowerMm) : undefined,
        observations: p.observations.map((v: string) => (v !== '' ? Number(v) : null)),
      })),
    }),
    onSuccess: (sa: { id?: string; approvalNo?: string }) => {
      toast({ title: 'Setting Approval created', description: sa?.approvalNo })
      qc.invalidateQueries({ queryKey: ['setting-approvals'] })
      // Back to the list, which opens the new report (the popup showed it right after saving)
      navigate('/quality/setting-approval', { state: sa?.id ? { openId: sa.id } : undefined })
    },
    onError: (e: unknown) => toast({ title: 'Error', description: apiMessage(e), variant: 'destructive' }),
  })

  function updateMachineParam(idx: number, field: string, val: string) {
    setMachineParams((prev) => prev.map((p, i) => i === idx ? { ...p, [field]: val } : p))
  }
  function updateProductParam(idx: number, field: string, val: string) {
    setProductParams((prev) => prev.map((p, i) => i === idx ? { ...p, [field]: val } : p))
  }
  function updateObservation(paramIdx: number, obsIdx: number, val: string) {
    setProductParams((prev) => prev.map((p, i) => {
      if (i !== paramIdx) return p
      const obs = [...p.observations]
      obs[obsIdx] = val
      return { ...p, observations: obs }
    }))
  }
  return (
    <FormPage
      title="New Setting Approval Report"
      description="First-off and setting approval workflow — Form F-QA-11"
      breadcrumbs={[{ label: 'Quality' }, { label: 'Setting Approval', href: '/quality/setting-approval' }, { label: 'New' }]}
      backTo="/quality/setting-approval"
      onSubmit={(e) => { e.preventDefault(); createMutation.mutate() }}
      saving={createMutation.isPending}
      submitLabel="Create"
    >
      {/* Fill from the item's routing step */}
      <div className="mb-4 space-y-2 rounded-md border border-indigo-200 bg-indigo-50/50 p-3">
        <p className="flex items-center gap-1 text-xs font-medium text-indigo-900"><Wand2 className="h-3.5 w-3.5" />Fill from the item's routing step</p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[220px] flex-1">
            <ItemCombobox addNew value={pickItemId} onChange={(v: string) => { setPickItemId(v); setPickStepId('') }} placeholder="Item…" />
          </div>
          <select value={pickStepId} onChange={e => setPickStepId(e.target.value)} disabled={!pickItemId || stepsLoading}
            className="h-9 min-w-[200px] rounded-md border bg-background px-2 text-sm">
            <option value="">{!pickItemId ? 'Choose the item first' : stepsLoading ? 'Loading steps…' : steps.length ? '— operation —' : 'No routing steps'}</option>
            {steps.map((s: any) => <option key={s.id} value={s.id}>Op {s.sequence} — {s.operation?.name ?? 'Operation'}{s.machineType ? ` (${s.machineType})` : ''}</option>)}
          </select>
          <Button type="button" size="sm" onClick={fillFromStep} disabled={!pickStepId || prefillMutation.isPending}>
            {prefillMutation.isPending ? 'Filling…' : 'Fill'}
          </Button>
        </div>
        {prefillInfo && (
          <div className="space-y-0.5 text-xs">
            <p className="text-indigo-900">
              <b>{prefillInfo.context.step}</b>
              {prefillInfo.context.machine ? ` · machine ${prefillInfo.context.machine}` : prefillInfo.context.machineType ? ` · ${prefillInfo.context.machineType}` : ''}
              {prefillInfo.context.operator ? ` · operator ${prefillInfo.context.operator}` : ''}
              {prefillInfo.context.jobCard ? ` · job card ${prefillInfo.context.jobCard}` : ''}
            </p>
            {prefillInfo.warnings.map((w, i) => <p key={i} className="flex items-start gap-1 text-amber-800"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{w}</p>)}
          </div>
        )}
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList>
          <TabsTrigger value="header">Header</TabsTrigger>
          <TabsTrigger value="machine">Machine Settings</TabsTrigger>
          <TabsTrigger value="product">Product Characteristics</TabsTrigger>
        </TabsList>

        <TabsContent value="header">
          <div className="grid grid-cols-1 gap-3 text-sm md:grid-cols-2">
            {[
              { label: 'Item Code', key: 'itemCode' }, { label: 'Item Name', key: 'itemName' },
              { label: 'Part No', key: 'partNo' }, { label: 'Material', key: 'material' },
              { label: 'Heat No', key: 'heatNo' }, { label: 'Batch No', key: 'lotNo' },
            ].map(({ label, key }) => (
              <div key={key} className="space-y-1">
                <Label>{label}</Label>
                <Input value={(form as any)[key]} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} />
              </div>
            ))}
            <div className="space-y-1">
              <Label>Date</Label>
              <DateInput value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} />
            </div>
            <div className="space-y-1 md:col-span-2">
              <Label>Remarks</Label>
              <Input value={form.remarks} onChange={(e) => setForm((f) => ({ ...f, remarks: e.target.value }))} />
            </div>
          </div>
        </TabsContent>

        <TabsContent value="machine">
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-muted">
                  <th className="border px-2 py-1">Seq</th>
                  <th className="border px-2 py-1">Tooling</th>
                  <th className="border px-2 py-1">RPM</th>
                  <th className="border px-2 py-1">Feed</th>
                  <th className="border px-2 py-1">Coolant</th>
                  <th className="border px-2 py-1">Check Pressure</th>
                  <th className="border px-2 py-1">Remarks</th>
                </tr>
              </thead>
              <tbody>
                {machineParams.map((p, i) => (
                  <tr key={i} className="border-b">
                    <td className="border px-1 py-0.5 text-center text-muted-foreground">{p.seqNo}</td>
                    {(['tooling', 'rpm', 'feed', 'coolantRatio', 'checkPressure', 'remarks'] as const).map((f) => (
                      <td key={f} className="border px-1 py-0.5">
                        <Input
                          value={(p as any)[f]}
                          onChange={(e) => updateMachineParam(i, f, e.target.value)}
                          className={`h-6 text-xs border-0 shadow-none px-1 ${f === 'tooling' ? 'min-w-[220px]' : ''}`}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setMachineParams((p) => [...p, { ...EMPTY_MACHINE_PARAM, seqNo: p.length + 1 }])}>
              + Add Row
            </Button>
          </div>
        </TabsContent>

        <TabsContent value="product">
          <p className="mb-2 text-xs text-muted-foreground">Enter up to {OBS} observations per characteristic; green = within the limits, red = outside.</p>
          <div className="overflow-x-auto">
            <table className="text-xs border-collapse min-w-max">
              <thead>
                <tr className="bg-muted">
                  <th className="border px-2 py-1">Seq</th>
                  <th className="border px-2 py-1">Characteristic</th>
                  <th className="border px-2 py-1">Specification</th>
                  <th className="border px-2 py-1">Upper limit</th>
                  <th className="border px-2 py-1">Lower limit</th>
                  <th className="border px-2 py-1">Instrument</th>
                  {Array.from({ length: OBS }, (_, j) => (
                    <th key={j} className="border px-2 py-1">Obs {j + 1}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {productParams.map((p, i) => (
                  <tr key={i} className="border-b">
                    <td className="border px-1 py-0.5 text-center text-muted-foreground">{p.seqNo}</td>
                    {(['productCharacteristic', 'productSpecification', 'toleranceUpperMm', 'toleranceLowerMm', 'instrument'] as const).map((f) => (
                      <td key={f} className="border px-1 py-0.5">
                        <Input
                          value={(p as any)[f]}
                          onChange={(e) => updateProductParam(i, f, e.target.value)}
                          className={`h-6 text-xs border-0 shadow-none px-1 ${f === 'productCharacteristic' ? 'w-48' : f === 'toleranceUpperMm' || f === 'toleranceLowerMm' ? 'w-20' : 'w-32'}`}
                        />
                      </td>
                    ))}
                    {Array.from({ length: OBS }, (_, j) => {
                      const verdict = judge(p.observations[j], p.toleranceUpperMm, p.toleranceLowerMm)
                      return (
                        <td key={j} className={`border px-1 py-0.5 ${verdict === 'OK' ? 'bg-green-50' : verdict === 'NG' ? 'bg-red-100' : ''}`}>
                          <Input
                            value={p.observations[j]}
                            onChange={(e) => updateObservation(i, j, e.target.value)}
                            className={`h-6 w-14 border-0 bg-transparent px-1 text-xs shadow-none ${verdict === 'NG' ? 'font-bold text-red-700' : verdict === 'OK' ? 'text-green-800' : ''}`}
                          />
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setProductParams((p) => [...p, { ...EMPTY_PRODUCT_PARAM, seqNo: p.length + 1, observations: Array(OBS).fill('') }])}>
              + Add Row
            </Button>
          </div>
        </TabsContent>
      </Tabs>

    </FormPage>
  )
}
