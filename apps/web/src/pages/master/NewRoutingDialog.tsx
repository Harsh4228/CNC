import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import type { Routing } from '@/types'

interface NewRoutingDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Called with the new routing instead of opening the routing editor page (e.g. inline editors). */
  onCreated?: (routing: Routing) => void
  /** Pre-select an item (e.g. when opened from the item page). */
  itemId?: string
}

/**
 * Creates a new routing revision for an item and opens it in the routing editor.
 * If the item already has a routing, the new one becomes the next (active) revision and can copy its steps.
 */
export function NewRoutingDialog({ open, onOpenChange, itemId: initialItemId, onCreated }: NewRoutingDialogProps) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [itemId, setItemId] = useState('')
  const [copyFromCurrent, setCopyFromCurrent] = useState(true)

  useEffect(() => {
    if (open) { setItemId(initialItemId ?? ''); setCopyFromCurrent(true) }
  }, [open, initialItemId])

  // The item's active routing, or null
  const { data: current, isFetching } = useQuery<Routing | null>({
    queryKey: ['item-routings', itemId],
    queryFn: () => masterApi.getItemRoutings(itemId),
    enabled: open && !!itemId,
  })
  const currentOps = current?.operations?.length ?? 0
  const canCopy = !!current && currentOps > 0

  const mutation = useMutation({
    mutationFn: (): Promise<Routing> => masterApi.createItemRouting(itemId, { copyFromCurrent: canCopy && copyFromCurrent }),
    onSuccess: (routing) => {
      qc.invalidateQueries({ queryKey: ['routings'] })
      qc.invalidateQueries({ queryKey: ['item-routings'] })
      toast({ title: `Routing Rev ${routing.revision} created`, description: 'Add or adjust the operation steps, then approve it.' })
      onOpenChange(false)
      if (onCreated) onCreated(routing)
      else navigate(`/master/routings/${routing.id}`)
    },
    onError: (e: any) => toast({ title: 'Could not create routing', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="New Routing"
      description="Pick the item. The routing opens in the editor, where you add operation steps, tools and quality checks."
      footer={<>
        <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button onClick={() => mutation.mutate()} disabled={!itemId || isFetching || mutation.isPending}>
          {mutation.isPending ? 'Creating...' : 'Create & Edit'}
        </Button>
      </>}
    >
      <div className="space-y-4">
        <FormField label="Item" required>
          <ItemCombobox value={itemId} onChange={(id) => setItemId(id)} />
        </FormField>

        {itemId && !isFetching && (current ? (
          <div className="space-y-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm dark:border-amber-900 dark:bg-amber-950/30">
            <p className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>
                This item already has <b>Rev {current.revision}</b> ({currentOps} step{currentOps === 1 ? '' : 's'}, {current.status.toLowerCase()}).
                The new routing becomes <b>Rev {Number(current.revision) + 1}</b> and replaces it as the active routing; Rev {current.revision} is kept in history.
              </span>
            </p>
            {canCopy && (
              <label className="flex items-center gap-2">
                <Checkbox checked={copyFromCurrent} onCheckedChange={(v) => setCopyFromCurrent(!!v)} />
                Copy all steps (with tools and gauges) from Rev {current.revision}
              </label>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No routing yet — this will be Rev 1 (draft).</p>
        ))}
      </div>
    </Modal>
  )
}
