import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle, FileSpreadsheet, Download, Trash2 } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import { errorText } from '@/lib/errors'
import { confirmAction } from '@/lib/confirmAction'

type RowStatus = 'NEW' | 'UPDATED' | 'UNCHANGED' | 'ERROR'
interface ImportRow {
  row: number
  values: Record<string, string>
  status: RowStatus
  changed: string[]
  errors: string[]
  warnings: string[]
}
interface ImportResult {
  rows: ImportRow[]
  removed: { id: string; balloonNo: string | null; dimensionName: string; linked: boolean }[]
  counts: { total: number; new: number; updated: number; unchanged: number; errors: number; removed: number }
  isCurrentSheet: boolean
  applied: boolean
}

const STATUS: Record<RowStatus, { label: string; variant: 'success' | 'info' | 'outline' | 'error' }> = {
  NEW: { label: 'New', variant: 'success' },
  UPDATED: { label: 'Updated', variant: 'info' },
  UNCHANGED: { label: 'Unchanged', variant: 'outline' },
  ERROR: { label: 'Error', variant: 'error' },
}

const FIELD_LABEL: Record<string, string> = {
  balloonNo: 'balloon', dimensionName: 'dimension', featureDescription: 'feature', dimensionType: 'type',
  nominalValue: 'nominal', toleranceText: 'tolerance', limitType: 'limit type', unit: 'unit', quantity: 'qty',
  isCritical: 'critical', measuringInstrument: 'instrument', surfaceFinishRa: 'Ra', gdtSymbol: 'GD&T',
  datumReference: 'datum', notes: 'notes',
}

const errMsg = (e: unknown) => errorText(e)

/**
 * Saves the dimensions spreadsheet for a revision: the blank template, or (current = true) the revision's
 * dimensions — AI-read, manual or imported — to edit in Excel and upload again.
 */
