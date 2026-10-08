import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, QrCode, ClipboardCheck } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { productionApi } from '@/lib/api'
import { formatDate, formatDateTime } from '@/lib/utils'
import { JobLiveStatus } from '@/components/production/JobLiveStatus'

export default function JobCardDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()

  const qc = useQueryClient()
  const { data: jc } = useQuery({ queryKey: ['job-card', id], queryFn: () => productionApi.getJobCard(id!) })
  const refreshCard = () => { void qc.invalidateQueries({ queryKey: ['job-card', id] }) }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`JC: ${jc?.jcNo || ''}`}
        description={jc?.operation?.name}
        breadcrumbs={[{ label: 'Production' }, { label: 'Job Cards', href: '/production/job-cards' }, { label: jc?.jcNo || '' }]}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => navigate('/production/job-cards')}><ArrowLeft className="mr-2 h-4 w-4" />Back</Button>
            <Button variant="outline"><QrCode className="mr-2 h-4 w-4" />Print QR</Button>
            {/* Setting approval before production: filled from this job card's routing step, machine and operator */}
            {jc?.id && !jc?.isExternal && (
              <Button variant="outline" onClick={() => navigate(`/quality/setting-approval?jobCardId=${jc.id}`)}>
                <ClipboardCheck className="mr-2 h-4 w-4" />Setting approval
              </Button>
            )}
          </div>
        }
      />

      <div className="grid gap-6 md:grid-cols-3">
        <Card>
          <CardHeader><CardTitle>Job Card Info</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">JC Number</span><span className="font-mono font-bold">{jc?.jcNo}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Work Order</span><span className="font-mono">{jc?.workOrder?.woNo || '—'}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Operation</span><span>{jc?.operation?.name || '—'}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Machine</span><span>{jc?.machine?.name || '—'}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Operator</span><span>{jc?.operator?.name || '—'}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Status</span><StatusBadge status={jc?.status || ''} /></div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Piece Count</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">Planned</span><span>{jc?.plannedQty}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Good</span><span className="text-green-600 font-bold text-lg">{jc?.goodQty}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Reject</span><span className="text-red-600 font-bold text-lg">{jc?.rejectQty}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Remaining</span><span>{jc?.remainingQty ?? '—'}</span></div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Timeline</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">Created</span><span>{formatDate(jc?.createdAt)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Started</span><span>{jc?.startedAt ? formatDateTime(jc.startedAt) : '—'}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Completed</span><span>{jc?.completedAt ? formatDateTime(jc.completedAt) : '—'}</span></div>
          </CardContent>
        </Card>
      </div>

      {/* Live: piece and activity on the machine, piece states at this operation */}
      {id && jc && !jc.isExternal && (
        <JobLiveStatus jobCardId={id} woId={jc.woId} machineName={jc.machine ? `${jc.machine.code ?? ''} ${jc.machine.name ?? ''}`.trim() : null} onChanged={refreshCard} />
      )}

      {jc?.qrCode && (
        <Card>
          <CardHeader><CardTitle>QR Code</CardTitle></CardHeader>
          <CardContent>
            <div className="flex items-center gap-4">
              <img src={jc.qrCode} alt="Job Card QR" className="h-32 w-32 border rounded" />
              <div className="text-sm text-muted-foreground">
                <p>Scan to record production on the shop floor.</p>
                <p className="font-mono mt-2">{jc.jcNo}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
