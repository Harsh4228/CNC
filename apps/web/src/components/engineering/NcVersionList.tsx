import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Download, FlaskConical, Rocket, ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import { RevertButton, useEditMode } from '@/components/shared/EditMode'
import { formatDateTime, getFileUrl } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'
import { confirmAction } from '@/lib/confirmAction'

export type NcVersionStatus = 'DRAFT' | 'PROVEN' | 'RELEASED' | 'OBSOLETE'

export interface NcVersion {
  id: string
  version: number
  filePath: string | null
  notes: string | null
  status: NcVersionStatus
  isCurrent: boolean
  provenAt?: string | null
  releasedAt?: string | null
  createdAt: string
  simulationStatus?: 'PASS' | 'FAIL' | null
  simulationTool?: string | null
  simulationVerifiedAt?: string | null
  setupPlan?: unknown | null
  source?: string | null
}

const STATUS: Record<NcVersionStatus, { label: string; variant: 'secondary' | 'warning' | 'success' | 'outline' }> = {
  DRAFT: { label: 'Draft', variant: 'secondary' },
  PROVEN: { label: 'Proven', variant: 'warning' },
  RELEASED: { label: 'Released', variant: 'success' },
  OBSOLETE: { label: 'Obsolete', variant: 'outline' },
}

/**
 * Versions of one NC program with the prove-out steps: Draft → Proven (first piece OK on the machine) →
 * Released (the one operators get). Releasing another version makes the previous one obsolete.
 */
export function NcVersionList({ programId, versions, canManage = true }: {
  programId: string
  versions: NcVersion[]
  canManage?: boolean
}) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  // On the item page actions follow View / Edit mode; elsewhere (no provider) they are always available
  const { editing } = useEditMode()
  const manage = canManage && editing
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['nc-programs'] })
    qc.invalidateQueries({ queryKey: ['nc-program-detail'] })
    qc.invalidateQueries({ queryKey: ['op-nc-program'] })
    qc.invalidateQueries({ queryKey: ['item-flow-status'] })
  }
  const err = (e: unknown) => toast({ title: 'Error', description: apiMessage(e), variant: 'destructive' })

  const prove = useMutation({
    mutationFn: (versionId: string) => engineeringApi.proveNcVersion(programId, versionId),
    onSuccess: () => { refresh(); toast({ title: 'Marked as proven', description: 'Release it to hand it to the shop floor.' }) },
    onError: err,
  })
  const revert = useMutation({
    mutationFn: ({ versionId, reason }: { versionId: string; reason: string }) => engineeringApi.revertNcRelease(programId, versionId, reason),
    onSuccess: () => { refresh(); toast({ title: 'Release reverted', description: 'Operators no longer get this version — release the right one.' }) },
    onError: err,
  })
  const release = useMutation({
    mutationFn: (versionId: string) => engineeringApi.releaseNcVersion(programId, versionId),
    onSuccess: () => { refresh(); toast({ title: 'Released to the shop floor' }) },
    onError: err,
  })

  if (!versions.length) return <p className="py-4 text-center text-sm text-muted-foreground">No versions yet.</p>

  return (
    <div className="space-y-2">
      {versions.map(ver => {
        const url = getFileUrl(ver.filePath)
        const s = STATUS[ver.status] ?? STATUS.DRAFT
        return (
          <div key={ver.id} className={`rounded-md border p-3 ${ver.status === 'RELEASED' ? 'border-green-300 bg-green-50/50' : ''}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge variant="outline" className="font-mono">v{ver.version}</Badge>
                <Badge variant={s.variant}>{s.label}</Badge>
                {ver.status === 'RELEASED' && <span className="text-xs text-muted-foreground">used on the shop floor</span>}
                {ver.simulationStatus === 'PASS' && (
                  <Badge variant="success" className="text-xs">
                    Sim PASS{ver.simulationTool ? ` (${ver.simulationTool})` : ''}
                  </Badge>
                )}
                {ver.simulationStatus === 'FAIL' && (
                  <Badge variant="destructive" className="text-xs">Sim FAIL</Badge>
                )}
                {!!ver.setupPlan && (
                  <Badge variant="secondary" className="text-xs">Setup Plan</Badge>
                )}
              </div>
              <div className="flex gap-1">
                {ver.status !== 'OBSOLETE' && (
                  <Button variant="outline" size="sm"
                    onClick={() => navigate(`/engineering/nc-programs/${programId}/versions/${ver.id}`)}>
                    <ExternalLink className="mr-1 h-3.5 w-3.5" />Open
                  </Button>
                )}
                {url && (
                  <a href={url} target="_blank" rel="noreferrer">
                    <Button variant="ghost" size="sm" title="Download"><Download className="h-3.5 w-3.5" /></Button>
                  </a>
                )}
                {/* A version with a setup plan is proven by its prove-out run's first-off approval (version page) */}
                {manage && ver.status === 'DRAFT' && !ver.setupPlan && (
                  <Button variant="outline" size="sm" disabled={prove.isPending}
                    onClick={() => void confirmAction(`Mark v${ver.version} as proven? Do this after the first piece was made OK on the machine.`).then((ok) => ok && prove.mutate(ver.id))}>
                    <FlaskConical className="mr-1 h-3.5 w-3.5" />Mark Proven
                  </Button>
                )}
                {manage && ver.status === 'PROVEN' && (
                  <Button size="sm" disabled={release.isPending}
                    onClick={() => void confirmAction(`Release v${ver.version}? Operators get this version from now on.`).then((ok) => ok && release.mutate(ver.id))}>
                    <Rocket className="mr-1 h-3.5 w-3.5" />Release
                  </Button>
                )}
                {ver.status === 'RELEASED' && (
                  <RevertButton what="NC release" permission="engineering.revert" isPending={revert.isPending}
                    consequence={`v${ver.version} goes back to Proven and operators no longer get it. The earlier release is not brought back automatically.`}
                    onRevert={(reason) => revert.mutate({ versionId: ver.id, reason })} />
                )}
              </div>
            </div>
            {ver.notes && <p className="mt-1 text-xs text-muted-foreground">{ver.notes}</p>}
            <p className="mt-1 text-xs text-muted-foreground">
              Created {formatDateTime(ver.createdAt)}
              {ver.provenAt ? ` · proven ${formatDateTime(ver.provenAt)}` : ''}
              {ver.releasedAt ? ` · released ${formatDateTime(ver.releasedAt)}` : ''}
            </p>
          </div>
        )
      })}
    </div>
  )
}
