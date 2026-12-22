/** CAD parts: the parts made in the modeller (feature trees). A new one starts empty and opens the modeller. */
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Box } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { EmptyState } from '@/components/shared/EmptyState'
import { FormField } from '@/components/shared/FormField'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { Modal } from '@/components/shared/Modal'
import { PageHeader } from '@/components/shared/PageHeader'
import { usePermissions } from '@/hooks/usePermissions'
import { cadApi } from '@/lib/api'
import { emptyDoc } from '@/lib/cad/cadDoc'
import { apiMessage } from '@/lib/errors'
import { formatDateTime } from '@/lib/utils'

export default function CadParts() {
  const navigate = useNavigate()
  const canUse = usePermissions().can('cam.use')
  const [creating, setCreating] = useState(false)
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['cad-models'], queryFn: () => cadApi.list() })

  return (
    <div>
      <PageHeader
        title="CAD modeller"
        description="Make a 3D part from sketches and features, then send it to CAM as a STEP model."
        backHref="/cam"
        actions={canUse ? <Button onClick={() => setCreating(true)}><Plus className="mr-2 h-4 w-4" />New part</Button> : undefined}
      />
      {isLoading && <LoadingSpinner />}
      {error && <p className="text-sm text-destructive">{apiMessage(error)} <Button variant="link" onClick={() => { void refetch() }}>Retry</Button></p>}
      {data && data.length === 0 && <EmptyState icon={Box} title="No CAD parts yet" description="Start a new part with the button above." />}
      {data && data.length > 0 && (
        <ul className="divide-y rounded-md border">
          {data.map(m => (
            <li key={m.id}>
              <button type="button" className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-muted/50" onClick={() => navigate(`/cam/cad/${m.id}`)}>
                <span className="font-medium">{m.name}</span>
                <span className="text-xs text-muted-foreground">{m.stepMadeAt ? `STEP made ${formatDateTime(m.stepMadeAt)} · ` : 'No STEP yet · '}saved {formatDateTime(m.updatedAt)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {creating && <NewPart onClose={() => setCreating(false)} />}
    </div>
  )
}

function NewPart({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [itemId, setItemId] = useState('')
  const create = useMutation({
    mutationFn: () => cadApi.create({ name: name.trim(), itemId: itemId || null, doc: emptyDoc() }),
    onSuccess: (m) => { qc.invalidateQueries({ queryKey: ['cad-models'] }); navigate(`/cam/cad/${m.id}`) },
    onError: (e) => toast({ title: 'Could not create the part', description: apiMessage(e), variant: 'destructive' }),
  })
  return (
    <Modal open onOpenChange={o => { if (!o && !create.isPending) onClose() }} title="New CAD part" description="Name it now. You build it feature by feature on the next screen.">
      <form className="space-y-3" onSubmit={e => { e.preventDefault(); if (name.trim()) create.mutate() }}>
        <FormField label="Part name" required><Input autoFocus value={name} maxLength={200} onChange={e => setName(e.target.value)} /></FormField>
        <FormField label="Item" hint="Optional. It links the STEP model to the item's drawings and routing.">
          <ItemCombobox value={itemId} onChange={setItemId} />
        </FormField>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={create.isPending}>Cancel</Button>
          <Button type="submit" disabled={!name.trim() || create.isPending}>{create.isPending ? 'Creating…' : 'Create'}</Button>
        </div>
      </form>
    </Modal>
  )
}
