// Which brand a screen shows (see apps/api/src/platform/branding.ts):
//   platform — the product (home page, sign-up, super admin panel, the main sign-in);
//   company  — the signed-in company, or the company of this address / tablet / sign-in code;
//   auto     — the company when there is one, otherwise the platform.
// BrandSync (in RootLayout) keeps this store current; BrandLogo and useBrand read it, so print pages and tests
// need no data layer.
import { useSyncExternalStore } from 'react'
import { create } from 'zustand'

export const DEFAULT_PLATFORM_NAME = 'SpindleIQ'
/** The product's own artwork, used until a super admin uploads another logo (Super admins → Branding) */
export const DEFAULT_PLATFORM_LOGO = '/brand/spindleiq-logo.svg'
export const DEFAULT_PLATFORM_MARK = '/brand/cellbe-mark.svg'

export interface Brand {
  name: string
  logoUrl: string | null
  /** Square version for small spots (sidebar, loaders); the logo is used when there is none */
  markUrl?: string | null
  tagline?: string | null
}
export type BrandScope = 'platform' | 'company' | 'auto'

interface BrandState {
  platform: Brand
  company: (Brand & { code: string }) | null
  setPlatform: (b: Brand) => void
  setCompany: (b: (Brand & { code: string }) | null) => void
}

export const useBrandStore = create<BrandState>((set) => ({
  platform: { name: DEFAULT_PLATFORM_NAME, logoUrl: DEFAULT_PLATFORM_LOGO, markUrl: DEFAULT_PLATFORM_MARK },
  company: null,
  setPlatform: (platform) => set({ platform }),
  setCompany: (company) => set({ company }),
}))

/** The API answers logo paths relative to its own host ("/api/v1/…"); in development the API is elsewhere. */
export const assetUrl = (path: string | null | undefined) => {
  if (!path) return null
  // Only API paths ("/api/v1/…") live on the API host; bundled files ("/brand/…") are served with the web app
  if (/^(data:|https?:)/.test(path) || !path.startsWith("/api/")) return path
  const api = import.meta.env.VITE_API_URL as string | undefined
  return api ? `${api.replace(/\/api\/v\d+\/?$/, '')}${path}` : path
}

export const pickBrand = (s: Pick<BrandState, 'platform' | 'company'>, scope: BrandScope): Brand =>
  scope === 'platform' ? s.platform : s.company ?? s.platform

/**
 * The brand for a scope. Read through useSyncExternalStore with the CURRENT state as the server snapshot too, so
 * pages rendered outside the browser (print previews, tests) show the brand that is set, not the initial one.
 */
export const useBrand = (scope: BrandScope = 'auto'): Brand => {
  const read = () => pickBrand(useBrandStore.getState(), scope)
  return useSyncExternalStore(useBrandStore.subscribe, read, read)
}
