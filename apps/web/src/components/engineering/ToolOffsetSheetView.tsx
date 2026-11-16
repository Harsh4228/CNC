import { useQuery } from '@tanstack/react-query'
import { Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { engineeringApi } from '@/lib/api'

// ─── Types ────────────────────────────────────────────────────────────────────

interface ToolOffsetRow {
  toolNo: string | number
  description: string
  expectedDiameterMm?: number | null
  expectedLengthMm?: number | null
  holder?: string | null
  insertGrade?: string | null
}

interface ToolOffsetSheetData {
  tools: ToolOffsetRow[]
}

interface ToolOffsetSheetViewProps {
  programId: string
  versionId: string
}

// ─── Component ────────────────────────────────────────────────────────────────

export function ToolOffsetSheetView({ programId, versionId }: ToolOffsetSheetViewProps) {
  const { data, isLoading, error } = useQuery<ToolOffsetSheetData>({
    queryKey: ['tool-offset-sheet', programId, versionId],
    queryFn: () => engineeringApi.getToolOffsetSheet(programId, versionId),
  })

  if (isLoading) {
    return <div className="text-sm text-muted-foreground py-4">Loading tool offset sheet…</div>
  }

  if (error || !data) {
    return <div className="text-sm text-destructive py-4">Could not load tool offset sheet.</div>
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
          <Printer className="mr-1 h-3.5 w-3.5" />Print Offset Sheet
        </Button>
      </div>

      {/* Warning note */}
      <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
        <p className="font-semibold">Important</p>
        <p>Verify all offset entries against these values before first cut.</p>
      </div>

      {/* Tool offset table */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Tool Offset Reference</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b bg-muted/50">
                  <th className="px-4 py-2 text-left font-semibold">T#</th>
                  <th className="px-4 py-2 text-left font-semibold">Description</th>
                  <th className="px-4 py-2 text-right font-semibold">Exp. Diameter (mm)</th>
                  <th className="px-4 py-2 text-right font-semibold">Exp. Length (mm)</th>
                  <th className="px-4 py-2 text-left font-semibold">Holder</th>
                  <th className="px-4 py-2 text-left font-semibold">Insert Grade</th>
                </tr>
              </thead>
              <tbody>
                {data.tools.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">No tool offset data.</td>
                  </tr>
                ) : data.tools.map((tool, i) => (
                  <tr key={i} className="border-b last:border-0 hover:bg-muted/30">
                    <td className="px-4 py-2 font-mono">{tool.toolNo}</td>
                    <td className="px-4 py-2">{tool.description}</td>
                    <td className="px-4 py-2 text-right font-mono">
                      {tool.expectedDiameterMm != null ? tool.expectedDiameterMm.toFixed(3) : '—'}
                    </td>
                    <td className="px-4 py-2 text-right font-mono">
                      {tool.expectedLengthMm != null ? tool.expectedLengthMm.toFixed(3) : '—'}
                    </td>
                    <td className="px-4 py-2 text-muted-foreground">{tool.holder ?? '—'}</td>
                    <td className="px-4 py-2 text-muted-foreground">{tool.insertGrade ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
