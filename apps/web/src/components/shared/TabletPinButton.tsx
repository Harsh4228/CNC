import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { KeyRound } from 'lucide-react'
import { FormField } from '@/components/shared/FormField'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'

/** Sets or removes the PIN used on the tablet sign-in screen. The PIN is stored hashed and never shown again. */
export function TabletPinButton({ what, save }: { what: string; save: (pin: string | null) => Promise<unknown> }) {
  const [open, setOpen] = useState(false)
  const [pin, setPin] = useState('')
  const set = useMutation({
    mutationFn: (value: string | null) => save(value),
    onSuccess: (_r, value) => { toast({ title: value === null ? 'Tablet PIN removed' : 'Tablet PIN set' }); setOpen(false) },
    onError: (err: { response?: { data?: { message?: string } } }) =>
      toast({ title: 'PIN not saved', description: err?.response?.data?.message, variant: 'destructive' }),
  })
  const valid = /^\d{4,6}$/.test(pin)
  return (
    <>
      <Button type="button" variant="outline" onClick={() => { setPin(''); setOpen(true) }}><KeyRound className="mr-2 h-4 w-4" />Tablet PIN</Button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title={`Tablet PIN: ${what}`}
        size="sm"
        footer={<>
          <Button type="button" variant="outline" disabled={set.isPending} onClick={() => window.confirm('Remove the PIN? Tablet sign-in stops until a new one is set.') && set.mutate(null)}>Remove PIN</Button>
          <Button type="button" disabled={!valid || set.isPending} onClick={() => set.mutate(pin)}>Save PIN</Button>
        </>}
      >
        <FormField label="New PIN" hint="4 to 6 digits. It can't be seen again, so a forgotten PIN is simply replaced.">
          <Input type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} aria-label="New PIN" />
        </FormField>
      </Modal>
    </>
  )
}
