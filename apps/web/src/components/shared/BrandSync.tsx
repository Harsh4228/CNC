import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useAuthStore } from '@/stores/auth.store'
import { publicHttp, getCompanyCode } from '@/lib/company'
import { useBrandStore, pickBrand, DEFAULT_PLATFORM_LOGO, DEFAULT_PLATFORM_MARK, type Brand } from '@/lib/brand'

const fetchPlatform = () => publicHttp.get('/platform/public/branding').then((r) => r.data.data as Brand)
const fetchCompany = (code: string | null) =>
  publicHttp.get('/platform/public/company', { params: code ? { code } : {} })
    .then((r) => r.data.data as Brand & { code: string })
    .catch(() => null)

/**
 * Keeps the brand store (lib/brand.ts) current: the product's brand always, the company's brand when there is a
 * company (signed-in user, or this address's subdomain / the code remembered on this device). Also sets the
 * browser tab title: the company's name inside a company, the product's name elsewhere.
 */
export function BrandSync() {
  const { pathname } = useLocation()
  const signedInCode = useAuthStore((s) => s.user?.company?.code ?? null)
  const code = signedInCode ?? getCompanyCode()
  const setPlatform = useBrandStore((s) => s.setPlatform)
  const setCompany = useBrandStore((s) => s.setCompany)

  const platform = useQuery({ queryKey: ['brand', 'platform'], queryFn: fetchPlatform, staleTime: 10 * 60_000, retry: 1 })
  // Without a code the API looks at this address (a company subdomain) — or answers "no company"
  const company = useQuery({ queryKey: ['brand', 'company', code ?? 'host'], queryFn: () => fetchCompany(code), staleTime: 5 * 60_000, retry: 1 })

  useEffect(() => {
    if (!platform.data) return
    // An uploaded logo replaces both versions; without one the product's own artwork stays
    setPlatform(platform.data.logoUrl
      ? { ...platform.data, markUrl: platform.data.logoUrl }
      : { ...platform.data, logoUrl: DEFAULT_PLATFORM_LOGO, markUrl: DEFAULT_PLATFORM_MARK })
  }, [platform.data, setPlatform])
  useEffect(() => { setCompany(company.data ?? null) }, [company.data, setCompany])

  const platformPage = pathname === '/' || pathname.startsWith('/platform') || pathname === '/signup'
  const title = useBrandStore((s) => pickBrand(s, platformPage ? 'platform' : 'auto').name)
  useEffect(() => { document.title = title }, [title])

  return null
}
