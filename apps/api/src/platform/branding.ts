// Who the user sees: the PLATFORM brand (your product — e.g. "Cellbe MES" — on the home page, sign-up, the
// super admin panel and the main sign-in) or a COMPANY's brand (its name and logo, set by its admin in
// Admin → Company settings) everywhere inside that company: sign-in on its address, tablet, portal, sidebar,
// prints. A company without a logo shows the platform brand.
//
// Logos are stored as data URLs and served as images from public endpoints (the sign-in page needs them before
// anyone is signed in) with a long cache keyed by a version, nosniff and a sandbox CSP (an SVG cannot run script).
import crypto from 'crypto'
import { eq } from 'drizzle-orm'
import type { Response } from 'express'
import { platformDb } from './db'
import { platformSettings } from './schema'
import { runInTenant, type TenantContext } from './context'
import { getTenantSettings } from '@/modules/admin/tenantSettings'
import { AppError } from '@/middleware/errorHandler'

export const DEFAULT_PLATFORM_NAME = 'Cellbe MES'
const KEY = 'branding'
const CACHE_MS = 60_000
/** Logos up to ~1 MB of image (base64 grows it by a third) */
const MAX_LOGO_CHARS = 1_400_000
const IMAGE_DATA_URL = /^data:(image\/(?:png|jpeg|webp|svg\+xml));base64,([A-Za-z0-9+/=]+)$/

interface PlatformBrandValue { name: string; tagline?: string | null; logo?: string | null }

const version = (s: string | null | undefined) => (s ? crypto.createHash('sha1').update(s).digest('hex').slice(0, 12) : null)

let platformCache: { at: number; value: PlatformBrandValue } | null = null

export const getPlatformBrand = async (): Promise<PlatformBrandValue> => {
  if (platformCache && Date.now() - platformCache.at < CACHE_MS) return platformCache.value
  const [row] = await platformDb.select().from(platformSettings).where(eq(platformSettings.key, KEY)).limit(1)
  const v = (row?.value ?? {}) as Partial<PlatformBrandValue>
  const value: PlatformBrandValue = { name: v.name?.trim() || DEFAULT_PLATFORM_NAME, tagline: v.tagline ?? null, logo: v.logo ?? null }
  platformCache = { at: Date.now(), value }
  return value
}

/** What the web app gets (no image bytes — the logo comes from its own URL). */
export const publicPlatformBrand = async () => {
  const b = await getPlatformBrand()
  const v = version(b.logo)
  return { name: b.name, tagline: b.tagline ?? null, logoUrl: v ? `/api/v1/platform/public/branding/logo?v=${v}` : null }
}

export const assertLogo = (logo: string | null | undefined) => {
  if (!logo) return
  if (logo.length > MAX_LOGO_CHARS) throw new AppError('The logo is too large — use an image under 1 MB', 422)
  if (!IMAGE_DATA_URL.test(logo)) throw new AppError('The logo must be a PNG, JPG, WebP or SVG image', 422)
}

export const savePlatformBrand = async (input: { name: string; tagline?: string | null; logo?: string | null }) => {
  assertLogo(input.logo)
  const current = await getPlatformBrand()
  const value: PlatformBrandValue = {
    name: input.name.trim() || DEFAULT_PLATFORM_NAME,
    tagline: input.tagline === undefined ? current.tagline : input.tagline?.trim() || null,
    logo: input.logo === undefined ? current.logo : input.logo || null,
  }
  await platformDb.insert(platformSettings).values({ key: KEY, value })
    .onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedAt: new Date() } })
  platformCache = null
  return publicPlatformBrand()
}

// ── Company brand (from the company's own settings) ──────────────────────────

const companyCache = new Map<string, { at: number; name: string; logo: string | null }>()

export const getCompanyBrand = async (tenant: TenantContext) => {
  const hit = companyCache.get(tenant.slug)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit
  const settings = await runInTenant(tenant, () => getTenantSettings())
  const logo = settings.logo_url && IMAGE_DATA_URL.test(settings.logo_url) ? settings.logo_url : null
  const entry = { at: Date.now(), name: settings.company_name?.trim() || tenant.name, logo }
  companyCache.set(tenant.slug, entry)
  return entry
}

/** The company changed its settings: the new name / logo show at once on this server. */
export const forgetCompanyBrand = (slug: string) => { companyCache.delete(slug) }

export const publicCompanyBrand = async (tenant: TenantContext) => {
  const b = await getCompanyBrand(tenant)
  const v = version(b.logo)
  return {
    code: tenant.slug,
    name: b.name,
    logoUrl: v ? `/api/v1/platform/public/company/logo?code=${encodeURIComponent(tenant.slug)}&v=${v}` : null,
  }
}

/** Sends a stored data-URL image; versioned URLs are cached for a year. */
export const sendLogo = (res: Response, dataUrl: string | null | undefined, versioned: boolean) => {
  const m = dataUrl ? IMAGE_DATA_URL.exec(dataUrl) : null
  if (!m) { res.status(404).end(); return }
  res.setHeader('Content-Type', m[1])
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
  res.setHeader('Cache-Control', versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=300')
  res.send(Buffer.from(m[2], 'base64'))
}
