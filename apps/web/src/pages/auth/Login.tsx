import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useNavigate, useSearchParams, Link } from 'react-router-dom'
import { Building2, Info } from 'lucide-react'
import { PasswordInput } from '@/components/auth/PasswordInput'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { authApi, isMfaChallenge } from '@/lib/api'
import type { SessionResponse } from '@/lib/session'
import { MfaCodeStep } from '@/components/auth/MfaCodeStep'
import { startSession } from '@/lib/session'
import { homePathFor } from '@/hooks/usePermissions'
import { toast } from '@/components/ui/use-toast'
import { BrandLogo } from '@/components/shared/BrandLogo'
import { getCompanyCode, setCompanyCode, lookupCompany, normalizeCode, isValidCode, type CompanyLookup } from '@/lib/company'
import { useBrand } from '@/lib/brand'

const schema = z.object({
  company: z.string().trim().toLowerCase().refine(isValidCode, 'Enter the company code you were given'),
  // Employee ID (e.g. OPI323232) — an email also works for older / office accounts
  username: z.string().trim().min(1, 'Username is required'),
  password: z.string().min(1, 'Password is required'),
})

type FormData = z.infer<typeof schema>

/** This PC / tablet is shared (shop floor): remembered per device, so nobody has to tick it each time */
const SHARED_DEVICE_KEY = 'cnc-shared-device'
const readSharedDevice = () => { try { return localStorage.getItem(SHARED_DEVICE_KEY) === '1' } catch { return false } }

/** Why the previous session ended (lib/session.ts signOut → /login?reason=…) */
const REASONS: Record<string, string> = {
  idle: 'You were signed out because this shared device was not used for a while.',
  expired: 'Your session has ended. Please sign in again.',
  revoked: 'You were signed out — from another device, after a password change, or by an administrator.',
  company: 'Your company account is not available right now. Contact your administrator or our support team.',
}

