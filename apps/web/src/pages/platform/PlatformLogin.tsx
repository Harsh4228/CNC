import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { PasswordInput } from '@/components/auth/PasswordInput'
import { useQueryClient } from '@tanstack/react-query'
import { ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import { platformApi, errorMessage, type PlatformAdmin } from '@/lib/platformApi'
import { MfaCodeStep } from '@/components/auth/MfaCodeStep'
import { BrandLogo } from '@/components/shared/BrandLogo'

export default function PlatformLogin() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [params] = useSearchParams()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [mfaToken, setMfaToken] = useState<string | null>(null)

  const done = (me: PlatformAdmin) => {
    qc.setQueryData(['platform', 'me'], me)
    const next = params.get('next')
    navigate(next?.startsWith('/platform') ? next : '/platform', { replace: true })
  }

  if (mfaToken) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-muted/30 p-4">
        <div className="w-full max-w-sm rounded-xl border bg-card p-6 shadow-sm">
          <MfaCodeStep onSubmit={async (code) => done(await platformApi.loginMfa(mfaToken, code))} onCancel={() => setMfaToken(null)} />
        </div>
      </div>
    )
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await platformApi.login(email, password)
      if ('mfaRequired' in r) { setMfaToken(r.mfaToken); return }
      done(r)
    } catch (err) {
      setError(errorMessage(err, 'Could not sign in'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-xl border bg-card p-6 shadow-sm">
        <BrandLogo scope="platform" animated={false} className="h-8" />
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-semibold">Super admin</h1>
            <p className="text-sm text-muted-foreground">Manage companies, plans and modules</p>
          </div>
        </div>
        <FormField label="E-mail" required>
          <Input type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        </FormField>
        <FormField
          label="Password"
          required
          labelAside={<Link to="/platform/forgot-password" className="text-xs font-medium text-primary hover:underline">Forgot password?</Link>}
        >
          <PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </FormField>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" className="w-full" disabled={busy || !email || !password}>{busy ? 'Signing in…' : 'Sign in'}</Button>
      </form>
    </div>
  )
}
