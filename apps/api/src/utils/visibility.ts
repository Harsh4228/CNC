// Field-level visibility: what each role may receive in a response payload.
// Services select only the columns an endpoint needs; controllers then call redact()
// with the caller's role so restricted fields never reach the browser (or the network tab).
// Who sees what is a permission (Admin → Roles & Permissions): costing.view for prices / costs / rates,
// hr.pii for personal data.
import { hasPermission } from '@/modules/access/rolePermissions'

/** Never sent to any client, by any endpoint. Also stripped globally by the JSON replacer in app.ts. */
export const SECRET_KEYS = [
  'passwordHash', 'tokenHash', 'refreshToken', 'refreshTokenHash', 'resetToken', 'tabletPin',
  'mfaSecret', 'mfaRecoveryCodes', 'mfaLastStep',
] as const

export const canSeeCosts = (role?: string) => hasPermission(role, 'costing.view')
export const canSeePii = (role?: string) => hasPermission(role, 'hr.pii')

export interface RedactRules {
  /** Price / cost / rate / margin fields — roles with costing.view only */
  cost?: readonly string[]
  /** Personal data (Aadhaar, bank, IFSC, salary…) — roles with hr.pii only */
  pii?: readonly string[]
  /** Nested arrays/objects to redact with their own rules, e.g. { items: { cost: ['unitPrice'] } } */
  nested?: Record<string, RedactRules>
  /** Nested keys dropped entirely unless the role can see costs, e.g. machine `costs` lines */
  costOnly?: readonly string[]
}

type Json = Record<string, unknown>

const redactOne = (role: string | undefined, row: Json, rules: RedactRules): Json => {
  const out: Json = { ...row }
  const hideCost = !canSeeCosts(role)
  const hidePii = !canSeePii(role)
  if (hideCost) {
    rules.cost?.forEach(k => { delete out[k] })
    rules.costOnly?.forEach(k => { delete out[k] })
  }
  if (hidePii) rules.pii?.forEach(k => { delete out[k] })
  Object.entries(rules.nested ?? {}).forEach(([k, nestedRules]) => {
    if (out[k] !== undefined && out[k] !== null) out[k] = redact(role, out[k], nestedRules)
  })
  return out
}

/**
 * Removes fields the role may not see. Accepts a row, an array of rows, or a
 * paginated `{ items }` result; anything else is returned unchanged.
 */
export const redact = <T>(role: string | undefined, data: T, rules: RedactRules): T => {
  if (Array.isArray(data)) return data.map(r => redact(role, r, rules)) as T
  if (data === null || typeof data !== 'object' || data instanceof Date) return data
  const obj = data as Json
  if (Array.isArray(obj.items) && 'total' in obj) {
    return { ...obj, items: obj.items.map(r => redact(role, r, rules)) } as T
  }
  return redactOne(role, obj, rules) as T
}

/** JSON replacer used app-wide as a last line of defence against leaking secrets. */
export const secretReplacer = (key: string, value: unknown) =>
  (SECRET_KEYS as readonly string[]).includes(key) ? undefined : value