export async function downloadDimensionTemplate(revId: string, label: string, current = false) {
  try {
    const blob = await engineeringApi.downloadDimensionTemplate(revId, current)
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${current ? 'dimensions' : 'dimensions-template'}-${label.replace(/[^A-Za-z0-9_-]+/g, '_')}.xlsx`
    a.click()
    URL.revokeObjectURL(url)
  } catch (e) {
    toast({ title: 'Could not download the file', description: errMsg(e), variant: 'destructive' })
  }
}

/**
 * Excel for dimensions — download (blank or current), edit, upload → preview → apply.
 * A sheet of current dimensions updates the rows it carries, adds new rows and removes the rows you deleted
 * (after you confirm). New and changed rows must be verified again; unchanged rows keep their tick.
 */
export function DimensionImportDialog({ open, onOpenChange, revId, label, onImported }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  revId: string
  label: string
  onImported: () => void
}) {
  const qc = useQueryClient()
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<ImportResult | null>(null)
  const [showUnchanged, setShowUnchanged] = useState(false)

  const reset = () => { setFile(null); setPreview(null); setShowUnchanged(false) }
  const close = (v: boolean) => { if (!v) reset(); onOpenChange(v) }

  const previewMutation = useMutation({
    mutationFn: (f: File) => engineeringApi.importDimensions(revId, f, false) as Promise<ImportResult>,
    onSuccess: (res) => setPreview(res),
    onError: (e) => { setPreview(null); toast({ title: 'Could not read the file', description: errMsg(e), variant: 'destructive' }) },
  })

  const applyMutation = useMutation({
    mutationFn: () => engineeringApi.importDimensions(revId, file!, true) as Promise<ImportResult>,
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['drawing-extraction', revId] })
      qc.invalidateQueries({ queryKey: ['routing-full-bulk'] })
      const c = res.counts
      toast({
        title: `Saved: ${c.new} added, ${c.updated} updated, ${c.removed} removed`,
        description: c.new || c.updated ? 'Check the new and changed rows against the drawing and tick them as verified.' : undefined,
      })
      onImported()
      close(false)
    },
    onError: (e) => toast({ title: 'Upload failed', description: errMsg(e), variant: 'destructive' }),
  })

  const pick = (f: File | undefined) => {
    if (!f) return
    setFile(f)
    previewMutation.mutate(f)
  }

  const c = preview?.counts
  const nothingToDo = !!c && !c.new && !c.updated && !c.removed
  const visible = (preview?.rows ?? []).filter(r => showUnchanged || r.status !== 'UNCHANGED')
  const confirmApply = async () => {
    if (c?.removed && !await confirmAction(`${c.removed} dimension(s) are not in the sheet and will be deleted. Continue?`)) return
    applyMutation.mutate()
  }

  return (
    <Modal open={open} onOpenChange={close} title="Dimensions in Excel" size="xl"
      description="Download, edit in Excel, upload. You see every change before anything is saved."
      footer={<>
        <Button variant="outline" onClick={() => close(false)}>Cancel</Button>
        <Button disabled={!preview || (c?.errors ?? 0) > 0 || nothingToDo || applyMutation.isPending} onClick={confirmApply}>
          {applyMutation.isPending ? 'Saving…' : c ? `Apply (${c.new} new, ${c.updated} updated, ${c.removed} removed)` : 'Apply'}
        </Button>
      </>}>
      <div className="space-y-4">
        <div className="grid gap-2 sm:grid-cols-3">
          <button type="button" onClick={() => downloadDimensionTemplate(revId, label, true)}
            className="flex items-start gap-2 rounded-md border p-3 text-left text-sm hover:bg-muted/40">
            <Download className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <span><b>1. Download current dimensions</b><span className="block text-xs text-muted-foreground">Everything on this revision (AI, manual, Excel) — edit, add or delete rows</span></span>
          </button>
          <button type="button" onClick={() => downloadDimensionTemplate(revId, label, false)}
            className="flex items-start gap-2 rounded-md border p-3 text-left text-sm hover:bg-muted/40">
            <Download className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            <span><b>or blank template</b><span className="block text-xs text-muted-foreground">Only adds rows — never changes or deletes existing ones</span></span>
          </button>
          <label className="flex cursor-pointer items-start gap-2 rounded-md border border-dashed p-3 text-sm hover:bg-muted/40">
            <FileSpreadsheet className="mt-0.5 h-4 w-4 shrink-0 text-green-700" />
            <span><b>2. Upload the edited .xlsx</b><span className="block truncate text-xs text-muted-foreground">{file ? file.name : 'Preview first, then apply'}</span></span>
            <input type="file" accept=".xlsx" className="hidden" onChange={e => { pick(e.target.files?.[0]); e.target.value = '' }} />
          </label>
        </div>
        {previewMutation.isPending && <p className="text-xs text-muted-foreground">Reading the file…</p>}

        {preview && c && (
          <>
            <div className={`flex flex-wrap items-center gap-2 rounded-md px-3 py-2 text-sm ${c.errors ? 'bg-red-50 text-red-800' : 'bg-muted/50'}`}>
              {c.errors
                ? <><AlertTriangle className="h-4 w-4" />{c.errors} row(s) have errors — fix them in the file and upload it again.</>
                : nothingToDo
                  ? <><CheckCircle className="h-4 w-4 text-green-600" />No changes — the sheet matches the drawing.</>
                  : <><CheckCircle className="h-4 w-4 text-green-600" />Ready to apply.</>}
              <span className="ml-auto flex flex-wrap gap-1 text-xs">
                <Badge variant="success">{c.new} new</Badge>
                <Badge variant="info">{c.updated} updated</Badge>
                <Badge variant="outline">{c.unchanged} unchanged</Badge>
                {preview.isCurrentSheet && <Badge variant={c.removed ? 'error' : 'outline'}>{c.removed} removed</Badge>}
              </span>
            </div>

            {preview.removed.length > 0 && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
                <p className="mb-1 flex items-center gap-1 font-medium"><Trash2 className="h-3.5 w-3.5" />Not in the sheet — will be deleted:</p>
                <p>{preview.removed.map(r => `${r.balloonNo ? `#${r.balloonNo} ` : ''}${r.dimensionName}${r.linked ? ' (linked to an operation)' : ''}`).join(' · ')}</p>
              </div>
            )}

            {c.unchanged > 0 && (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input type="checkbox" checked={showUnchanged} onChange={e => setShowUnchanged(e.target.checked)} />
                Show the {c.unchanged} unchanged row(s)
              </label>
            )}

            {visible.length > 0 && (
              <div className="max-h-[45vh] overflow-auto rounded-md border">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-muted">
                    <tr className="text-left text-muted-foreground">
                      <th className="px-2 py-1 font-medium">Row</th>
                      <th className="px-2 py-1 font-medium">Status</th>
                      <th className="px-2 py-1 font-medium">Bal</th>
                      <th className="px-2 py-1 font-medium">Dimension</th>
                      <th className="px-2 py-1 font-medium">Type</th>
                      <th className="px-2 py-1 text-right font-medium">Nominal</th>
                      <th className="px-2 py-1 font-medium">Tolerance</th>
                      <th className="px-2 py-1 font-medium">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {visible.map(r => (
                      <tr key={r.row} className={r.status === 'ERROR' ? 'bg-red-50/60' : r.warnings.length ? 'bg-amber-50/60' : ''}>
                        <td className="px-2 py-1 font-mono">{r.row}</td>
                        <td className="px-2 py-1"><Badge variant={STATUS[r.status].variant} className="text-2xs">{STATUS[r.status].label}</Badge></td>
                        <td className="px-2 py-1 font-mono">{r.values.balloonNo ?? ''}</td>
                        <td className="px-2 py-1">{r.values.dimensionName ?? ''}</td>
                        <td className="px-2 py-1">{r.values.dimensionType ?? ''}</td>
                        <td className="px-2 py-1 text-right font-mono">{r.values.nominalValue ?? ''}</td>
                        <td className="px-2 py-1 font-mono">{r.values.toleranceText ?? ''}</td>
                        <td className="px-2 py-1">
                          {r.status === 'UPDATED' && <p className="text-blue-700">Changed: {r.changed.map(f => FIELD_LABEL[f] ?? f).join(', ')}</p>}
                          {r.errors.map((e, i) => <p key={`e${i}`} className="text-red-700">{e}</p>)}
                          {r.warnings.map((w, i) => <p key={`w${i}`} className="text-amber-700">{w}</p>)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
