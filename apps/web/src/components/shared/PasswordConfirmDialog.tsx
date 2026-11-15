import { useEffect, useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FormField } from '@/components/shared/FormField'
import { PasswordInput } from '@/components/auth/PasswordInput'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  /** What happens, in plain words (shown above the password) */
  description: React.ReactNode
  confirmLabel?: string
  /** Gets the typed password; reject (throw) to keep the dialog open with the server's message */
  onConfirm: (password: string) => Promise<unknown>
}

const message = (e: unknown) =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? 'Not done — try again'

/**
 * Deleting sensitive master data (machines, items, customers…): the user types their own password again. The
 * server checks it (X-Confirm-Password), so this dialog is the explanation, not the protection.
 */
export function PasswordConfirmDialog({ open, onOpenChange, title, description, confirmLabel = 'Delete', onConfirm }: Props) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { if (!open) { setPassword(''); setError(null) } }, [open])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!password) { setError('Enter your password'); return }
    setBusy(true)
    setError(null)
    try {
      await onConfirm(password)
      onOpenChange(false)
    } catch (err) {
      setError(message(err))
      setPassword('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!busy) onOpenChange(o) }}>
      <DialogContent className="max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-red-100"><ShieldAlert className="h-5 w-5 text-red-600" /></div>
              <DialogTitle>{title}</DialogTitle>
            </div>
            <DialogDescription className="mt-2">{description}</DialogDescription>
          </DialogHeader>
          <FormField label="Your password" required error={error ?? undefined} hint="Sensitive master data: confirm it is you">
            <PasswordInput autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button type="submit" variant="destructive" disabled={busy || !password}>{busy ? 'Checking…' : confirmLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
