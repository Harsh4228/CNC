import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { KeyRound } from 'lucide-react'
import { FormField } from '@/components/shared/FormField'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { PasswordInput } from '@/components/auth/PasswordInput'

/** Sets or removes the PIN used on the tablet sign-in screen. The PIN is stored hashed and never shown again. */
export function TabletPinDialog({ open, onOpenChange, what, save, onSaved }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  what: string
  save: (pin: string | null) => Promise<unknown>
  onSaved?: () => void
}) {
  const [pin, setPin] = useState('')
  const [confirmRemove, setConfirmRemove] = useState(false)
  const close = (o: boolean) => { if (!o) { setPin(''); setConfirmRemove(false) } onOpenChange(o) }
  const set = useMutation({
    mutationFn: (value: string | null) => save(value),
    onSuccess: (_r, value) => { toast({ title: value === null ? 'Tablet PIN removed' : 'Tablet PIN set' }); onSaved?.(); close(false) },
    onError: (err: { response?: { data?: { message?: string } } }) =>
      toast({ title: 'PIN not saved', description: err?.response?.data?.message, variant: 'destructive' }),
  })
  const valid = /^\d{4,6}$/.test(pin)
  return (
    <Modal
      open={open}
      onOpenChange={close}
      title={`Tablet PIN: ${what}`}
      size="sm"
      footer={confirmRemove ? <>
        <Button type="button" variant="outline" onClick={() => setConfirmRemove(false)}>Keep PIN</Button>
        <Button type="button" variant="destructive" disabled={set.isPending} onClick={() => set.mutate(null)}>Remove PIN</Button>
      </> : <>
        <Button type="button" variant="outline" disabled={set.isPending} onClick={() => setConfirmRemove(true)}>Remove PIN</Button>
        <Button type="button" disabled={!valid || set.isPending} onClick={() => set.mutate(pin)}>Save PIN</Button>
      </>}
    >
      {confirmRemove
        ? <p className="text-sm">Remove the PIN? Tablet sign-in stops until a new one is set.</p>
        : <FormField label="New PIN" hint="4 to 6 digits. It can't be seen again, so a forgotten PIN is simply replaced.">
            <PasswordInput noun="PIN" inputMode="numeric" autoComplete="off" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} aria-label="New PIN" />
          </FormField>}
    </Modal>
  )
}

export function TabletPinButton({ what, save, onSaved }: { what: string; save: (pin: string | null) => Promise<unknown>; onSaved?: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}><KeyRound className="mr-2 h-4 w-4" />Tablet PIN</Button>
      <TabletPinDialog open={open} onOpenChange={setOpen} what={what} save={save} onSaved={onSaved} />
    </>
  )
}
