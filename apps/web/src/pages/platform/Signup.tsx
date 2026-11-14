import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { CheckCircle2, Eye, EyeOff } from 'lucide-react'
import { Checkbox } from '@/components/ui/checkbox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { FormField } from '@/components/shared/FormField'
import { platformApi, errorMessage } from '@/lib/platformApi'
import { setCompanyCode } from '@/lib/company'

const CODE_RE = /^[a-z][a-z0-9-]{1,30}[a-z0-9]$/

const schema = z.object({
  companyName: z.string().trim().min(2, 'Enter the company name').max(200),
  companyCode: z.string().trim().toLowerCase().regex(CODE_RE, '3–32 lower-case letters, digits or dashes, starting with a letter'),
  contactName: z.string().trim().min(2, 'Enter your name').max(150),
  email: z.string().trim().email('Enter a valid e-mail'),
  phone: z.string().trim().min(6, 'Enter a phone number').max(30),
  password: z.string().min(8, 'At least 8 characters').regex(/[A-Za-z]/, 'Include a letter').regex(/[0-9]/, 'Include a digit'),
  gstNumber: z.string().trim().max(20).optional(),
  address: z.string().trim().max(1000).optional(),
  city: z.string().trim().max(100).optional(),
  state: z.string().trim().max(100).optional(),
  message: z.string().trim().max(2000).optional(),
  website: z.string().max(0).optional(),
})
type FormData = z.infer<typeof schema>

/** "Acme Precision Pvt Ltd" → "acme-precision" */
const suggestCode = (name: string) =>
  name.toLowerCase().replace(/\b(pvt|private|ltd|limited|llp|inc|co|company)\b\.?/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^[^a-z]+/, '').slice(0, 32).replace(/-+$/, '')

/**
 * Public company sign-up. The request waits for approval (Super admin → Companies); approving creates the
 * company's own workspace with this person as its first Admin, and e-mails them how to sign in.
 */
