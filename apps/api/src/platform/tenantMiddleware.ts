// Puts the request's company in context (platform/context.ts) before any company route runs.
//
// Where the company comes from, most trusted first:
//   1. the signed access token (tid) — a signed-in request always works in its own company, whatever else it sends;
//   2. the session cookie ("<company>:<token>") — only for /auth/refresh and /auth/logout, which have no token;
//   3. the address: <company>.<APP_BASE_DOMAIN> (the web app is served on each company's subdomain);
//   4. the X-Tenant header — the company code the user typed at sign-in (login, tablet and portal sign-in).
// The company must exist and be active; otherwise the request is refused here. When its trial / paid period has
// ended it is read-only: only reading and signing in / out are allowed.
import type { Request, Response, NextFunction } from 'express'
import { verifyAccessToken } from '@/utils/jwt'
import { sessionCookieTenant } from '@/modules/auth/sessionCookie'
import { AppError } from '@/middleware/errorHandler'
import { runInTenant, currentTenant } from './context'
import { normalizeSlug, usableTenant } from './registry'
import { disabledFeatureOf } from './features'
import { env } from '@/config/env'

export const TENANT_HEADER = 'x-tenant'

const COOKIE_ROUTES = /^\/auth\/(refresh|logout)\/?$/

/** The company a request asks for (not yet checked to exist). */
export const requestedTenant = (req: Request): string | null => {
  const auth = req.headers.authorization
  if (auth?.startsWith('Bearer ')) {
    try {
      return verifyAccessToken(auth.substring(7)).tid
    } catch { /* expired / invalid: authenticate answers 401 — the header still picks the company for that */ }
  }
  if (COOKIE_ROUTES.test(req.path)) {
    const fromCookie = sessionCookieTenant(req)
    if (fromCookie) return fromCookie
  }
  const fromHost = subdomainTenant(req.hostname)
  if (fromHost) return fromHost
  const header = normalizeSlug(req.headers[TENANT_HEADER])
  return header || null
}

/** "acme.mes.example.com" → "acme" when APP_BASE_DOMAIN is "mes.example.com". */
export const subdomainTenant = (host: string | undefined): string | null => {
  const base = env.APP_BASE_DOMAIN?.toLowerCase().replace(/^\./, '')
  const h = host?.toLowerCase()
  if (!base || !h || !h.endsWith(`.${base}`)) return null
  const sub = h.slice(0, -(base.length + 1))
  return sub && !sub.includes('.') ? sub : null
}

export const PLAN_ENDED = 'PLAN_ENDED'
const READ_ONLY_ALLOWED = /^\/auth\/(login|refresh|logout|me|sessions.*|change-password|set-initial-password|forgot-password|reset-password|login\/mfa|mfa.*|tablet\/.*)\/?$/

export const tenantContext = async (req: Request, _res: Response, next: NextFunction) => {
  try {
    const slug = requestedTenant(req)
    if (!slug) throw new AppError('Enter your company code to sign in', 400, 'TENANT_REQUIRED')
    const tenant = await usableTenant(slug)
    if (tenant.readOnly && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !READ_ONLY_ALLOWED.test(req.path)) {
      throw new AppError('Your plan has ended — the workspace is read-only. Contact us to keep it running.', 402, PLAN_ENDED)
    }
    // A feature switched off inside a module: its records stay readable (other screens look them up), changes are refused
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const off = disabledFeatureOf(req.path, tenant.disabledFeatures)
      if (off) throw new AppError(`${off.label} is not included in your company's plan`, 403, FEATURE_DISABLED)
    }
    runInTenant(tenant, () => next())
  } catch (err) {
    next(err)
  }
}

export const MODULE_DISABLED = 'MODULE_DISABLED'
export const FEATURE_DISABLED = 'FEATURE_DISABLED'

/** Refuses a route of a module the company does not have (for features that are not permission-based). */
export const requireModule = (module: string) => (_req: Request, _res: Response, next: NextFunction) => {
  try {
    if (currentTenant().modules.has(module)) next()
    else next(new AppError("This feature is not included in your company's plan", 403, MODULE_DISABLED))
  } catch (err) { next(err) }
}
