/**
 * Excel import of a master list (items, customers, vendors, machines, materials, tools, cutting inserts, gauges,
 * operations): download the template → fill it → Check file (nothing saved; every row checked with the same rules
 * as the form) → Import. All rows are saved in one go, or none. API: master/<key>/import-template.xlsx and
 * master/<key>/import (apps/api modules/master/masterImport*.ts).
 */
import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Download, FileSpreadsheet, Upload } from 'lucide-react'
import api from '@/lib/api'
import { Modal } from '@/components/shared/Modal'
import { DataTable } from '@/components/shared/DataTable'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'

export type MasterImportKey = 'items' | 'customers' | 'vendors' | 'machines' | 'materials' | 'tools' | 'cutting-inserts' | 'gauges' | 'operations'

interface ImportRow { row: number; status: 'NEW' | 'UPDATE' | 'ERROR'; errors: string[]; key: string; name: string }
interface ImportResult {
  rows: ImportRow[]
  counts: { total: number; new: number; update: number; errors: number }
  mode: 'create' | 'upsert'
  unknownHeaders: string[]
  applied: boolean
  saved: { created: number; updated: number }
}

const LABEL: Record<MasterImportKey, string> = {
  items: 'items', customers: 'customers', vendors: 'vendors', machines: 'machines', materials: 'materials',
  tools: 'tools', 'cutting-inserts': 'cutting inserts', gauges: 'gauges', operations: 'operations',
}
// The permission the import needs (the same as adding one by hand) — the button hides without it
const PERMISSION: Record<MasterImportKey, string> = {
  items: 'items.edit', customers: 'customers.edit', vendors: 'vendors.edit', machines: 'machines.edit', materials: 'materials.edit',
  tools: 'tools.edit', 'cutting-inserts': 'tools.edit', gauges: 'gauges.edit', operations: 'operations.edit',
}
const STATUS = {
  NEW: { label: 'New', variant: 'success' as const },
  UPDATE: { label: 'Update', variant: 'info' as const },
  ERROR: { label: 'Error', variant: 'error' as const },
}

/** Errors come back as a JSON blob from a blob request, or as JSON */
const errText = async (e: any): Promise<string> => {
  const data = e?.response?.data
  if (data instanceof Blob) { try { return JSON.parse(await data.text()).message ?? 'Error' } catch { return 'Error' } }
  return data?.message ?? e?.message ?? 'Error'
}

/** The "Import from Excel" button of a master list page, with its dialog */
export function MasterImportButton({ master }: { master: MasterImportKey }) {
  const [open, setOpen] = useState(false)
  if (!usePermissions().can(PERMISSION[master])) return null
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <FileSpreadsheet className="mr-1.5 h-4 w-4" />Import from Excel
      </Button>
      {open && <MasterImportDialog master={master} open={open} onOpenChange={setOpen} />}
    </>
  )
}