export default function Signup() {
  const [done, setDone] = useState<{ slug: string; email: string } | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const [codeEdited, setCodeEdited] = useState(false)
  const [codeCheck, setCodeCheck] = useState<{ code: string; message: string | null } | null>(null)
  const [showPassword, setShowPassword] = useState(false)
  const modules = useQuery({ queryKey: ['public-modules'], queryFn: platformApi.publicModules, staleTime: Infinity })
  // Everything but the paid AI module is ticked to start with; core modules are always included
  const [wanted, setWanted] = useState<Set<string> | null>(null)
  useEffect(() => {
    if (modules.data && !wanted) setWanted(new Set(modules.data.filter((m) => !m.core && m.key !== 'ai').map((m) => m.key)))
  }, [modules.data, wanted])

  const { register, handleSubmit, watch, setValue, formState: { errors, isSubmitting } } = useForm<FormData>({
    resolver: zodResolver(schema),
  })

  const name = watch('companyName') ?? ''
  const code = (watch('companyCode') ?? '').trim().toLowerCase()

  useEffect(() => {
    if (!codeEdited) setValue('companyCode', suggestCode(name))
  }, [name, codeEdited, setValue])

  // Live "is this code free?" while typing
  useEffect(() => {
    if (!CODE_RE.test(code)) { setCodeCheck(null); return }
    const t = setTimeout(() => {
      platformApi.checkCode(code).then((r) => setCodeCheck({ code, message: r.available ? null : r.message }), () => setCodeCheck(null))
    }, 400)
    return () => clearTimeout(t)
  }, [code])

  const onSubmit = async (data: FormData) => {
    setServerError(null)
    try {
      const r = await platformApi.signup({ ...data, modules: wanted ? [...wanted] : undefined })
      setCompanyCode(r.slug)
      setDone({ slug: r.slug, email: data.email })
    } catch (err) {
      setServerError(errorMessage(err, 'Could not send the request — try again'))
    }
  }

  if (done) {
    return (
      <div className="flex min-h-screen items-center justify-center p-4">
        <div className="w-full max-w-md space-y-4 rounded-xl border bg-card p-8 text-center shadow-sm">
          <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" />
          <h1 className="text-xl font-semibold">Request received</h1>
          <p className="text-sm text-muted-foreground">
            We will review it and set up your workspace — usually within one working day. You will get an e-mail at{' '}
            <span className="font-medium text-foreground">{done.email}</span> when it is ready.
          </p>
          <p className="text-sm">Your company code: <span className="rounded bg-muted px-2 py-0.5 font-mono">{done.slug}</span></p>
          <Button asChild variant="outline" className="w-full"><Link to="/login">Go to sign-in</Link></Button>
        </div>
      </div>
    )
  }

  const codeTaken = codeCheck?.code === code ? codeCheck.message : null

  return (
    <div className="min-h-screen bg-muted/30 px-4 py-10">
      <div className="mx-auto w-full max-w-2xl">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold">Register your company</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Tell us about your shop. Once approved you get your own workspace — your data is never shared with any other company.
          </p>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-6 rounded-xl border bg-card p-6 shadow-sm" noValidate>
          <section className="space-y-4">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Company</h2>
            <FormField label="Company name" required error={errors.companyName?.message}>
              <Input autoComplete="organization" {...register('companyName')} />
            </FormField>
            <FormField
              label="Company code"
              required
              error={errors.companyCode?.message ?? codeTaken ?? undefined}
              hint="Your team types this to sign in. It cannot be changed later."
            >
              <Input
                className="font-mono"
                autoCapitalize="none"
                spellCheck={false}
                {...register('companyCode', { onChange: () => setCodeEdited(true) })}
              />
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="GST number" error={errors.gstNumber?.message}>
                <Input {...register('gstNumber')} />
              </FormField>
              <FormField label="City" error={errors.city?.message}>
                <Input autoComplete="address-level2" {...register('city')} />
              </FormField>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="State" error={errors.state?.message}>
                <Input autoComplete="address-level1" {...register('state')} />
              </FormField>
              <FormField label="Address" error={errors.address?.message}>
                <Input autoComplete="street-address" {...register('address')} />
              </FormField>
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Your admin login</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Your name" required error={errors.contactName?.message}>
                <Input autoComplete="name" {...register('contactName')} />
              </FormField>
              <FormField label="Phone" required error={errors.phone?.message}>
                <Input type="tel" autoComplete="tel" {...register('phone')} />
              </FormField>
            </div>
            <FormField label="E-mail" required error={errors.email?.message} hint="You sign in with this e-mail">
              <Input type="email" autoComplete="email" {...register('email')} />
            </FormField>
            <FormField label="Password" required error={errors.password?.message} hint="At least 8 characters with a letter and a digit">
              <div className="relative">
                <Input type={showPassword ? 'text' : 'password'} autoComplete="new-password" className="pr-10" {...register('password')} />
                <button
                  type="button"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </FormField>
          </section>

          {modules.data && wanted && (
            <section className="space-y-3">
              <div>
                <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Modules you need</h2>
                <p className="text-xs text-muted-foreground">We set up your workspace with these. You can change them later with our team.</p>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {modules.data.filter((m) => !m.core).map((m) => (
                  <label key={m.key} className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-sm hover:bg-muted/40">
                    <Checkbox
                      checked={wanted.has(m.key)}
                      onCheckedChange={(v) => {
                        const next = new Set(wanted)
                        if (v === true) next.add(m.key)
                        else next.delete(m.key)
                        setWanted(next)
                      }}
                      className="mt-0.5"
                    />
                    <span>
                      <span className="block font-medium">{m.label}</span>
                      <span className="block text-xs text-muted-foreground">{m.description}</span>
                    </span>
                  </label>
                ))}
              </div>
            </section>
          )}

          <FormField label="Anything we should know?" error={errors.message?.message} hint="Number of machines, what you want to track first…">
            <Textarea rows={3} {...register('message')} />
          </FormField>

          {/* Bots fill every field; people never see this one */}
          <input type="text" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" {...register('website')} />

          {serverError && <p role="alert" className="text-sm text-destructive">{serverError}</p>}

          <Button type="submit" className="w-full" size="lg" disabled={isSubmitting || !!codeTaken}>
            {isSubmitting ? 'Sending…' : 'Send request'}
          </Button>
          <p className="text-center text-xs text-muted-foreground">
            Already have a workspace? <Link to="/login" className="font-medium text-primary hover:underline">Sign in</Link>
          </p>
        </form>
      </div>
    </div>
  )
}
