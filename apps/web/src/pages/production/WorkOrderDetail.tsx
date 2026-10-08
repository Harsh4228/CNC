import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ArrowLeft, Play, X } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { toast } from '@/components/ui/use-toast'
import { productionApi } from '@/lib/api'
import { formatDate, formatDateTime } from '@/lib/utils'
import { WorkOrderLotsAnalysis } from '@/components/production/WorkOrderLotsAnalysis'

export default function WorkOrderDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [confirmRelease, setConfirmRelease] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)

  const { data: wo } = useQuery({ queryKey: ['work-order', id], queryFn: () => productionApi.getWorkOrder(id!) })

  const releaseMutation = useMutation({
    mutationFn: () => productionApi.releaseWorkOrder(id!),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['work-order', id] }); toast({ title: 'WO released' }); setConfirmRelease(false) },
  })

  const cancelMutation = useMutation({
    mutationFn: () => productionApi.cancelWorkOrder(id!),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['work-order', id] }); toast({ title: 'WO cancelled' }); setConfirmCancel(false) },
  })

  // Completed qty and progress are derived from job cards by the API
  const progress = Number(wo?.progressPct ?? 0)

  return (
    <div className="space-y-6">
      <PageHeader
        title={`WO: ${wo?.woNo || ''}`}
        description={wo?.item?.name}
        breadcrumbs={[{ label: 'Production' }, { label: 'Work Orders', href: '/production/work-orders' }, { label: wo?.woNo || '' }]}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => navigate('/production/work-orders')}><ArrowLeft className="mr-2 h-4 w-4" />Back</Button>
            {wo?.status === 'PLANNED' && <Button onClick={() => setConfirmRelease(true)}><Play className="mr-2 h-4 w-4" />Release</Button>}
            {['PLANNED', 'RELEASED'].includes(wo?.status || '') && (
              <Button variant="destructive" onClick={() => setConfirmCancel(true)}><X className="mr-2 h-4 w-4" />Cancel</Button>
            )}
          </div>
        }
      />

      <div className="grid gap-6 md:grid-cols-3">
        <Card>
          <CardHeader><CardTitle>WO Details</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">Item</span><span className="font-medium">{wo?.item?.name}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Planned Qty</span><span>{wo?.qty}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Completed</span><span className="text-green-600">{wo?.qtyCompleted}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Rejected</span><span className="text-red-600">{wo?.qtyRejected}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Priority</span><StatusBadge status={wo?.priority || ''} /></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Status</span><StatusBadge status={wo?.status || ''} /></div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Timeline</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">Start Date</span><span>{formatDate(wo?.startDate)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Due Date</span><span>{formatDate(wo?.dueDate)}</span></div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Progress</CardTitle></CardHeader>
          <CardContent>
            <div className="text-center mb-4">
              <span className="text-4xl font-bold">{progress}%</span>
            </div>
            <Progress value={progress} className="h-4" />
            <p className="text-center text-sm text-muted-foreground mt-2">{Number(wo?.qtyCompleted ?? 0)} / {Number(wo?.qty ?? 0)} pcs</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Job Cards</CardTitle></CardHeader>
        <CardContent>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b">
                <th className="py-2 text-left">JC#</th>
                <th className="py-2 text-left">Operation</th>
                <th className="py-2 text-left">Seq</th>
                <th className="py-2 text-left">Machine</th>
                <th className="py-2 text-left">Operator</th>
                <th className="py-2 text-right">Good</th>
                <th className="py-2 text-right">Reject</th>
                <th className="py-2 text-left">Status</th>
              </tr>
            </thead>
            <tbody>
              {(wo?.jobCards || []).map((jc: any) => (
                <tr key={jc.id} className="border-b cursor-pointer hover:bg-muted/50" onClick={() => navigate(`/production/job-cards/${jc.id}`)}>
                  <td className="py-2 font-mono">{jc.jcNo}</td>
                  <td className="py-2">{jc.operation?.name}</td>
                  <td className="py-2">{jc.sequence}</td>
                  <td className="py-2">{jc.machine?.name || '-'}</td>
                  <td className="py-2">{jc.operator?.name || '-'}</td>
                  <td className="py-2 text-right text-green-600">{jc.goodQty}</td>
                  <td className="py-2 text-right text-red-600">{jc.rejectQty}</td>
                  <td className="py-2"><StatusBadge status={jc.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={confirmRelease}
        onOpenChange={setConfirmRelease}
        title="Release Work Order"
        description="This will create job cards for all operations and make the WO available for shop floor."
        onConfirm={() => releaseMutation.mutate()}
        isLoading={releaseMutation.isPending}
        confirmLabel="Release"
        variant="default"
      />

      {/* Lots (pieces numbered 1…n) and actual time vs plan */}
      {id && wo && <WorkOrderLotsAnalysis woId={id} woQty={Number(wo.qty ?? 0)} woStatus={wo.status} />}

      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        title="Cancel Work Order"
        description="Are you sure you want to cancel this work order?"
        onConfirm={() => cancelMutation.mutate()}
        isLoading={cancelMutation.isPending}
        confirmLabel="Cancel WO"
      />
    </div>
  )
}
