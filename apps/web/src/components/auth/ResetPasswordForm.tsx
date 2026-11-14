import { useEffect, useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, KeyRound, Loader2, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/shared/FormField'
import { PasswordInput } from '@/components/auth/PasswordInput'
import { PasswordStrength } from '@/components/auth/PasswordStrength'
import { passwordProblem } from '@/lib/passwordPolicy'

interface Props {
  token: string
  /** Is the link still usable? (checked before the user types anything) */
  checkToken: (token: string) => Promise<boolean>
  submit: (token: string, newPassword: string) => Promise<unknown>
  signInPath: string
  forgotPath: string
}

const errorText = (e: unknown) =>
  (e as { response?: { data?: { message?: string; errors?: { message: string }[] } } })?.response?.data?.errors?.[0]?.message
  ?? (e as { response?: { data?: { message?: string } } })?.response?.data?.message
  ?? 'Could not set the password — try again'

/** "Set a new password" from an e-mailed link (staff and super admins share it). */
export function ResetPasswordForm({ token, checkToken, submit, signInPath, forgotPath }: Props) {
  const strengthId = useId()
  const [state, setState] = useState<'checking' | 'invalid' | 'form' | 'done'>(token ? 'checking' : 'invalid')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!token) return
    let alive = true
    checkToken(token).then((ok) => { if (alive) setState(ok ? 'form' : 'invalid') }, () => { if (alive) setState('invalid') })
    return () => { alive = false }
  }, [token, checkToken])

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const problem = passwordProblem(password)
    if (problem) { setError(problem); return }
    if (password !== confirm) { setError('The two passwords do not match'); return }
    setBusy(true)
    setError(null)
    try {
      await submit(token, password)
      setState('done')
    } catch (err) {
      const code = (err as { response?: { data?: { code?: string } } })?.response?.data?.code
      if (code === 'RESET_LINK_INVALID') setState('invalid')
      else setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  if (state === 'checking') {
    return <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Checking the link" /></div>
  }
  if (state === 'invalid') {
    return (
      <div className="space-y-4 text-center">
        <TriangleAlert className="mx-auto h-10 w-10 text-amber-600" />
        <h1 className="text-xl font-semibold">This link no longer works</h1>
        <p className="text-sm text-muted-foreground">Links to set a password work once, for 30 minutes. Ask for a new one.</p>
        <Button asChild className="w-full"><Link to={forgotPath}>Ask for a new link</Link></Button>
      </div>
    )
  }
  if (state === 'done') {
    return (
      <div className="space-y-4 text-center">
        <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
        <h1 className="text-xl font-semibold">Password set</h1>
        <p className="text-sm text-muted-foreground">Every other device was signed out. Sign in with your new password.</p>
        <Button asChild className="w-full"><Link to={signInPath}>Sign in</Link></Button>
      </div>
    )
  }
  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary"><KeyRound className="h-5 w-5" /></div>
        <div>
          <h1 className="text-xl font-semibold">Set a new password</h1>
          <p className="text-sm text-muted-foreground">Choose one you have not used here before.</p>
        </div>
      </div>
      <FormField label="New password" required>
        <PasswordInput autoComplete="new-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby={strengthId} />
      </FormField>
      <PasswordStrength password={password} id={strengthId} />
      <FormField label="Type it again" required error={confirm && password !== confirm ? 'Does not match' : undefined}>
        <PasswordInput autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </FormField>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" className="w-full" disabled={busy || !password || !confirm}>
        {busy ? 'Saving…' : 'Set password'}
      </Button>
    </form>
  )
}