export default function Login() {
  // On a company's own address (<code>.<domain>) the company is known; elsewhere its code is typed
  const [fromAddress, setFromAddress] = useState<CompanyLookup | null>(null)
  const [company, setCompany] = useState<CompanyLookup | null>(null)
  const platformBrand = useBrand('platform')
  const known = fromAddress ?? company
  const displayName = known?.name || platformBrand.name
  // A known company without a logo shows its name (null), never the product's or another company's artwork
  const brandLogo = known ? (known.logoUrl ?? null) : undefined
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const reason = REASONS[params.get('reason') ?? '']
  const [isLoading, setIsLoading] = useState(false)
  const [loginError, setLoginError] = useState<string | null>(null)
  const [sharedDevice, setSharedDevice] = useState(readSharedDevice)

  const {
    register,
    handleSubmit,
    formState: { errors },
    setValue,
    watch,
  } = useForm<FormData>({ resolver: zodResolver(schema), defaultValues: { company: getCompanyCode() ?? '' } })

  useEffect(() => {
    void lookupCompany().then((c) => {
      if (!c) return
      setFromAddress(c)
      setValue('company', c.code)
    })
  }, [setValue])

  // Shows the company's name under the code once it is recognised
  const typed = normalizeCode(watch('company') ?? '')
  useEffect(() => {
    if (fromAddress || !isValidCode(typed)) { setCompany(null); return }
    const t = setTimeout(() => { void lookupCompany(typed).then(setCompany) }, 400)
    return () => clearTimeout(t)
  }, [typed, fromAddress])

  // Two-step sign-in on: the password was right, the code is asked next
  const [mfaToken, setMfaToken] = useState<string | null>(null)

  const signedIn = (response: SessionResponse) => {
    startSession(response)
    // First login / after a reset by HR: the initial password must be replaced before anything else
    if (response.user.mustChangePassword) {
      navigate('/change-password')
      return
    }
    // The first screen this role may open (customers → portal, else first allowed screen)
    navigate(homePathFor(response.user))
  }

  const onSubmit = async (data: FormData) => {
    setIsLoading(true)
    setLoginError(null)
    try {
      setCompanyCode(data.company)
      const response = await authApi.login(data.username, data.password, sharedDevice)
      try { localStorage.setItem(SHARED_DEVICE_KEY, sharedDevice ? '1' : '0') } catch { /* ignore */ }
      if (isMfaChallenge(response)) { setMfaToken(response.mfaToken); return }
      signedIn(response)
    } catch (error: any) {
      const msg: string = error?.response?.data?.message || 'Invalid username or password.'
      // Operator blocked — send them to the tablet login instead of showing an error
      if (error?.response?.status === 403 && msg.includes('tablet')) {
        navigate('/t/login')
        return
      }
      setLoginError(msg)
      toast({
        title: 'Login failed',
        description: msg,
        variant: 'destructive',
      })
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="flex min-h-dvh w-full items-center justify-center p-3 sm:p-4">
      <div className="mx-auto my-auto flex min-h-[560px] w-full max-w-4xl flex-col overflow-hidden rounded-xl shadow-xl md:flex-row">

        {/* Left brand panel — hidden on mobile */}
        <div className="hidden md:flex bg-sidebar rounded-l-xl flex-col justify-between p-8 w-[42%] shrink-0">
          {/* Top: logo + name */}
          <div>
            <div className="flex items-center gap-3 mb-8">
              <BrandLogo variant="mark" src={brandLogo} scope={known ? 'company' : 'platform'} name={displayName} className="h-12 w-12 rounded-xl bg-white p-1.5" />
              <div className="min-w-0">
                <p className="font-bold text-white leading-tight">{displayName}</p>
                <p className="text-xs text-white/60">Manufacturing Execution System</p>
              </div>
            </div>

            {/* Tagline */}
            <h2 className="text-white font-semibold text-lg leading-snug mb-6">
              Shop floor intelligence, built for precision manufacturing.
            </h2>

            {/* Feature bullets */}
            <ul className="space-y-3">
              {[
                'Real-time batch tracking',
                'Live machine status & OEE',
                'Quality & first-off management',
                'Integrated stores & dispatch',
              ].map((item) => (
                <li key={item} className="flex items-center gap-2.5 text-sm text-white/70">
                  <span className="h-1.5 w-1.5 rounded-full bg-white/60 shrink-0" />
                  {item}
                </li>
              ))}
            </ul>
          </div>

          {/* Bottom: copyright */}
          <p className="text-xs text-white/40">© {new Date().getFullYear()} {platformBrand.name}</p>
        </div>

        {/* Right form panel */}
        <div className="flex min-w-0 flex-1 flex-col justify-center bg-card p-5 sm:p-8 md:p-12">
          <BrandLogo
            src={brandLogo} scope={known ? 'company' : 'platform'}
            name={displayName}
            className="mb-6 h-12 max-w-[200px] self-start md:hidden"
          />
          <h1 className="text-xl font-semibold text-foreground">Welcome back</h1>
          <p className="text-sm text-muted-foreground mt-1 mb-6">Sign in to continue</p>

          {loginError && !mfaToken && (
            <Alert variant="destructive" className="mb-4" role="alert">
              <AlertDescription>{loginError}</AlertDescription>
            </Alert>
          )}

          {reason && (
            <Alert className="mb-4">
              <Info className="h-4 w-4" />
              <AlertDescription>{reason}</AlertDescription>
            </Alert>
          )}

          {mfaToken ? (
            <MfaCodeStep
              onSubmit={async (code) => signedIn(await authApi.loginMfa(mfaToken, code))}
              onCancel={() => setMfaToken(null)}
            />
          ) : (
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            {fromAddress ? (
              <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
                <Building2 className="h-4 w-4 text-muted-foreground" />
                <span>Signing in to <span className="font-medium">{fromAddress.name}</span></span>
              </div>
            ) : (
              <FormField
                label="Company code"
                required
                error={errors.company?.message}
                hint={company ? `Signing in to ${company.name}` : undefined}
              >
                <Input placeholder="e.g. acme-precision" autoComplete="organization" autoCapitalize="none" spellCheck={false} {...register('company')} />
              </FormField>
            )}

            <FormField label="Username" required error={errors.username?.message} hint="Your employee ID or e-mail">
              <Input
                placeholder="e.g. MGR323232"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                {...register('username')}
              />
            </FormField>

            <FormField
              label="Password"
              required
              error={errors.password?.message}
              labelAside={<Link to="/forgot-password" className="text-xs font-medium text-primary hover:underline">Forgot password?</Link>}
            >
              <PasswordInput placeholder="Enter password" autoComplete="current-password" {...register('password')} />
            </FormField>

            <div className="flex items-start gap-2">
              <Checkbox id="shared-device" checked={sharedDevice} onCheckedChange={(v) => setSharedDevice(v === true)} className="mt-0.5" />
              <Label htmlFor="shared-device" className="cursor-pointer font-normal leading-snug">
                Shared device (shop-floor PC / tablet)
                <span className="block text-xs text-muted-foreground">Signs out by itself when nobody has used it for a while</span>
              </Label>
            </div>

            <Button type="submit" className="w-full" disabled={isLoading} size="lg">
              {isLoading ? 'Signing in...' : 'Sign In'}
            </Button>
          </form>
          )}

          <p className="mt-4 text-center text-xs text-muted-foreground">
            Your username and first password come from HR or your administrator.
          </p>
          <p className="mt-2 text-center text-xs text-muted-foreground">
            New to {platformBrand.name}? <Link to="/signup" className="font-medium text-primary hover:underline">Register your company</Link>
          </p>
          <div className="mt-4 border-t pt-4 text-center">
            <p className="text-xs text-muted-foreground mb-2">On a shop-floor tablet?</p>
            <Link to="/t/login" className="text-sm font-medium text-primary hover:underline">
              Open tablet sign-in →
            </Link>
          </div>
        </div>

      </div>
    </div>
  )
}
