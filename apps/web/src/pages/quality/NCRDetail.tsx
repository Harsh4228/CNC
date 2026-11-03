import { useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FormField } from '@/components/shared/FormField'
import { toast } from '@/components/ui/use-toast'
import { qualityApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'

export default function NCRDetail() {
  const { id } = useParams<{ id: string }>()
  const qc = useQueryClient()
  const [disposition, setDisposition] = useState('')

  const { data: ncr, isLoading } = useQuery({ queryKey: ['ncr', id], queryFn: () => qualityApi.getNCR(id!) })

  const dispositionMutation = useMutation({
    mutationFn: () => qualityApi.updateNCRDisposition(id!, { disposition }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['ncr', id] }); toast({ title: 'Disposition recorded' }) },
  })

  const isOpen = (ncr as any)?.status === 'OPEN'

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-48" />
        <div className="grid gap-6 md:grid-cols-2">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`NCR: ${(ncr as any)?.ncrNo || ''}`}
        breadcrumbs={[{ label: 'Quality' }, { label: 'NCR', href: '/quality/ncr' }, { label: (ncr as any)?.ncrNo || '' }]}
        backHref="/quality/ncr"
      />

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>NCR Details</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">NCR No</span><span className="font-mono font-medium">{(ncr as any)?.ncrNo}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Job Card</span><span className="font-mono text-xs">{(ncr as any)?.jcNo ?? ((ncr as any)?.jobCardId ? `${(ncr as any).jobCardId.slice(0, 8)}…` : '—')}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Non-conforming Qty</span><span className="font-medium">{(ncr as any)?.qty}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Date</span><span>{formatDate((ncr as any)?.createdAt)}</span></div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Status</span>
              {(ncr as any)?.status && <StatusBadge status={(ncr as any).status} />}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Description & Disposition</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div>
              <p className="text-muted-foreground mb-1">Description</p>
              <p>{(ncr as any)?.description || '—'}</p>
            </div>
            {(ncr as any)?.disposition && (
              <div className="pt-2 border-t">
                <p className="text-muted-foreground mb-1">Disposition</p>
                <StatusBadge status={(ncr as any).disposition} />
              </div>
            )}
            {(ncr as any)?.dispositionAt && (
              <div className="flex justify-between"><span className="text-muted-foreground">Disposed At</span><span>{formatDate((ncr as any).dispositionAt)}</span></div>
            )}
          </CardContent>
        </Card>
      </div>

      {isOpen && (
        <Card>
          <CardHeader><CardTitle>Record Disposition</CardTitle></CardHeader>
          <CardContent>
            <div className="flex gap-4">
              <div className="flex-1">
                <FormField label="Disposition">
                  <Select onValueChange={setDisposition}>
                    <SelectTrigger><SelectValue placeholder="Select disposition" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="REWORK">Rework</SelectItem>
                      <SelectItem value="SCRAP">Scrap</SelectItem>
                      <SelectItem value="USE_AS_IS">Use As Is</SelectItem>
                      <SelectItem value="RETURN_TO_VENDOR">Return to Vendor</SelectItem>
                    </SelectContent>
                  </Select>
                </FormField>
              </div>
              <Button className="mt-6" onClick={() => dispositionMutation.mutate()} disabled={!disposition || dispositionMutation.isPending}>
                {dispositionMutation.isPending ? 'Saving...' : 'Record'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
