import { masterApi } from '@/lib/api'

/** Material master row as the list returns it (prices only for roles that see costs). */
export interface MaterialHit { id: string; name: string; code: string; unit?: string; scrapRate?: string | null }

const norm = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '')
// Standard / grade words that don't identify the material on their own
const STANDARDS = new Set(['ASTM', 'IS', 'BS', 'DIN', 'EN', 'JIS', 'ISO', 'GRADE', 'GR', 'SAE', 'AISI'])

/**
 * A material grade as printed on a drawing (EN8, ASTM A216 WCB, FG 260…) → the raw material of the material
 * master naming the most (and longest) parts of it; null when nothing matches.
 */
export async function findRawMaterial(spec: string | null | undefined, ownerType: 'OWN' | 'CUSTOMER' = 'OWN'): Promise<MaterialHit | null> {
  if (!spec?.trim()) return null
  const whole = norm(spec)
  const tokens = spec.toUpperCase().split(/[^A-Z0-9]+/).filter(t => t.length >= 2 && !STANDARDS.has(t))
  const res: any = await masterApi.getMaterials({ pageSize: 500, isActive: true, ownerType })
  const list: any[] = (res?.items ?? []).filter((m: any) => m.materialType === 'RAW_MATERIAL')
  const score = (m: any) => {
    const name = norm(`${m.name} ${m.code}`)
    if (whole.length >= 3 && name.includes(whole)) return 1000
    return tokens.filter(t => name.includes(t)).reduce((s, t) => s + t.length, 0)
  }
  return list.map(m => ({ m, s: score(m) })).filter(x => x.s >= 3).sort((x, y) => y.s - x.s)[0]?.m ?? null
}
