import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle, Rocket, FileSearch, EyeOff } from 'lucide-react'
import { RevertButton, useEditMode } from '@/components/shared/EditMode'
import { useEditAction } from '@/components/shared/editModeContext'
import { usePermissions } from '@/hooks/usePermissions'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi, masterApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import type { DrawingConflict, Item } from '@/types'
import { apiMessage } from '@/lib/errors'
import { confirmAction } from '@/lib/confirmAction'

const errMsg = (e: unknown) => apiMessage(e)

/**
 * DRAFT → RELEASED. Release needs an approved primary drawing and an approved routing; only released
 * items can be quoted or put into a batch.
 */
export function ItemReleaseBar({ item }: { item: Item }) {
  const qc = useQueryClient()
  // Release shows to everyone who may change items; in View mode a click switches to Edit mode first
  const canRelease = usePermissions().can('items.edit')
  const withEdit = useEditAction()
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['item', item.id] })
    qc.invalidateQueries({ queryKey: ['items'] })
  }
  const release = useMutation({
    mutationFn: () => masterApi.releaseItem(item.id),
    onSuccess: () => { refresh(); toast({ title: 'Item released', description: 'It can now be quoted and produced.' }) },
    onError: (e) => toast({ title: 'Cannot release yet', description: errMsg(e), variant: 'destructive' }),
  })
  const unrelease = useMutation({
    mutationFn: (reason: string) => masterApi.unreleaseItem(item.id, reason),
    onSuccess: () => { refresh(); toast({ title: 'Item is back to draft' }) },
    onError: (e) => toast({ title: 'Error', description: errMsg(e), variant: 'destructive' }),
  })

  const released = item.status === 'RELEASED'
  const blockers = item.releaseBlockers ?? []
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 rounded-md border px-4 py-3 text-sm ${released ? 'border-green-200 bg-green-50' : 'border-amber-200 bg-amber-50'}`}>
      <div className="space-y-1">
        <p className="flex items-center gap-2 font-medium">
          {released
            ? <><CheckCircle className="h-4 w-4 text-green-600" />Released{item.releasedAt ? ` ${formatDate(item.releasedAt)}` : ''} — can be quoted and produced</>
            : <><AlertTriangle className="h-4 w-4 text-amber-600" />Draft — not yet available for quotes or batches</>}
        </p>
        {!released && blockers.length > 0 && (
          <ul className="ml-6 list-disc text-xs text-amber-900">{blockers.map(b => <li key={b}>{b}</li>)}</ul>
        )}
      </div>
      {released ? (
        <RevertButton what="item release" permission="items.revert" isPending={unrelease.isPending}
          consequence="The item goes back to Draft: it cannot be quoted or put into a batch until it is released again."
          onRevert={(reason) => unrelease.mutate(reason)} />
      ) : canRelease ? (
        <Button size="sm" disabled={release.isPending || blockers.length > 0} title={blockers.length ? blockers.join(' · ') : undefined}
          onClick={() => void confirmAction('Release the item? It can then be quoted and produced.').then((ok) => ok && withEdit(() => release.mutate())())}>
          <Rocket className="mr-1 h-3.5 w-3.5" />Release Item
        </Button>
      ) : null}
    </div>
  )
}

/**
 * "Drawing vs Item": where the primary drawing's reading disagrees with (or would fill) the item.
 * Nothing changes on the item until the user picks the fields to take over. Secondary drawings never count.
 */
export function DrawingConflictsCard({ itemId }: { itemId: string }) {
  const qc = useQueryClient()
  const { editing } = useEditMode()
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const { data } = useQuery<{ drawing: { drawingNo: string; revision: string } | null; hasReading: boolean; conflicts: DrawingConflict[] }>({
    queryKey: ['drawing-conflicts', itemId],
    queryFn: () => engineeringApi.getDrawingConflicts(itemId),
  })
  const apply = useMutation({
    mutationFn: () => engineeringApi.applyDrawingFields(itemId, [...picked]),
    onSuccess: () => {
      setPicked(new Set())
      qc.invalidateQueries({ queryKey: ['drawing-conflicts', itemId] })
      qc.invalidateQueries({ queryKey: ['item', itemId] })
      toast({ title: 'Item updated from the drawing' })
    },
    onError: (e) => toast({ title: 'Error', description: errMsg(e), variant: 'destructive' }),
  })

  const conflicts = data?.conflicts ?? []
  // "Hide": kept on this device until the drawing or one of the differences changes
  const hideKey = `drawing-conflicts-hidden:${itemId}`
  const signature = JSON.stringify([data?.drawing, conflicts.map(c => [c.field, c.drawingValue, c.itemValue])])
  const [hiddenSig, setHiddenSig] = useState<string | null>(() => { try { return localStorage.getItem(hideKey) } catch { return null } })
  const setHidden = (hide: boolean) => {
    try { if (hide) localStorage.setItem(hideKey, signature); else localStorage.removeItem(hideKey) } catch { /* not kept: hidden for now only */ }
    setHiddenSig(hide ? signature : null)
  }
  if (!data?.hasReading || conflicts.length === 0) return null
  if (hiddenSig === signature) {
    return (
      <button type="button" className="text-xs text-muted-foreground hover:text-foreground hover:underline" onClick={() => setHidden(false)}>
        Drawing vs Item: {conflicts.length} difference{conflicts.length === 1 ? '' : 's'} hidden — show
      </button>
    )
  }
  const toggle = (f: string) => setPicked(prev => {
    const next = new Set(prev)
    if (next.has(f)) next.delete(f)
    else next.add(f)
    return next
  })

  return (
    <Card className="border-amber-200">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <FileSearch className="h-4 w-4 text-amber-600" />
          Drawing vs Item
          {data.drawing && <span className="text-sm font-normal text-muted-foreground">— primary drawing {data.drawing.drawingNo} Rev {data.drawing.revision}</span>}
          <Button variant="ghost" size="sm" className="ml-auto h-7 gap-1 text-xs font-normal text-muted-foreground" title="Hide until the drawing or a difference changes" onClick={() => setHidden(true)}>
            <EyeOff className="h-3.5 w-3.5" />Hide
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">The drawing reading differs from the item. {editing ? 'Tick what to take over from the drawing; the rest stays as it is.' : 'Click "Edit" at the top to take values over from the drawing.'}</p>
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground">
            <th className="w-8 pb-1"></th>
            <th className="pb-1 font-medium">Field</th>
            <th className="pb-1 font-medium">Item now</th>
            <th className="pb-1 font-medium">Drawing says</th>
          </tr></thead>
          <tbody className="divide-y">
            {conflicts.map(c => (
              <tr key={c.field}>
                <td className="py-1.5"><Checkbox checked={picked.has(c.field)} disabled={!editing} onCheckedChange={() => toggle(c.field)} /></td>
                <td className="py-1.5">
                  {c.label}
                  <Badge variant={c.kind === 'DIFFERENT' ? 'warning' : 'outline'} className="ml-2 text-2xs">{c.kind === 'DIFFERENT' ? 'different' : 'missing on item'}</Badge>
                </td>
                <td className="py-1.5 text-muted-foreground">{c.itemValue ?? '—'}</td>
                <td className="py-1.5 font-medium">{c.drawingValue}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {editing && <div className="flex justify-end">
          <Button size="sm" disabled={!picked.size || apply.isPending} onClick={() => apply.mutate()}>
            Use drawing value{picked.size > 1 ? 's' : ''} ({picked.size})
          </Button>
        </div>}
      </CardContent>
    </Card>
  )
}
