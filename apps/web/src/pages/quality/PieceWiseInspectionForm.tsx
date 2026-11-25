import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { keepPreviousData, useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { FormPage } from '@/components/shared/FormPage'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { qualityApi } from '@/lib/api'
import { localDate } from '@/lib/utils'
import { JobCardCombobox } from '@/components/shared/JobCardCombobox'

const INSPECTION_TYPES = ['FIRST_PIECE', 'PATROL', 'FINAL', 'INCOMING']

const EMPTY_PARAM = {
  parameterName: '',
  nominalValue: '',
  tolerancePlus: '',
  toleranceMinus: '',
  notes: '',
  readings: Array.from({ length: 10 }, (_, i) => ({ pieceNo: i + 1, actualValue: '' })),
}

/** New piece-wise inspection. (Viewing / approving one stays a dialog on the list.) */
export default function PieceWiseInspectionForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const [jobCardId, setJobCardId] = useState('')
  const [inspectionType, setInspectionType] = useState('PATROL')
  // Now, as the plant's wall clock (datetime-local shows and returns local time, not UTC)
  const [inspectedAt, setInspectedAt] = useState(() => {
    const d = new Date()
    return `${localDate(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  })
  const [notes, setNotes] = useState('')
  const [parameters, setParameters] = useState([{ ...EMPTY_PARAM }])

  // Readings are nested under their parameter; OK/NG is decided by the API on save.
  const toPayload = (list: typeof parameters) => list.map((p) => ({
    parameterName: p.parameterName,
    nominalValue: p.nominalValue,
    tolerancePlus: p.tolerancePlus,
    toleranceMinus: p.toleranceMinus,
    notes: p.notes,
    readings: p.readings.filter((r) => r.actualValue !== '').map((r) => ({ pieceNo: r.pieceNo, actualValue: r.actualValue })),
  }))

  // Live in-tolerance highlighting while typing: debounced call to the server-side evaluator.
  const [evalParams, setEvalParams] = useState<ReturnType<typeof toPayload> | null>(null)
  useEffect(() => {
    const t = setTimeout(() => setEvalParams(toPayload(parameters)), 300)
    return () => clearTimeout(t)
  }, [parameters])
  const { data: evaluation, isLoading: evaluating } = useQuery({
    queryKey: ['inspection-evaluate', evalParams],
    queryFn: () => qualityApi.evaluateInspection({ parameters: evalParams }),
    enabled: !!evalParams?.some((p) => p.readings.length > 0),
    placeholderData: keepPreviousData,
    retry: false,
  })
  const readingResult = (pi: number, pieceNo: number): 'OK' | 'NG' | null =>
    evaluation?.parameters?.[pi]?.readings?.find((r: any) => r.pieceNo === pieceNo)?.result ?? null

  const createMutation = useMutation({
    mutationFn: () => qualityApi.createInspection({
      jobCardId,
      inspectionType,
      inspectedAt,
      notes,
      parameters: toPayload(parameters.filter((p) => p.parameterName.trim() !== '')),
    }),
    onSuccess: () => {
      toast({ title: 'Inspection created' })
      qc.invalidateQueries({ queryKey: ['inspections'] })
      navigate('/quality/piece-inspection')
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  function updateParam(idx: number, field: string, val: string) {
    setParameters((prev) => prev.map((p, i) => i === idx ? { ...p, [field]: val } : p))
  }
  function updateReading(paramIdx: number, pieceIdx: number, val: string) {
    setParameters((prev) => prev.map((p, i) => {
      if (i !== paramIdx) return p
      const readings = p.readings.map((r, j) => j === pieceIdx ? { ...r, actualValue: val } : r)
      return { ...p, readings }
    }))
  }

  return (
    <FormPage
      title="New Piece-Wise Inspection"
      description="Multi-piece dimensional inspection records — Form F-QA-13"
      breadcrumbs={[{ label: 'Quality' }, { label: 'Piece-Wise Inspection', href: '/quality/piece-inspection' }, { label: 'New' }]}
      backTo="/quality/piece-inspection"
      // The popup kept its Create button disabled until a job card was chosen; here Save is blocked with a message.
      onSubmit={(e) => {
        e.preventDefault()
        if (!jobCardId) { toast({ title: 'Job card is required', variant: 'destructive' }); return }
        createMutation.mutate()
      }}
      saving={createMutation.isPending}
      submitLabel="Create Inspection"
    >
      <Tabs defaultValue="header" className="space-y-4">
        <TabsList>
          <TabsTrigger value="header">Inspection Header</TabsTrigger>
          <TabsTrigger value="readings">Parameters & Readings</TabsTrigger>
        </TabsList>

        <TabsContent value="header" className="space-y-3">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="space-y-1 md:col-span-2">
              <Label>Job Card</Label>
              <JobCardCombobox value={jobCardId} onChange={setJobCardId} />
            </div>
            <div className="space-y-1">
              <Label>Inspection Type</Label>
              <Select value={inspectionType} onValueChange={setInspectionType}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {INSPECTION_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>{t.replace(/_/g, ' ')}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Inspected At</Label>
              <Input type="datetime-local" value={inspectedAt} onChange={(e) => setInspectedAt(e.target.value)} />
            </div>
            <div className="space-y-1 md:col-span-2">
              <Label>Notes</Label>
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Overall inspection notes..." />
            </div>
          </div>
        </TabsContent>

        <TabsContent value="readings">
          <div className="space-y-4">
            {parameters.map((param, pi) => (
              <div key={pi} className="border rounded-lg p-3 space-y-2">
                <div className="grid grid-cols-2 gap-2 md:grid-cols-5 text-sm">
                  <div className="col-span-2 space-y-1">
                    <Label className="text-xs">Parameter Name</Label>
                    <Input value={param.parameterName} onChange={(e) => updateParam(pi, 'parameterName', e.target.value)} placeholder="e.g. OD, Length..." className="h-7 text-xs" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Nominal</Label>
                    <Input value={param.nominalValue} onChange={(e) => updateParam(pi, 'nominalValue', e.target.value)} type="number" className="h-7 text-xs" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Tol +</Label>
                    <Input value={param.tolerancePlus} onChange={(e) => updateParam(pi, 'tolerancePlus', e.target.value)} type="number" className="h-7 text-xs" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Tol -</Label>
                    <Input value={param.toleranceMinus} onChange={(e) => updateParam(pi, 'toleranceMinus', e.target.value)} type="number" className="h-7 text-xs" />
                  </div>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground mb-1">Readings (Piece 1-10):</p>
                  <div className="overflow-x-auto">
                    <div className="grid min-w-[560px] grid-cols-10 gap-1">
                      {param.readings.map((r, ri) => {
                        const isNG = r.actualValue !== '' && readingResult(pi, r.pieceNo) === 'NG'
                        return (
                          <div key={ri} className="space-y-0.5">
                            <p className="text-xs text-center text-muted-foreground">P{r.pieceNo}</p>
                            <Input
                              value={r.actualValue}
                              onChange={(e) => updateReading(pi, ri, e.target.value)}
                              type="number"
                              className={['h-7 text-xs text-center px-1', isNG ? 'border-red-500 bg-red-50' : ''].join(' ')}
                            />
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </div>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" onClick={() => setParameters((p) => [...p, { ...EMPTY_PARAM }])}>
              + Add Parameter
            </Button>
          </div>
        </TabsContent>
      </Tabs>
    </FormPage>
  )
}
