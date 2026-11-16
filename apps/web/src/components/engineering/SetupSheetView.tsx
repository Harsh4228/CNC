import { useQuery } from '@tanstack/react-query'
import { Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { engineeringApi } from '@/lib/api'

// ─── Types ────────────────────────────────────────────────────────────────────

interface SetupTool {
  toolNo: string | number
  description: string
  holder?: string | null
  insert?: string | null
  expectedLength?: number | null
}

interface DimensionCheck {
  dimension: string
  nominal: string | number
  tolerance?: string | null
  note?: string | null
}

interface SetupSheetData {
  operationName: string
  machineType: string
  workOffset: string
  workZeroDescription: string
  dncProgramNo?: string | null
  tools: SetupTool[]
  criticalDimensions?: DimensionCheck[]
  notes?: string[] | null
}

interface SetupSheetViewProps {
  programId: string
  versionId: string
}

// ─── Component ────────────────────────────────────────────────────────────────

export function SetupSheetView({ programId, versionId }: SetupSheetViewProps) {
  const { data, isLoading, error } = useQuery<SetupSheetData>({
    queryKey: ['setup-sheet', programId, versionId],
    queryFn: () => engineeringApi.getSetupSheet(programId, versionId),
  })

  if (isLoading) {
    return <div className="text-sm text-muted-foreground py-4">Loading setup sheet…</div>
  }

  if (error || !data) {
    return <div className="text-sm text-destructive py-4">Could not load setup sheet.</div>
  }

  return (
    <div className="space-y-4">
      <style>{`
        @media print {
          .no-print { display: none !important; }
          body { font-family: Arial, Helvetica, sans-serif; font-size: 11pt; line-height: 1.4; color: #000; }
          * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          table { border-collapse: collapse; width: 100%; }
          th, td { border: 1px solid #ccc; padding: 4px 8px; }
          thead { background: #f0f0f0 !important; }
        }
      `}</style>
      {/* Print button */}
      <div className="flex justify-end print:hidden no-print">
        <Button variant="outline" size="sm" className="no-print" onClick={() => window.print()}>
          <Printer className="mr-1 h-3.5 w-3.5" />Print Setup Sheet
        </Button>
      </div>

      {/* Header card */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <CardTitle className="text-base">{data.operationName}</CardTitle>
            {data.dncProgramNo && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">DNC Program No.</span>
                <Badge variant="outline" className="font-mono text-base px-3 py-1">{data.dncProgramNo}</Badge>
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Machine Type</p>
            <p>{data.machineType}</p>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Work Offset</p>
            <p className="font-mono">{data.workOffset}</p>
          </div>
          <div className="sm:col-span-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Work Zero</p>
            <p>{data.workZeroDescription}</p>
          </div>
        </CardContent>
      </Card>

      {/* Tool list */}
      {data.tools.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Tool List</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b bg-muted/50">
                    <th className="px-4 py-2 text-left font-semibold">T#</th>
                    <th className="px-4 py-2 text-left font-semibold">Description</th>
                    <th className="px-4 py-2 text-left font-semibold">Holder</th>
                    <th className="px-4 py-2 text-left font-semibold">Insert</th>
                    <th className="px-4 py-2 text-right font-semibold">Exp. Length (mm)</th>
                  </tr>
                </thead>
                <tbody>
                  {data.tools.map((tool, i) => (
                    <tr key={i} className="border-b last:border-0 hover:bg-muted/30">
                      <td className="px-4 py-2 font-mono">{tool.toolNo}</td>
                      <td className="px-4 py-2">{tool.description}</td>
                      <td className="px-4 py-2 text-muted-foreground">{tool.holder ?? '—'}</td>
                      <td className="px-4 py-2 text-muted-foreground">{tool.insert ?? '—'}</td>
                      <td className="px-4 py-2 text-right font-mono">{tool.expectedLength != null ? tool.expectedLength : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Critical dimensions */}
      {data.criticalDimensions && data.criticalDimensions.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Critical Dimensions Checklist</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b bg-muted/50">
                    <th className="px-4 py-2 text-left font-semibold">Dimension</th>
                    <th className="px-4 py-2 text-right font-semibold">Nominal</th>
                    <th className="px-4 py-2 text-left font-semibold">Tolerance</th>
                    <th className="px-4 py-2 text-left font-semibold">Note</th>
                    <th className="px-4 py-2 text-center font-semibold print:block hidden">Checked</th>
                  </tr>
                </thead>
                <tbody>
                  {data.criticalDimensions.map((dim, i) => (
                    <tr key={i} className="border-b last:border-0 hover:bg-muted/30">
                      <td className="px-4 py-2">{dim.dimension}</td>
                      <td className="px-4 py-2 text-right font-mono">{dim.nominal}</td>
                      <td className="px-4 py-2 font-mono text-muted-foreground">{dim.tolerance ?? '—'}</td>
                      <td className="px-4 py-2 text-muted-foreground">{dim.note ?? ''}</td>
                      <td className="px-4 py-2 text-center print:block hidden">□</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Notes */}
      {data.notes && data.notes.length > 0 && (
        <div className="rounded-md border p-3 text-xs space-y-1">
          <p className="font-semibold text-muted-foreground uppercase tracking-wide">Setup Notes</p>
          {data.notes.map((n, i) => <p key={i}>• {n}</p>)}
        </div>
      )}
    </div>
  )
}
