import { useEffect, useState, type ReactNode } from 'react'
import { Building2, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { getCompanyCode, setCompanyCode, lookupCompany, normalizeCode, isValidCode, type CompanyLookup } from '@/lib/company'

interface Props {
  /** What is being set up, e.g. "this tablet" */
  subject: string
  children: (company: CompanyLookup, change: () => void) => ReactNode
}

/**
 * Sign-in screens without a company field of their own (shop-floor tablet, customer portal) open behind this:
 * the company comes from the address (<code>.<domain>) or from the code entered once on this device.
 */
export function CompanyGate({ subject, children }: Props) {
  const [company, setCompany] = useState<CompanyLookup | null>(null)
  const [fromAddress, setFromAddress] = useState(false)
  const [checking, setChecking] = useState(true)
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    void (async () => {
      const byAddress = await lookupCompany()
      if (byAddress) {
        if (!alive) return
        setCompanyCode(byAddress.code)
        setFromAddress(true)
        setCompany(byAddress)
      } else {
        const stored = getCompanyCode()
        const found = stored ? await lookupCompany(stored) : null
        if (!alive) return
        if (found) setCompany(found)
        else if (stored) setCode(stored)
      }
      if (alive) setChecking(false)
    })()
    return () => { alive = false }
  }, [])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const c = normalizeCode(code)
    if (!isValidCode(c)) { setError('Enter the company code you were given'); return }
    setChecking(true)
    const found = await lookupCompany(c)
    setChecking(false)
    if (!found) { setError('No active company with this code — check it with your administrator'); return }
    setCompanyCode(found.code)
    setError(null)
    setCompany(found)
  }

  if (company) return <>{children(company, fromAddress ? () => {} : () => { setCode(company.code); setCompany(null) })}</>

  if (checking && !code) {
    return (
      <div className="flex min-h-screen items-center justify-center text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    )
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-xl border bg-card p-6 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Building2 className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-semibold">Set up {subject}</h1>
            <p className="text-sm text-muted-foreground">Enter your company code once</p>
          </div>
        </div>
        <div className="space-y-1.5">
          <Input
            autoFocus
            value={code}
            onChange={(e) => { setCode(e.target.value); setError(null) }}
            placeholder="e.g. acme-precision"
            autoCapitalize="none"
            spellCheck={false}
            aria-label="Company code"
            aria-invalid={!!error}
          />
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
        <Button type="submit" className="w-full" disabled={checking}>
          {checking ? 'Checking…' : 'Continue'}
        </Button>
      </form>
    </div>
  )
}
