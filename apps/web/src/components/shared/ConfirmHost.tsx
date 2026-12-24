// Shows the question asked through confirmAction() (lib/confirmAction.ts) in the shared ConfirmDialog
import { useSyncExternalStore } from 'react'
import { ConfirmDialog } from './ConfirmDialog'
import { confirmStore, splitQuestion } from '@/lib/confirmAction'

export function ConfirmHost() {
  const request = useSyncExternalStore(confirmStore.subscribe, confirmStore.get, confirmStore.get)
  const q = splitQuestion(request?.message ?? '')
  return (
    <ConfirmDialog open={!!request} onOpenChange={(open) => { if (!open) confirmStore.settle(false) }}
      title={q.title} description={q.description} confirmLabel={q.confirmLabel} cancelLabel="Cancel"
      variant={q.destructive ? 'destructive' : 'default'}
      onConfirm={() => confirmStore.settle(true)} />
  )
}
