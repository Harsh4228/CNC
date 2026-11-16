import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, ChevronUp, Edit2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import { errorMessage } from '@/lib/platformApi'
import { cn } from '@/lib/utils'

// ─── Types ────────────────────────────────────────────────────────────────────

interface SetupFeature {
  id: string
  type: string
  description: string
  status: 'AI_GENERATED' | 'NEEDS_CAM'
  toolRecommendation?: string | null
  notes?: string | null
}

interface SetupOperation {
  opNo: string | number
  machineType: string
  clamping: string
  workOffset: string
  workZero: string
  stockDimensions?: string | null
  features: SetupFeature[]
}

interface SetupPlan {
  assumptions?: string[]
  operations: SetupOperation[]
}

interface SetupPlanPanelProps {
  programId: string
  versionId: string
  setupPlan: unknown
  /** If the plan is already approved, show in read-only collapsed view */
  approved?: boolean
  onApproved?: () => void
}

// ─── Feature badge ────────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: 'AI_GENERATED' | 'NEEDS_CAM' }) {
  if (status === 'AI_GENERATED') {
    return <Badge className="text-xs bg-blue-100 text-blue-800 border-blue-200 hover:bg-blue-100">AI Generated</Badge>
  }
  return <Badge className="text-xs bg-orange-100 text-orange-800 border-orange-200 hover:bg-orange-100">Needs CAM</Badge>
}

// ─── Component ────────────────────────────────────────────────────────────────

