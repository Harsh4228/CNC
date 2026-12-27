import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Download } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { SectionCard } from '@/components/shared/SectionCard'
import { DataTable } from '@/components/shared/DataTable'
import { FormField } from '@/components/shared/FormField'
import { SearchPicker } from '@/components/production/board/pickers'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { usePermissions } from '@/hooks/usePermissions'
import { toast } from '@/components/ui/use-toast'
import { tagsApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { printInNewWindow } from '@/lib/qualityDocs'
import { ALL_TAGS, batchTags, rawTag, tagHtml, tagSheetsDocument } from '@/lib/tagDocs'

type ItemRow = { id: string; code: string; name: string; drawingNo: string | null; lotCount: number; qtyAvailable: number }

/** Tags: every item that has lots → its lots → the batches of a lot; and the six tags of any batch on one A4 */
export default function Tags() {
  const navigate = useNavigate()
  const [batchId, setBatchId] = useState('')
  const items = useQuery({ queryKey: ['tags-items'], queryFn: () => tagsApi.items() })
  const qc = useQueryClient()
  const canSet = usePermissions().can('tags.manage')
  const settings = useQuery({ queryKey: ['tags-settings'], queryFn: () => tagsApi.settings() })
  const [formNo, setFormNo] = useState('')
  useEffect(() => { if (settings.data) setFormNo(settings.data.formNo) }, [settings.data])
  const saveFormNo = useMutation({
    mutationFn: () => tagsApi.saveSettings(formNo),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['tags-settings'] }); toast({ title: 'Form number saved', description: 'It prints on every tag from now on.' }) },
    onError: (e) => toast({ title: 'Not saved', description: apiMessage(e), variant: 'destructive' }),
  })
  const batches = useQuery({ queryKey: ['tags-batches'], queryFn: () => tagsApi.batches() })

  // The six tags on one A4: filled from the chosen batch (and the lot it drew from), else blank to fill by hand
  const downloadSix = async () => {
    try {
      const ok = await printInNewWindow(async () => {
        if (!batchId) {
          const company = await tagsApi.letterhead()
          return tagSheetsDocument('Tags', ALL_TAGS.map((k) => tagHtml(k, company)))
        }
        const d = await tagsApi.batch(batchId)
        const tags = ALL_TAGS.map((k) => k === 'raw'
          ? rawTag(d.company, d.item, d.lot, d.batch)
          : batchTags(k, d.company, d.item, d.batch, d.quality, d.process, d.lot?.heatNo))
        return tagSheetsDocument(`Tags ${d.batch.woNo}`, tags)
      })
      if (!ok) toast({ title: 'Allow pop-ups to open the tags', variant: 'destructive' })
    } catch (e) { toast({ title: 'Could not make the tags', description: apiMessage(e), variant: 'destructive' }) }
  }

  const columns: ColumnDef<ItemRow>[] = [
    { accessorKey: 'code', header: 'Item code', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Item' },
    { accessorKey: 'drawingNo', header: 'Drawing no.', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'lotCount', header: 'Lots', meta: { filterType: 'number' }, cell: ({ getValue }) => <span className="tabular-nums">{getValue() as number}</span> },
    { accessorKey: 'qtyAvailable', header: 'In stock', meta: { filterType: 'number' }, cell: ({ getValue }) => <span className="tabular-nums">{getValue() as number}</span> },
  ]

  return (
    <div className="space-y-5">
      <PageHeader title="Tags" description="Lot and batch tags on A4: pick an item, then its lot, then the batch. Or print all six tags at once."
        breadcrumbs={[{ label: 'Tags' }]} />

      <SectionCard title="Form number on every tag" description="The ISO form number, revision and issue date printed under the title of all six tags. Change it here when the form is revised.">
        <div className="flex flex-wrap items-end gap-3">
          <FormField label="Form number" className="w-full max-w-md">
            <Input value={formNo} onChange={(e) => setFormNo(e.target.value)} maxLength={60} disabled={!canSet} placeholder="F QA 05 (00/10.03.2025)" />
          </FormField>
          {canSet && <Button type="button" onClick={() => saveFormNo.mutate()} disabled={saveFormNo.isPending || !formNo.trim() || formNo.trim() === settings.data?.formNo}>
            {saveFormNo.isPending ? 'Saving…' : 'Save'}</Button>}
        </div>
      </SectionCard>

      <SectionCard title="All six tags on one A4" description="Pick a batch to fill them in, or leave it empty for blank tags to write on by hand.">
        <div className="flex flex-wrap items-end gap-3">
          <FormField label="Batch (optional)" className="w-full max-w-md">
            <SearchPicker value={batchId} onChange={setBatchId} placeholder="Blank tags" clearLabel="Blank tags" emptyText="No batch matches"
              options={(batches.data ?? []).map((b) => ({ value: b.id, label: b.woNo, sub: `${b.itemCode} · ${b.itemName}` }))} />
          </FormField>
          <Button type="button" onClick={downloadSix}><Download className="mr-2 h-4 w-4" />Download six tags (A4)</Button>
        </div>
      </SectionCard>

      <DataTable<ItemRow, unknown> columns={columns} data={items.data ?? []} isLoading={items.isLoading}
        error={items.error ? apiMessage(items.error) : undefined} onRetry={() => { void items.refetch() }}
        onRowClick={(r) => navigate(`/tags/items/${r.id}`)} searchable searchPlaceholder="Search item code, name or drawing…"
        emptyMessage="No item has a stock lot yet. Lots appear when material is received in Stores." />
    </div>
  )
}