export function MasterImportDialog({ master, open, onOpenChange }: { master: MasterImportKey; open: boolean; onOpenChange: (v: boolean) => void }) {
  const qc = useQueryClient()
  const label = LABEL[master]
  const [file, setFile] = useState<File | null>(null)
  const [upsert, setUpsert] = useState(false)
  const [result, setResult] = useState<ImportResult | null>(null)

  const template = useMutation({
    mutationFn: () => api.get(`/master/${master}/import-template.xlsx`, { responseType: 'blob' }).then(r => r.data as Blob),
    onSuccess: (blob) => {
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url; a.download = `${master}-import-template.xlsx`
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    },
    onError: async (e) => toast({ title: 'Could not download the template', description: await errText(e), variant: 'destructive' }),
  })

  const send = useMutation({
    mutationFn: ({ dryRun, onlyValid }: { dryRun: boolean; onlyValid: boolean }) => {
      const fd = new FormData()
      fd.append('file', file!)
      return api.post(`/master/${master}/import`, fd, {
        params: { dryRun, mode: upsert ? 'upsert' : 'create', onlyValid },
        headers: { 'Content-Type': 'multipart/form-data' }, timeout: 120_000,
      }).then(r => r.data as ImportResult)
    },
    onSuccess: (r) => {
      setResult(r)
      if (r.applied) {
        qc.invalidateQueries()
        toast({ title: `Imported: ${r.saved.created} added, ${r.saved.updated} updated` })
        onOpenChange(false)
      }
    },
    onError: async (e) => toast({ title: 'Import stopped', description: await errText(e), variant: 'destructive' }),
  })

  const c = result?.counts
  const valid = c ? c.new + c.update : 0

  return (
    <Modal open={open} onOpenChange={onOpenChange} title={`Import ${label} from Excel`} size="xl"
      description="Fill the template, check the file, then import. Every row is checked with the same rules as the form; nothing is saved until you press Import.">
      <div className="space-y-4">
        <ol className="space-y-3 text-sm">
          <li className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">1.</span>
            <span className="flex-1">Download the template (columns, an example row and an Instructions sheet).</span>
            <Button variant="outline" size="sm" disabled={template.isPending} onClick={() => template.mutate()}>
              <Download className="mr-1.5 h-4 w-4" />{template.isPending ? 'Preparing…' : 'Template'}
            </Button>
          </li>
          <li className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">2.</span>
            <span className="min-w-[10rem] flex-1">Choose the filled-in file (.xlsx, up to 2000 rows).</span>
            <Input type="file" accept=".xlsx" className="max-w-xs" onChange={e => { setFile(e.target.files?.[0] ?? null); setResult(null) }} />
          </li>
          <li className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">3.</span>
            <label className="flex flex-1 items-center gap-2">
              <input type="checkbox" checked={upsert} onChange={e => { setUpsert(e.target.checked); setResult(null) }} className="h-4 w-4" />
              Rows with an existing code update that record (otherwise they are reported as already there)
            </label>
            <Button size="sm" disabled={!file || send.isPending} onClick={() => send.mutate({ dryRun: true, onlyValid: false })}>
              <FileSpreadsheet className="mr-1.5 h-4 w-4" />{send.isPending && !result ? 'Checking…' : 'Check file'}
            </Button>
          </li>
        </ol>

        {result && !result.applied && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant="success">{c!.new} new</Badge>
              {c!.update > 0 && <Badge variant="info">{c!.update} update</Badge>}
              <Badge variant={c!.errors ? 'error' : 'outline'}>{c!.errors} with errors</Badge>
              <span className="text-muted-foreground">of {c!.total} rows</span>
            </div>
            {result.unknownHeaders.length > 0 && (
              <p className="text-xs text-amber-700">Columns not used (not in the template): {result.unknownHeaders.join(', ')}</p>
            )}
            <DataTable<ImportRow, unknown> tableId={`master-import-${master}`} data={result.rows} searchable={result.rows.length > 20} columns={[
              { id: 'row', header: 'Row', accessorFn: r => r.row, cell: ({ row }) => <span className="tabular-nums">{row.original.row}</span> },
              { id: 'status', header: 'Status', accessorFn: r => r.status, cell: ({ row }) => <Badge variant={STATUS[row.original.status].variant}>{STATUS[row.original.status].label}</Badge> },
              { id: 'key', header: 'Code / name', accessorFn: r => `${r.key} ${r.name}`, cell: ({ row }) => <span><span className="font-mono">{row.original.key}</span>{row.original.name && row.original.name !== row.original.key ? ` · ${row.original.name}` : ''}</span> },
              { id: 'errors', header: 'What to fix', accessorFn: r => r.errors.join('; '), cell: ({ row }) => row.original.errors.length
                ? <ul className="text-xs text-red-700">{row.original.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
                : <span className="text-xs text-muted-foreground">OK</span> },
            ]} />
            <div className="flex flex-wrap items-center justify-end gap-2">
              {c!.errors > 0 && <span className="mr-auto text-xs text-muted-foreground">Fix the rows in Excel and check again — or import only the {valid} good rows.</span>}
              <Button disabled={!valid || send.isPending} onClick={() => send.mutate({ dryRun: false, onlyValid: c!.errors > 0 })}>
                <Upload className="mr-1.5 h-4 w-4" />{send.isPending ? 'Importing…' : c!.errors > 0 ? `Import the ${valid} good rows` : `Import ${valid} ${label}`}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
