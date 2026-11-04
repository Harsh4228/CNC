// Shared Zod building blocks for every module's *.validators.ts.
// z.object() strips unknown keys by default — that is what stops clients from writing
// columns they were never meant to touch (mass assignment). Don't use .passthrough().
import { z } from 'zod'
import { tableQueryParam } from './tableQuery'

const isBlank = (v: unknown) => v === '' || v === undefined || v === null

// ── Primitives ───────────────────────────────────────────────────────────────
export const uuid = z.string().uuid('Invalid id')
export const optUuid = z.preprocess(v => (isBlank(v) ? null : v), uuid.nullable())

export const reqText = (max = 255) => z.string().trim().min(1, 'Required').max(max)
export const optText = (max = 10_000) =>
  z.preprocess(v => (isBlank(v) ? null : v), z.string().trim().max(max).nullable())

// Blank is "missing", not 0 (Number('') and Number(null) are 0); anything else is coerced as before
export const reqInt = z.preprocess(v => (isBlank(v) ? undefined : Number(v)), z.number({ required_error: 'Required' }).int())
export const optInt = z.preprocess(v => (isBlank(v) ? null : v), z.coerce.number().int().nullable())
export const optPosInt = z.preprocess(v => (isBlank(v) ? null : v), z.coerce.number().int().min(0).nullable())

// Drizzle `numeric` columns take strings; these coerce and hand back strings.
export const reqNum = z.coerce.number().transform(String)
export const optNum = z.preprocess(
  v => (isBlank(v) ? null : v),
  z.coerce.number().min(0).nullable().transform(v => (v === null ? null : String(v))),
)
/** Money / quantity that must never be null: blank → "0". */
export const amount = z.preprocess(v => (isBlank(v) ? 0 : v), z.coerce.number().min(0).transform(String))

// Blank is "missing", not 1970-01-01 (new Date(null) is the epoch); anything else is coerced as before
export const reqDate = z.preprocess(
  v => (isBlank(v) ? undefined : v instanceof Date ? v : new Date(v as string | number)),
  z.date({ required_error: 'Required' }),
)
export const optDate = z.preprocess(v => (isBlank(v) ? null : v), z.coerce.date().nullable())

/** Booleans from JSON bodies or query strings ('true' / 'false'). */
export const bool = z.preprocess(v => (v === 'true' ? true : v === 'false' ? false : v), z.boolean())

// ── Params ───────────────────────────────────────────────────────────────────
export const idParams = z.object({ id: uuid })
/** A tablet PIN: 4 to 6 digits; null removes it (that machine / operator then cannot sign in by PIN). */
export const tabletPinSchema = z.object({ pin: z.string().regex(/^\d{4,6}$/, 'Use 4 to 6 digits').nullable() })
/** For routes like /:id/certifications/:certId → uuidParams('id', 'certId') */
export const uuidParams = <K extends string>(...keys: K[]) =>
  z.object(Object.fromEntries(keys.map(k => [k, uuid])) as Record<K, typeof uuid>)

// ── Query ────────────────────────────────────────────────────────────────────
// The web client sends `limit`; controllers read `pageSize`. Accept both, emit pageSize.
export const listQuery = z
  .object({
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(500).optional(),
    limit: z.coerce.number().int().min(1).max(500).optional(),
    search: z.string().trim().max(200).optional(),
    isActive: bool.optional(),
    tableQuery: tableQueryParam,
  })
  .transform(({ limit, pageSize, search, tableQuery, ...rest }) => ({ ...rest, tableQuery, search: tableQuery?.search ? undefined : search, pageSize: pageSize ?? limit }))

/** Extend list filters: listQueryWith({ status: z.enum([...]).optional() }) */
export const listQueryWith = <T extends z.ZodRawShape>(shape: T) =>
  listQuery.innerType().extend(shape)
    .transform(({ limit, pageSize, search, tableQuery, ...rest }) => ({ ...rest, tableQuery, search: tableQuery?.search ? undefined : search, pageSize: pageSize ?? limit }))

export const dateRangeQuery = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
})

export const emptyObject = z.object({})

/** Admin reverting an approval / release: the reason is required and kept in the audit log. */
export const revertReasonSchema = z.object({
  reason: z.string().trim().min(3, 'Give a short reason (it is kept in the audit log)').max(500),
})
