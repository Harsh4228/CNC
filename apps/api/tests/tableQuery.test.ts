import { describe, expect, test } from 'bun:test'
import { asc, count, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pg-proxy'
import { pgTable, pgEnum, uuid, text, numeric, timestamp, boolean } from 'drizzle-orm/pg-core'
import { z } from 'zod'
import {
  compileTableQuery, tableColumns, tableQueryFor, tableQueryParam, type TableQuery,
} from '../src/utils/tableQuery'
import { listQuery, listQueryWith } from '../src/utils/validation'
import { validate } from '../src/middleware/validate'
import { supportsTableQueryRoute, tableQueryRouteGuard } from '../src/middleware/tableQueryRoutes'
import { paginated, success } from '../src/utils/response'

const rows = pgTable('table_query_test', {
  id: uuid('id'),
  name: text('name'),
  state: text('state'),
  amount: numeric('amount'),
  createdAt: timestamp('created_at', { withTimezone: true }),
  active: boolean('active'),
  secret: text('secret'),
})
const columns = tableColumns(rows, ['id', 'name', 'state', 'amount', 'createdAt', 'active'])
const base: TableQuery = { sorting: [], filters: [], search: '' }
const db = drizzle(async () => ({ rows: [] }))
const sqlFor = (query: TableQuery) => {
  const tq = compileTableQuery(query, columns, rows.id)
  return db.select().from(rows).where(tq.whereWith(eq(rows.active, true)))
    .orderBy(...tq.orderBy(asc(rows.name))).limit(10).offset(20).toSQL()
}
const response = (query: unknown = undefined) => {
  let payload: any
  let code = 0
  const res = {
    locals: {},
    req: { query: query === undefined ? {} : { tableQuery: query } },
    status(status: number) { code = status; return this },
    json(value: unknown) { payload = value; return this },
  } as any
  return { res, payload: () => payload, code: () => code }
}

describe('table query validation', () => {
  test('JSON contract is strict, bounded, and rejects malformed/unsupported shapes', () => {
    expect(tableQueryParam.parse(JSON.stringify(base))).toEqual(base)
    for (const raw of ['{', 'null', '[]', '{}', JSON.stringify({ ...base, extra: true }),
      JSON.stringify({ ...base, sorting: [{ id: 'name', desc: 'true' }] }),
      JSON.stringify({ ...base, sorting: Array(13).fill({ id: 'name', desc: false }) }),
      JSON.stringify({ ...base, filters: [{ id: 'name', type: 'raw', value: 'x' }] })]) {
      expect(tableQueryParam.safeParse(raw).success).toBe(false)
    }
  })

  test('legacy pagination/search stays compatible; alias search is not applied twice', () => {
    expect(listQuery.parse({ limit: '50', search: 'legacy' })).toMatchObject({ pageSize: 50, search: 'legacy' })
    const raw = JSON.stringify({ ...base, search: 'test' })
    expect(listQuery.parse({ tableQuery: raw, search: 'test', page: '2', limit: '500' }))
      .toMatchObject({ page: 2, pageSize: 500, search: undefined, tableQuery: { search: 'test' } })
    const extended = listQueryWith({ status: z.string().optional() })
    expect(extended.parse({ tableQuery: raw, search: 'test', status: 'OPEN', pageSize: '30', limit: '50' }))
      .toMatchObject({ pageSize: 30, search: undefined, status: 'OPEN' })
  })

  test('rejects unknown/prototype/injection IDs and duplicate sorting explicitly', () => {
    for (const id of ['secret', '__proto__', 'constructor', 'name desc; drop table users']) {
      expect(() => sqlFor({ ...base, sorting: [{ id, desc: false }] })).toThrow('unsupported column')
      expect(() => sqlFor({ ...base, filters: [{ id, type: 'text', value: 'x' }] })).toThrow('unsupported column')
    }
    expect(() => sqlFor({ ...base, sorting: [{ id: 'name', desc: false }, { id: 'name', desc: true }] }))
      .toThrow('duplicate sorting')
  })
})

describe('whole-dataset parameterized SQL', () => {
  test('multiple order keys precede LIMIT/OFFSET and have a deterministic ID tie break', () => {
    const result = sqlFor({ ...base, sorting: [{ id: 'state', desc: true }, { id: 'amount', desc: false }] })
    expect(result.sql).toContain('order by "table_query_test"."state" desc, "table_query_test"."amount" asc, "table_query_test"."id" asc limit')
    expect(result.params.slice(-2)).toEqual([10, 20])
  })

  test('filters/search are parameterized, ANDed with the existing scope, and shared by count', () => {
    const query: TableQuery = { ...base, search: "' OR 1=1 --", filters: [
      { id: 'name', type: 'text', value: '50%_\\' },
      { id: 'state', type: 'select', value: 'OPEN' },
      { id: 'amount', type: 'number', value: '1.5', to: '10' },
    ] }
    const tq = compileTableQuery(query, columns, rows.id)
    const where = tq.whereWith(eq(rows.active, true))
    const page = db.select().from(rows).where(where).orderBy(...tq.orderBy(asc(rows.name))).limit(2).offset(2).toSQL()
    const total = db.select({ total: count() }).from(rows).where(where).toSQL()
    expect(page.sql).not.toContain(query.search)
    expect(page.sql).toContain('::text ilike')
    expect(page.sql).toContain('"amount" >=')
    expect(page.sql).toContain('"amount" <=')
    expect(page.params).toContain('%50\\%\\_\\\\%')
    expect(page.params.slice(0, -2)).toEqual(total.params)
    expect(page.sql.split(' where ')[1].split(' order by ')[0]).toBe(total.sql.split(' where ')[1])
  })

  test('date-only upper bounds include the whole UTC calendar day, timestamps stay inclusive', () => {
    const day = sqlFor({ ...base, filters: [{ id: 'createdAt', type: 'date', value: '2026-11-01', to: '2026-11-04' }] })
    expect(day.sql).toContain('"created_at" <')
    expect(day.params).toContain('2026-11-05T00:00:00.000Z')
    const instant = sqlFor({ ...base, filters: [{ id: 'createdAt', type: 'date', value: '', to: '2026-11-04T12:30:00Z' }] })
    expect(instant.sql).toContain('"created_at" <=')
    expect(instant.params).toContain('2026-11-04T12:30:00.000Z')
    expect(() => sqlFor({ ...base, filters: [{ id: 'createdAt', type: 'date', value: '2026-11-04T12:30:00Z', to: '2026-11-04' }] })).not.toThrow()
  })

  test('invalid bounds, incompatible types and reversed ranges fail before querying', () => {
    for (const filter of [
      { id: 'amount', type: 'number', value: 'NaN' },
      { id: 'amount', type: 'number', value: 'Infinity' },
      { id: 'amount', type: 'number', value: '2', to: '1' },
      { id: 'amount', type: 'number', value: '' },
      { id: 'name', type: 'number', value: '1' },
      { id: 'amount', type: 'text', value: '1' },
      { id: 'active', type: 'select', value: 'maybe' },
      { id: 'createdAt', type: 'date', value: '2026-02-30' },
      { id: 'createdAt', type: 'date', value: '2026-02-30T00:00:00Z' },
      { id: 'createdAt', type: 'date', value: '2026-11-04', to: '2026-11-01' },
      { id: 'name', type: 'text', value: 'a', to: 'b' },
    ]) expect(() => sqlFor({ ...base, filters: [filter as TableQuery['filters'][number]] })).toThrow('Invalid tableQuery')
  })

  test('no tableQuery preserves the original default order and scope', () => {
    const tq = compileTableQuery(undefined, columns, rows.id)
    expect(tq.orderBy(asc(rows.name))).toHaveLength(1)
    expect(tq.where).toBeUndefined()
    expect(tq.capabilities.columns).not.toContain('secret')
  })
})

describe('filter field capabilities', () => {
  test('each column reports its kind; enum columns list their values for the Filters button', () => {
    const status = pgEnum('table_query_test_status', ['OPEN', 'CLOSED'])
    const t2 = pgTable('table_query_test2', { id: uuid('id'), status: status('status') })
    const fields = compileTableQuery(base, { ...columns, ...tableColumns(t2, ['status']) }, rows.id).capabilities.fields
    expect(fields).toMatchObject({
      name: { type: 'text' }, amount: { type: 'number' }, createdAt: { type: 'date' }, active: { type: 'boolean' },
      status: { type: 'text', options: ['OPEN', 'CLOSED'] },
    })
    expect(fields?.name.options).toBeUndefined()
  })
})

describe('endpoint negotiation and unsupported guards', () => {
  test('capabilities accompany both standard and summary-bearing pagination envelopes', () => {
    const r = response(base)
    tableQueryFor({ query: { tableQuery: base } } as any, r.res, columns, rows.id)
    paginated(r.res, [], 0, 1, 20)
    expect(r.payload().data.tableCapabilities).toMatchObject({ columns: Object.keys(columns), search: true })
    expect(Object.keys(r.payload().data.tableCapabilities.fields)).toEqual(Object.keys(columns))
    success(r.res, { items: [], total: 0, page: 1, pageSize: 20, summary: { open: 0 } })
    expect(r.payload().data.summary).toEqual({ open: 0 })
    expect(r.payload().data.tableCapabilities.columns).toEqual(Object.keys(columns))
  })

  test('unsupported routes are rejected before reaching any controller', () => {
    for (const [module, path] of [['scrap', '/orders'], ['toolroom', '/tools'], ['finance', '/shop-costs'], ['master', '/shifts']]) {
      expect(supportsTableQueryRoute(module, path)).toBe(false)
      const r = response(base)
      let called = false
      tableQueryRouteGuard({ query: { tableQuery: '{}' }, method: 'GET', baseUrl: `/api/v1/${module}`, path } as any, r.res, () => { called = true })
      expect(called).toBe(false)
      expect(r.code()).toBe(422)
    }
    expect(supportsTableQueryRoute('sales', '/orders')).toBe(true)
    expect(supportsTableQueryRoute('stores', '/lots/abc/pieces')).toBe(true)
  })

  test('schemas cannot silently strip tableQuery; responses cannot silently ignore it', () => {
    const r = response(base)
    let called = false
    validate({ query: z.object({}) })({ query: { tableQuery: '{}' } } as any, r.res, () => { called = true })
    expect(called).toBe(false)
    expect(r.code()).toBe(422)
    success(r.res, [])
    expect(r.code()).toBe(422)
    paginated(r.res, [], 0, 1, 20)
    expect(r.code()).toBe(422)
  })
})
