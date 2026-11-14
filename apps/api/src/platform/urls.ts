// Links to a company's workspace in e-mails: its own subdomain when APP_BASE_DOMAIN is set
// (https://acme.mes.example.com/login), otherwise the main address with the company code
// (https://mes.example.com/login?company=acme). The web app picks the company up from either.
import { env } from '@/config/env'

export const companyLink = (slug: string, path: string, params: Record<string, string> = {}) => {
  const base = env.APP_URL.replace(/\/$/, '')
  const url = env.APP_BASE_DOMAIN
    ? new URL(path, `${base.startsWith('https') ? 'https' : 'http'}://${slug}.${env.APP_BASE_DOMAIN}`)
    : new URL(path, base)
  if (!env.APP_BASE_DOMAIN) url.searchParams.set('company', slug)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  return url.toString()
}

/** Super admin panel links (always the main address). */
export const platformLink = (path: string, params: Record<string, string> = {}) => {
  const url = new URL(path, env.APP_URL.replace(/\/$/, ''))
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  return url.toString()
}
