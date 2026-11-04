import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Copy } from 'lucide-react'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { masterApi } from '@/lib/api'
import type { RoutingOperation } from '@/types'

/** Picks another part and hands over its operations; nothing is saved until the routing is saved. */
export function CopyStepsDialog({ open, currentItemId, onOpenChange, onCopy }: {
  open: boolean
  currentItemId: string
  onOpenChange: (open: boolean) => void
  onCopy: (steps: RoutingOperation[]) => void
}) {
  const [itemId, setItemId] = useState('')
  const { data, isFetching, isError } = useQuery({
    queryKey: ['routing-to-copy', itemId],
    queryFn: () => masterApi.getItemRouting(itemId),
    enabled: open && !!itemId && itemId !== currentItemId,
  })
  const steps: RoutingOperation[] = itemId && itemId !== currentItemId ? data?.operations ?? [] : []
  const close = () => { setItemId(''); onOpenChange(false) }

  return (
    <Modal
      open={open}
      onOpenChange={(o) => { if (!o) close() }}
      title="Copy operations from another part"
      size="md"
      footer={<>
        <Button type="button" variant="outline" onClick={close}>Cancel</Button>
        <Button type="button" disabled={!steps.length} onClick={() => { onCopy(steps); close() }}>
          <Copy className="mr-2 h-4 w-4" />Copy {steps.length || ''} operation{steps.length === 1 ? '' : 's'}
        </Button>
      </>}
    >
      <div className="space-y-3 text-sm">
        <ItemCombobox value={itemId} onChange={setItemId} placeholder="Pick the part to copy from..." />
        {itemId === currentItemId && <p className="text-destructive">This is the part you are editing. Pick another one.</p>}
        {isError && <p className="text-destructive">Could not load that part's routing.</p>}
        {!!itemId && itemId !== currentItemId && !isFetching && !isError && !steps.length && <p className="text-muted-foreground">That part has no operations yet.</p>}
        {steps.length > 0 && (
          <ol className="divide-y rounded-lg border">
            {steps.map((s, i) => <li key={s.id} className="px-3 py-2">{i + 1}. {s.operation?.name ?? 'Operation'}{s.tools?.length ? ` · ${s.tools.length} tool${s.tools.length === 1 ? '' : 's'}` : ''}</li>)}
          </ol>
        )}
        <p className="text-xs text-muted-foreground">
          They are added after the operations already here, with their timing, tools, inserts and quality checks. Files are not copied. Nothing changes until you save.
        </p>
      </div>
    </Modal>
  )
}
