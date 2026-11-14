import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Building2, MailCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import { authApi } from '@/lib/api'
import { getCompanyCode, setCompanyCode, lookupCompany, normalizeCode, isValidCode, type CompanyLookup } from '@/lib/company'

/**
 * Forgot password (staff). The answer never says whether the login exists (the server answers the same for every
 * request); accounts with an e-mail get a 30-minute link, everyone else is told to ask HR / their admin.
 */
export default function ForgotPassword() {
  const [fromAddress, setFromAddress] = useState<CompanyLookup | null>(null)
  const [company, setCompany] = useState(getCompanyCode() ?? '')
  const [login, setLogin] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { void lookupCompany().then((c) => { if (c) { setFromAddress(c); setCompany(c.code) } }) }, [])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const code = normalizeCode(company)
    if (!isValidCode(code)) { setError('Enter your company code'); return }
    if (!login.trim()) { setError('Enter your username or e-mail'); return }
    setBusy(true)
    setError(null)
    try {
      setCompanyCode(code)
      await authApi.forgotPassword(login.trim())
      setSent(true)
    } catch (err) {
      setError((err as { response?: { data?: { message?: string } } })?.response?.data?.message ?? 'Could not send the request — try again')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-screen w-full items-center justify-center p-4">
      <div className="w-full max-w-sm space-y-5 rounded-xl border bg-card p-6 shadow-sm">
        {sent ? (
          <div className="space-y-4 text-center" role="status">
            <MailCheck className="mx-auto h-10 w-10 text-primary" />
            <h1 className="text-xl font-semibold">Check your e-mail</h1>
            <p className="text-sm text-muted-foreground">
              If this account has an e-mail address, a link to set a new password is on its way. It works for 30 minutes.
            </p>
            <p className="text-sm text-muted-foreground">
              Accounts that sign in with an employee ID usually have <b>no e-mail</b>, so no link is sent. Then ask your HR or
              administrator for a one-time password. After signing in, add your e-mail in <b>Profile → E-mail for password resets</b>
              so you can do this yourself next time.
            </p>
            <Button asChild variant="outline" className="w-full"><Link to="/login">Back to sign in</Link></Button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4" noValidate>
            <div>
              <h1 className="text-xl font-semibold">Forgot your password?</h1>
              <p className="mt-1 text-sm text-muted-foreground">We will e-mail you a link to set a new one.</p>
            </div>
            {fromAddress ? (
              <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
                <Building2 className="h-4 w-4 text-muted-foreground" />
                <span>{fromAddress.name}</span>
              </div>
            ) : (
              <FormField label="Company code" required>
                <Input value={company} onChange={(e) => setCompany(e.target.value)} autoComplete="organization" autoCapitalize="none" spellCheck={false} placeholder="e.g. acme-precision" />
              </FormField>
            )}
            <FormField label="Username or e-mail" required>
              <Input value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus placeholder="e.g. MGR123456 or you@company.com" />
            </FormField>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button type="submit" className="w-full" disabled={busy}>{busy ? 'Sending…' : 'Send link'}</Button>
            <Link to="/login" className="flex items-center justify-center gap-1 text-sm text-muted-foreground hover:text-foreground">
              <ArrowLeft className="h-4 w-4" /> Back to sign in
            </Link>
          </form>
        )}
      </div>
    </div>
  )
}
