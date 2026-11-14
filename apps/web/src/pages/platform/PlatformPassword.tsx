import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft, MailCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import { ResetPasswordForm } from '@/components/auth/ResetPasswordForm'
import { platformApi, errorMessage } from '@/lib/platformApi'

const Frame = ({ children }: { children: React.ReactNode }) => (
  <div className="flex min-h-screen items-center justify-center bg-muted/30 p-4">
    <div className="w-full max-w-sm rounded-xl border bg-card p-6 shadow-sm">{children}</div>
  </div>
)

/** Super admin: forgot password (same answer whether the e-mail is an admin or not). */
export function PlatformForgotPassword() {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await platformApi.forgotPassword(email)
      setSent(true)
    } catch (err) {
      setError(errorMessage(err, 'Could not send the request — try again'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Frame>
      {sent ? (
        <div className="space-y-4 text-center" role="status">
          <MailCheck className="mx-auto h-10 w-10 text-primary" />
          <h1 className="text-xl font-semibold">Check your e-mail</h1>
          <p className="text-sm text-muted-foreground">If this is a super admin e-mail, a link to set a new password is on its way. It works for 30 minutes.</p>
          <Button asChild variant="outline" className="w-full"><Link to="/platform/login">Back to sign in</Link></Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div>
            <h1 className="text-xl font-semibold">Forgot your password?</h1>
            <p className="mt-1 text-sm text-muted-foreground">We will e-mail you a link to set a new one.</p>
          </div>
          <FormField label="E-mail" required>
            <Input type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
          </FormField>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="submit" className="w-full" disabled={busy || !email.trim()}>{busy ? 'Sending…' : 'Send link'}</Button>
          <Link to="/platform/login" className="flex items-center justify-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" /> Back to sign in
          </Link>
        </form>
      )}
    </Frame>
  )
}

/** Super admin: set a new password from the e-mailed link. */
export function PlatformResetPassword() {
  const [params] = useSearchParams()
  return (
    <Frame>
      <ResetPasswordForm
        token={params.get('token') ?? ''}
        checkToken={platformApi.resetLinkValid}
        submit={platformApi.resetPassword}
        signInPath="/platform/login"
        forgotPath="/platform/forgot-password"
      />
    </Frame>
  )
}
