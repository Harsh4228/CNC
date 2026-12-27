import { Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { TAG_LABEL, tagPreviewDocument, type TagKey } from '@/lib/tagDocs'

/** One tag as it will print, with its own download */
export function TagPreview({ tagKey, html, onDownload, busy }: { tagKey: TagKey; html: string; onDownload: () => void; busy?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg border bg-card p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">{TAG_LABEL[tagKey]}</p>
        <Button type="button" variant="outline" size="sm" onClick={onDownload} disabled={busy}><Download className="mr-1.5 h-4 w-4" />Download</Button>
      </div>
      <iframe title={TAG_LABEL[tagKey]} srcDoc={tagPreviewDocument(html)} className="h-[250px] w-full rounded border-0 bg-muted" sandbox="" />
    </div>
  )
}
