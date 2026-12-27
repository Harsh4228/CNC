import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { TagPreview } from '@/components/tags/TagPreview'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { tagsApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { printInNewWindow } from '@/lib/qualityDocs'
import { ALL_TAGS, batchTags, tagHtml, tagSheetsDocument, tagValues, type TagKey } from '@/lib/tagDocs'

/** Tags → a batch: its tags (in-process, finish machining, OK, rework, rejection and the raw material of its lot) */
export default function TagBatch() {
  const { id = '' } = useParams<{ id: string }>()
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['tags-batch', id], queryFn: () => tagsApi.batch(id) })

  if (isLoading) return <MachineLoader label="Loading tags..." />
  if (error || !data) {
    return <div className="p-6 text-sm">Could not load the batch. <button type="button" className="text-primary underline" onClick={() => refetch()}>Try again</button></div>
  }
  const { company, item, batch, lot } = data

  const html = (k: TagKey) => k === 'raw'
    ? tagHtml('raw', company, { ...tagValues(item, { batch }), orderQty: lot?.qtyReceived ?? null, totalQty: null })
    : batchTags(k, company, item, batch)
  const download = async (keys: TagKey[], title: string) => {
    try {
      const ok = await printInNewWindow(() => tagSheetsDocument(title, keys.map(html)))
      if (!ok) toast({ title: 'Allow pop-ups to open the tags', variant: 'destructive' })
    } catch (e) { toast({ title: 'Could not make the tags', description: apiMessage(e), variant: 'destructive' }) }
  }

  return (
    <div className="space-y-5">
      <PageHeader title={`Batch ${batch.woNo}`}
        description={`${item.code} · ${item.name} — ${batch.qty} pieces${batch.poNo ? `, PO ${batch.poNo}` : ''}${lot ? `, from lot ${lot.lotNo}` : ''}.`}
        breadcrumbs={[{ label: 'Tags', href: '/tags' }, ...(lot ? [{ label: lot.lotNo, href: `/tags/lots/${lot.id}` }] : []), { label: batch.woNo }]}
        backHref={lot ? `/tags/lots/${lot.id}` : '/tags'}
        actions={<Button type="button" onClick={() => download(ALL_TAGS, `Tags ${batch.woNo}`)}><Download className="mr-2 h-4 w-4" />Download all six (A4)</Button>} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 2xl:grid-cols-3">
        {ALL_TAGS.map((k) => <TagPreview key={k} tagKey={k} html={html(k)} onDownload={() => download([k], `Tag ${batch.woNo}`)} />)}
      </div>
    </div>
  )
}
