// Which company this browser signs in to. Every company has its own workspace (database, users, files): the
// server picks it from the signed-in token, and before sign-in from the company code sent as X-Tenant.
//
// Where the code comes from, first match wins:
//   1. ?company=<code> in the address (links in the welcome e-mail) — remembered from then on
//   2. the subdomain (<code>.<domain>) — the server works it out from the address itself
//   3. the code typed last on the sign-in screen (remembered on this device)
import axios from 'axios'

const KEY = 'cnc-company'
const CODE_RE = /^[a-z][a-z0-9-]{1,30}[a-z0-9]$/

export const normalizeCode = (raw: string) => raw.trim().toLowerCase()
export const isValidCode = (code: string) => CODE_RE.test(code)

const read = () => {
  try { return localStorage.getItem(KEY) } catch { return null }
}

export const getCompanyCode = (): string | null => read()

export const setCompanyCode = (code: string | null) => {
  try {
    if (code) localStorage.setItem(KEY, normalizeCode(code))
    else localStorage.removeItem(KEY)
  } catch { /* private mode: typed again next time */ }
}

// A ?company= link sets the company before anything else runs
try {
  const fromUrl = new URLSearchParams(window.location.search).get('company')
  if (fromUrl && isValidCode(normalizeCode(fromUrl))) setCompanyCode(fromUrl)
} catch { /* not in a browser */ }

export interface CompanyLookup { code: string; name: string; /** the company's own logo (null = none uploaded) */ logoUrl?: string | null }

const publicHttp = axios.create({ baseURL: import.meta.env.VITE_API_URL || '/api/v1', timeout: 10_000 })

/**
 * The company for a code — or, without one, for this address's subdomain. null when there is no such active
 * company (or the address has no company subdomain).
 */
export const lookupCompany = async (code?: string | null): Promise<CompanyLookup | null> => {
  try {
    const { data } = await publicHttp.get('/platform/public/company', { params: code ? { code } : {} })
    return data.data as CompanyLookup
  } catch {
    return null
  }
}

export { publicHttp }
