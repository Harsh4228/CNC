// Master → Machines → "Machine types": the company's own list (VMC, Turn mill, 5-axis…). Add by name; remove one
// that no machine, routing step or NC program uses (the API says which ones still use it).
import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { useMachineTypes } from '@/hooks/useMachineTypes'

export function MachineTypesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const qc = useQueryClient()
  const { types, isLoading } = useMachineTypes()
  const [name, setName] = useState('')
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['machine-types'] })
    void qc.invalidateQueries({ queryKey: ['machine-type-rates'] })
  }

  const add = useMutation({
    mutationFn: () => masterApi.createMachineType(name.trim()),
    onSuccess: (t) => { setName(''); refresh(); toast({ title: `${t.name} added` }) },
    onError: (e) => toast({ title: 'Could not add the type', description: apiMessage(e), variant: 'destructive' }),
  })
  const remove = useMutation({
    mutationFn: (code: string) => masterApi.deleteMachineType(code),
    onSuccess: () => { refresh(); toast({ title: 'Machine type removed' }) },
    onError: (e) => toast({ title: 'Could not remove it', description: apiMessage(e), variant: 'destructive' }),
  })

  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Machine types" size="md"
      description="The types you pick on a machine and on routing steps. A type still used by a machine, routing step or NC program cannot be removed.">
      <form className="mb-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) add.mutate() }}>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New type, e.g. 5-Axis VMC" maxLength={60} />
        <Button type="submit" disabled={!name.trim() || add.isPending}><Plus className="mr-1 h-4 w-4" />Add</Button>
      </form>
      {isLoading ? (
        <p className="py-6 text-center text-sm text-muted-foreground">Loading…</p>
      ) : types.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">No machine types yet — add the first one above.</p>
      ) : (
        <ul className="max-h-[50vh] divide-y overflow-y-auto rounded-md border">
          {types.map((t) => (
            <li key={t.code} className="flex items-center justify-between gap-2 px-3 py-2">
              <span className="text-sm">{t.name} <span className="ml-1 font-mono text-xs text-muted-foreground">{t.code}</span></span>
              <Button variant="ghost" size="icon" aria-label={`Remove ${t.name}`} disabled={remove.isPending}
                onClick={() => remove.mutate(t.code)}>
                <Trash2 className="h-4 w-4 text-destructive" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

/** "+ Add new type…" in a machine type dropdown: name it, it is added to the list and chosen */
export function AddMachineTypeDialog({ open, onOpenChange, onAdded }: {
  open: boolean; onOpenChange: (v: boolean) => void; onAdded: (t: { code: string; name: string }) => void
}) {
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const add = useMutation({
    mutationFn: () => masterApi.createMachineType(name.trim()),
    onSuccess: (t) => {
      void qc.invalidateQueries({ queryKey: ['machine-types'] })
      void qc.invalidateQueries({ queryKey: ['machine-type-rates'] })
      toast({ title: `${t.name} added` })
      onAdded(t)
      setName('')
      onOpenChange(false)
    },
    onError: (e) => toast({ title: 'Could not add the type', description: apiMessage(e), variant: 'destructive' }),
  })
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="New machine type" size="sm"
      footer={<Button disabled={!name.trim() || add.isPending} onClick={() => add.mutate()}>{add.isPending ? 'Adding…' : 'Add type'}</Button>}>
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) add.mutate() }}>
        <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. 5-Axis VMC" maxLength={60} />
      </form>
    </Modal>
  )
}
