/**
 * The setter's setup sheet for one NC program version, printable: part and program, then per setup how the part is
 * located, held, clamped and zeroed (from the approved setup plan), the clamping photo of the routing step, the
 * tools with holder and stick-out, and the critical dimensions to check on the first piece.
 */
import { useQuery } from '@tanstack/react-query'
import { Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { engineeringApi } from '@/lib/api'
import { getFileUrl } from '@/lib/utils'
import { ZERO_METHODS } from '@/lib/ncVerification'
import { toolLifeState } from '@/lib/toolLife'
import { ProofBadge } from './ProofBadge'

// ─── Types (engineeringFlow.generateSetupSheetData) ──────────────────────────

interface PlanTool { toolNo: string; description: string; holder: string | null; stickOutMm: number | null; notes: string | null }
interface PlanSetup {
  opNo: string
  machineType: string
  clampingMethod: string
  jawSizeMm: number | null
  workOffset: string
  workZeroDescription: string
  stockDimensions: string | null
  notes: string | null
  locatingSurfaces?: string
  clampPoints?: string
  zeroMeasuringMethod?: string
  fixtureCode?: string | null
  fixtureName?: string | null
  tools?: PlanTool[]
}
interface SheetDimension {
  id: string
  balloonNo: string | null
  dimensionName: string | null
  featureDescription: string | null
  nominalValue: string | null
  toleranceText: string | null
  upperLimit: string | null
  lowerLimit: string | null
  isCritical: boolean | null
  measuringInstrument: string | null
}
interface SetupSheetData {
  version: { version: number; status: string; setupPlan: { operations?: PlanSetup[] } | null }
  program: { programNo: string; machineType: string | null; controller: string | null }
  item: { name: string; code: string; materialSpec: string | null; drawingNo: string | null } | null
  operation: { sequence: number; name: string | null; machineType: string | null; fixtureCode: string | null; workInstructions: string | null; fixturePhotoFile: string | null; dncProgramNo: string | null } | null
  tools: Array<{ toolName: string | null; toolType: string | null; specification: string | null; insertGrade: string | null; toolPosition: string | null; camLifeMin?: number | null; camUsedMin?: string | null }>
  dimensions: SheetDimension[]
  machine: { name: string; code: string } | null
  proof?: { code: 'NOT_YET' | 'DRY_RUN_DONE' | 'FIRST_PART' | 'FAILED'; label: string; detail: string } | null
}

const zeroLabel = (v?: string) => ZERO_METHODS.find(z => z.value === v)?.label ?? v

function Field({ label, value, mono, wide }: { label: string; value: string | null | undefined; mono?: boolean; wide?: boolean }) {
  if (!value) return null
  return (
    <div className={wide ? 'sm:col-span-2' : undefined}>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={mono ? 'font-mono' : undefined}>{value}</p>
    </div>
  )
}

export function SetupSheetView({ programId, versionId }: { programId: string; versionId: string }) {
  const { data, isLoading, error, refetch } = useQuery<SetupSheetData>({
    queryKey: ['setup-sheet', programId, versionId],
    queryFn: () => engineeringApi.getSetupSheet(programId, versionId),
  })

  if (isLoading) return <div className="text-sm text-muted-foreground py-4">Loading setup sheet…</div>
  if (error || !data) {
    return (
      <div className="text-sm text-destructive py-4">
        Could not load the setup sheet. <button className="underline" onClick={() => refetch()}>Try again</button>
      </div>
    )
  }

  const setups = data.version.setupPlan?.operations ?? []
  const photo = getFileUrl(data.operation?.fixturePhotoFile)
  const dims = data.dimensions.filter(d => d.isCritical)
  const shownDims = dims.length ? dims : data.dimensions
  const opTitle = data.operation ? `Op ${data.operation.sequence} — ${data.operation.name ?? 'Operation'}` : data.program.programNo

  return (
    <div className="space-y-4">
      <style>{`
        @media print {
          .no-print { display: none !important; }
          body { font-family: Arial, Helvetica, sans-serif; font-size: 11pt; line-height: 1.4; color: #000; }
          * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          table { border-collapse: collapse; width: 100%; }
          th, td { border: 1px solid #ccc; padding: 4px 8px; }
        }
      `}</style>
      <div className="flex justify-end no-print">
        <Button variant="outline" size="sm" onClick={() => window.print()}>
          <Printer className="mr-1 h-3.5 w-3.5" />Print Setup Sheet
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <CardTitle className="text-base">{opTitle}</CardTitle>
            <div className="flex items-center gap-2">
              <Badge variant="outline" className="font-mono">{data.program.programNo} v{data.version.version}</Badge>
              <ProofBadge proof={data.proof} />
              {data.operation?.dncProgramNo && <Badge variant="outline" className="font-mono">DNC {data.operation.dncProgramNo}</Badge>}
            </div>
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
          <Field label="Part" value={data.item ? `${data.item.code} — ${data.item.name}` : null} wide />
          <Field label="Drawing" value={data.item?.drawingNo} mono />
          <Field label="Material" value={data.item?.materialSpec} />
          <Field label="Machine" value={data.machine ? `${data.machine.code} — ${data.machine.name}` : data.program.machineType ?? data.operation?.machineType} />
          <Field label="Controller" value={data.program.controller} />
          <Field label="Fixture (routing)" value={data.operation?.fixtureCode} mono />
          <Field label="Work instructions" value={data.operation?.workInstructions} wide />
        </CardContent>
      </Card>

      {setups.length === 0 && (
        <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
          No setup plan on this version — clamping, zero and tool stick-out come from the routing step and the programmer.
        </p>
      )}

      {setups.map((st, i) => (
        <Card key={i}>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Setup {st.opNo} — {st.machineType}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
              <Field label="Located on" value={st.locatingSurfaces} wide />
              <Field label="Workholding" value={`${st.clampingMethod}${st.jawSizeMm != null ? ` (jaws ${st.jawSizeMm} mm)` : ''}`} />
              <Field label="Fixture" value={st.fixtureCode ? `${st.fixtureCode}${st.fixtureName ? ` — ${st.fixtureName}` : ''}` : null} />
              <Field label="Clamp points" value={st.clampPoints} wide />
              <Field label="Work offset" value={st.workOffset} mono />
              <Field label="Zero measured with" value={zeroLabel(st.zeroMeasuringMethod)} />
              <Field label="Work zero" value={st.workZeroDescription} wide />
              <Field label="Stock" value={st.stockDimensions} />
              <Field label="Notes" value={st.notes} wide />
            </div>
            {!!st.tools?.length && (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b bg-muted/50">
                      <th className="px-3 py-2 text-left font-semibold">T#</th>
                      <th className="px-3 py-2 text-left font-semibold">Tool</th>
                      <th className="px-3 py-2 text-left font-semibold">Holder</th>
                      <th className="px-3 py-2 text-right font-semibold">Stick-out (mm)</th>
                      <th className="px-3 py-2 text-left font-semibold">Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {st.tools.map((t, j) => (
                      <tr key={j} className="border-b last:border-0">
                        <td className="px-3 py-2 font-mono">{t.toolNo}</td>
                        <td className="px-3 py-2">{t.description}</td>
                        <td className="px-3 py-2 text-muted-foreground">{t.holder ?? '—'}</td>
                        <td className="px-3 py-2 text-right font-mono">{t.stickOutMm ?? '—'}</td>
                        <td className="px-3 py-2 text-muted-foreground">{t.notes ?? ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      ))}

      {photo && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Clamping photo</CardTitle></CardHeader>
          <CardContent>
            <img src={photo} alt="How the part is clamped on the machine" className="max-h-80 rounded-md border object-contain" />
          </CardContent>
        </Card>
      )}

      {!setups.some(st => st.tools?.length) && data.tools.length > 0 && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Tools of the routing step</CardTitle></CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b bg-muted/50">
                    <th className="px-3 py-2 text-left font-semibold">T#</th>
                    <th className="px-3 py-2 text-left font-semibold">Tool</th>
                    <th className="px-3 py-2 text-left font-semibold">Type</th>
                    <th className="px-3 py-2 text-left font-semibold">Insert</th>
                  </tr>
                </thead>
                <tbody>
                  {data.tools.map((t, i) => (
                    <tr key={i} className="border-b last:border-0">
                      <td className="px-3 py-2 font-mono">{t.toolPosition ?? '—'}</td>
                      <td className="px-3 py-2">{t.toolName ?? '—'}{t.specification ? ` · ${t.specification}` : ''}</td>
                      <td className="px-3 py-2 text-muted-foreground">{t.toolType ?? '—'}</td>
                      <td className="px-3 py-2 text-muted-foreground">{t.insertGrade ?? '—'}{(() => { const l = toolLifeState(t.camLifeMin, t.camUsedMin); return l && l.level !== 'ok' ? <span className={"mt-1 block break-words text-xs " + (l.level === 'over' ? 'text-red-700' : 'text-amber-700')}>{l.text}</span> : null })()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {shownDims.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">{dims.length ? 'Critical dimensions — check on the first piece' : 'Dimensions of this operation'}</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b bg-muted/50">
                    <th className="px-3 py-2 text-left font-semibold">#</th>
                    <th className="px-3 py-2 text-left font-semibold">Dimension</th>
                    <th className="px-3 py-2 text-right font-semibold">Nominal</th>
                    <th className="px-3 py-2 text-left font-semibold">Tolerance / limits</th>
                    <th className="px-3 py-2 text-left font-semibold">Instrument</th>
                  </tr>
                </thead>
                <tbody>
                  {shownDims.map(d => (
                    <tr key={d.id} className="border-b last:border-0">
                      <td className="px-3 py-2 font-mono">{d.balloonNo ?? ''}</td>
                      <td className="px-3 py-2">{d.dimensionName ?? d.featureDescription ?? '—'}</td>
                      <td className="px-3 py-2 text-right font-mono">{d.nominalValue ?? '—'}</td>
                      <td className="px-3 py-2 font-mono text-muted-foreground">
                        {d.toleranceText ?? (d.lowerLimit && d.upperLimit ? `${d.lowerLimit} – ${d.upperLimit}` : '—')}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{d.measuringInstrument ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