export function SetupPlanPanel({ programId, versionId, setupPlan, approved = false, onApproved }: SetupPlanPanelProps) {
  const qc = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [collapsed, setCollapsed] = useState(approved)
  const [localPlan, setLocalPlan] = useState<SetupPlan>(() => {
    if (!setupPlan || typeof setupPlan !== 'object') return { operations: [] }
    return setupPlan as SetupPlan
  })

  const approveMutation = useMutation({
    mutationFn: () => engineeringApi.approveSetupPlan(programId, versionId, localPlan),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['nc-version-detail'] })
      toast({ title: 'Setup plan approved', description: 'You can now review the G-code.' })
      setEditing(false)
      onApproved?.()
    },
    onError: (e: unknown) => toast({ title: 'Failed to approve', description: errorMessage(e), variant: 'destructive' }),
  })

  const updateFeatureStatus = (opIdx: number, featIdx: number, status: 'AI_GENERATED' | 'NEEDS_CAM') => {
    setLocalPlan(prev => {
      const ops = prev.operations.map((op, oi) => {
        if (oi !== opIdx) return op
        return {
          ...op,
          features: op.features.map((f, fi) => fi === featIdx ? { ...f, status } : f),
        }
      })
      return { ...prev, operations: ops }
    })
  }

  const updateFeatureNote = (opIdx: number, featIdx: number, notes: string) => {
    setLocalPlan(prev => {
      const ops = prev.operations.map((op, oi) => {
        if (oi !== opIdx) return op
        return {
          ...op,
          features: op.features.map((f, fi) => fi === featIdx ? { ...f, notes } : f),
        }
      })
      return { ...prev, operations: ops }
    })
  }

  const needsCamCount = localPlan.operations.flatMap(op => op.features).filter(f => f.status === 'NEEDS_CAM').length

  if (approved && collapsed) {
    return (
      <Card>
        <CardHeader className="py-3 px-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Check className="h-4 w-4 text-green-600" />
              <CardTitle className="text-sm font-medium">Setup Plan — Approved</CardTitle>
              <Badge variant="success" className="text-xs">
                {localPlan.operations.length} operation{localPlan.operations.length !== 1 ? 's' : ''}
              </Badge>
              {needsCamCount > 0 && (
                <Badge className="text-xs bg-orange-100 text-orange-800 border-orange-200 hover:bg-orange-100">
                  {needsCamCount} needs CAM
                </Badge>
              )}
            </div>
            <Button variant="ghost" size="sm" onClick={() => setCollapsed(false)}>
              <ChevronDown className="h-4 w-4" />Show
            </Button>
          </div>
        </CardHeader>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader className="py-3 px-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CardTitle className="text-sm font-medium">Setup Plan</CardTitle>
            {needsCamCount > 0 && (
              <Badge className="text-xs bg-orange-100 text-orange-800 border-orange-200 hover:bg-orange-100">
                {needsCamCount} feature{needsCamCount !== 1 ? 's' : ''} need CAM code
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-2">
            {approved && (
              <Button variant="ghost" size="sm" onClick={() => setCollapsed(true)}>
                <ChevronUp className="h-4 w-4" />Collapse
              </Button>
            )}
            {!editing && (
              <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
                <Edit2 className="mr-1 h-3.5 w-3.5" />Edit
              </Button>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 px-4 pb-4">
        {/* Assumptions */}
        {localPlan.assumptions && localPlan.assumptions.length > 0 && (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 space-y-1">
            <p className="font-semibold">Assumptions</p>
            {localPlan.assumptions.map((a, i) => (
              <p key={i}>• {a}</p>
            ))}
          </div>
        )}

        {/* Operations */}
        {localPlan.operations.map((op, opIdx) => (
          <div key={opIdx} className="rounded-md border p-3 space-y-3">
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-3">
              <div>
                <span className="font-semibold text-muted-foreground uppercase tracking-wide">Op</span>
                <p className="font-mono">{op.opNo}</p>
              </div>
              <div>
                <span className="font-semibold text-muted-foreground uppercase tracking-wide">Machine</span>
                <p>{op.machineType}</p>
              </div>
              <div>
                <span className="font-semibold text-muted-foreground uppercase tracking-wide">Work Offset</span>
                <p className="font-mono">{op.workOffset}</p>
              </div>
              <div className="sm:col-span-2">
                <span className="font-semibold text-muted-foreground uppercase tracking-wide">Clamping</span>
                <p>{op.clamping}</p>
              </div>
              <div>
                <span className="font-semibold text-muted-foreground uppercase tracking-wide">Work Zero</span>
                <p>{op.workZero}</p>
              </div>
              {op.stockDimensions && (
                <div className="sm:col-span-3">
                  <span className="font-semibold text-muted-foreground uppercase tracking-wide">Stock</span>
                  <p>{op.stockDimensions}</p>
                </div>
              )}
            </div>

            {/* Features */}
            {op.features.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Features</p>
                {op.features.map((feat, featIdx) => (
                  <div key={feat.id ?? featIdx} className={cn(
                    'rounded border px-3 py-2 text-xs space-y-1',
                    feat.status === 'NEEDS_CAM' ? 'border-orange-200 bg-orange-50/50' : 'border-blue-200 bg-blue-50/50',
                  )}>
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge variant="outline" className="text-xs font-mono">{feat.type}</Badge>
                      <StatusBadge status={feat.status} />
                      {editing && (
                        <button
                          type="button"
                          className="ml-auto text-xs underline text-muted-foreground hover:text-foreground"
                          onClick={() => updateFeatureStatus(opIdx, featIdx, feat.status === 'AI_GENERATED' ? 'NEEDS_CAM' : 'AI_GENERATED')}
                        >
                          Toggle status
                        </button>
                      )}
                    </div>
                    <p>{feat.description}</p>
                    {feat.toolRecommendation && (
                      <p className="text-muted-foreground">Tool: {feat.toolRecommendation}</p>
                    )}
                    {editing ? (
                      <Textarea
                        value={feat.notes ?? ''}
                        onChange={e => updateFeatureNote(opIdx, featIdx, e.target.value)}
                        rows={2}
                        placeholder="Add a note for this feature…"
                        className="text-xs"
                      />
                    ) : feat.notes ? (
                      <p className="text-muted-foreground italic">{feat.notes}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}

        {/* Actions */}
        <div className="flex justify-end gap-2 pt-1">
          {editing && (
            <Button variant="outline" size="sm" onClick={() => setEditing(false)}>Cancel</Button>
          )}
          {!approved && (
            <Button size="sm" disabled={approveMutation.isPending} onClick={() => approveMutation.mutate()}>
              <Check className="mr-1 h-3.5 w-3.5" />
              {approveMutation.isPending ? 'Approving…' : 'Approve Setup Plan'}
            </Button>
          )}
          {approved && editing && (
            <Button size="sm" disabled={approveMutation.isPending} onClick={() => approveMutation.mutate()}>
              <Check className="mr-1 h-3.5 w-3.5" />
              {approveMutation.isPending ? 'Saving…' : 'Save Changes'}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
