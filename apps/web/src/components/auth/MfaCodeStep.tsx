import { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'

interface Props {
  /** Sends the code; rejects with the server's message when wrong */
  onSubmit: (code: string) => Promise<unknown>
  onCancel: () => void
  compact?: boolean
}

const message = (e: unknown) =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? 'Could not check the code — try again'

/**
 * Second step of a sign-in with two-step sign-in on: the 6-digit code from the authenticator app, or one of the
 * recovery codes. `autocomplete="one-time-code"` lets phones offer the code; pasting works.
 */
export function MfaCodeStep({ onSubmit, onCancel, compact }: Props) {
  const [code, setCode] = useState('')
  const [recovery, setRecovery] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const c = code.trim()
    if (!c) { setError('Enter the code'); return }
    setBusy(true)
    setError(null)
    try {
      await onSubmit(c)
    } catch (err) {
      setError(message(err))
      setCode('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {!compact && (
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary"><ShieldCheck className="h-5 w-5" /></div>
          <div>
            <h2 className="text-lg font-semibold">Two-step sign-in</h2>
            <p className="text-sm text-muted-foreground">
              {recovery ? 'Enter one of your recovery codes. Each works once.' : 'Enter the 6-digit code from your authenticator app.'}
            </p>
          </div>
        </div>
      )}
      <FormField label={recovery ? 'Recovery code' : 'Code'} required error={error ?? undefined}>
        <Input
          key={recovery ? 'recovery' : 'totp'}
          autoFocus
          value={code}
          onChange={(e) => setCode(recovery ? e.target.value.toUpperCase() : e.target.value.replace(/\D/g, '').slice(0, 6))}
          inputMode={recovery ? 'text' : 'numeric'}
          autoComplete="one-time-code"
          autoCapitalize={recovery ? 'characters' : 'none'}
          spellCheck={false}
          placeholder={recovery ? 'XXXX-XXXX' : '123456'}
          className="text-center font-mono text-lg tracking-[0.3em]"
          maxLength={recovery ? 12 : 6}
        />
      </FormField>
      <Button type="submit" className="w-full" disabled={busy || (!recovery && code.length !== 6)}>
        {busy ? 'Checking…' : 'Verify and sign in'}
      </Button>
      <div className="flex items-center justify-between text-sm">
        <button type="button" className="text-primary hover:underline" onClick={() => { setRecovery((r) => !r); setCode(''); setError(null) }}>
          {recovery ? 'Use the app code instead' : 'Lost your phone? Use a recovery code'}
        </button>
        <button type="button" className="text-muted-foreground hover:text-foreground" onClick={onCancel}>Back</button>
      </div>
      {recovery && (
        <p className="text-xs text-muted-foreground">No recovery codes either? Ask your administrator to reset your 2-step sign-in.</p>
      )}
    </form>
  )
}
