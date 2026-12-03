// Shared helpers for the master controllers: request accessors, paging, search, number formatting.
import { Request, Response, NextFunction } from 'express'
import { and, or, count, ilike, eq, asc, type SQL } from 'drizzle-orm'
import type { PgTable, PgColumn, PgTableWithColumns } from 'drizzle-orm/pg-core'
import { db } from '@/config/database'
import { paginated, success } from '@/utils/response'
import { AppError } from '@/middleware/errorHandler'
import type { ListParams, Page, RoutingStatus, AgingBucket } from './master.types'
import { tableQueryFor } from '@/utils/tableQuery'

// Validated by listQuery / listQueryWith in master.routes.ts: already typed & coerced
export const listParams = (req: Request) => req.query as unknown as ListParams
export const role = (req: Request) => req.user?.role
export const sendPage = (res: Response, r: Page) => paginated(res, r.items, r.total, r.page, r.pageSize)

export const getPagination = (params: ListParams) => {
  const page = params.page ?? 1
  const pageSize = params.pageSize ?? 20
  return { page, pageSize, offset: (page - 1) * pageSize }
}

export const whereAll = (conditions: (SQL | undefined)[]) => {
  const list = conditions.filter((c): c is SQL => !!c)
  return list.length ? and(...list) : undefined
}

const like = (search?: string) => (search ? `%${search}%` : undefined)

export const searchOn = (search: string | undefined, ...cols: Parameters<typeof ilike>[0][]) => {
  const term = like(search)
  return term ? or(...cols.map(c => ilike(c, term))) : undefined
}

/** Runs the page query and the matching count in parallel. */
export const paginate = async <T>(
  params: ListParams,
  table: PgTable,
  where: SQL | undefined,
  fetch: (limit: number, offset: number) => Promise<T[]>,
): Promise<Page<T>> => {
  const { page, pageSize, offset } = getPagination(params)
  const [rows, [{ total }]] = await Promise.all([
    fetch(pageSize, offset),
    db.select({ total: count() }).from(table).where(where),
  ])
  return { items: rows, total: Number(total), page, pageSize }
}

export const n = (v: unknown) => Number(v ?? 0) || 0
export const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null)
export const money = (v: number) => Math.round(v * 100) / 100
export const DAY_MS = 86_400_000
export const daysBetween = (from: Date, to: Date) => Math.floor((to.getTime() - from.getTime()) / DAY_MS)

export const routingStatus = (r: { isActive: boolean; approvedAt: Date | null }): RoutingStatus =>
  !r.isActive ? 'OBSOLETE' : r.approvedAt ? 'APPROVED' : 'DRAFT'

/** Overdue buckets by days past the due date. */
export const agingBucket = (daysPastDue: number): AgingBucket =>
  daysPastDue <= 30 ? '0-30' : daysPastDue <= 60 ? '31-60' : daysPastDue <= 90 ? '61-90' : '90+'

/**
 * Generates standard list/get/create/update/remove handlers for a simple master table.
 * Controllers that need extra methods (custom list, related data, etc.) should spread these
 * and override as needed:  export const myController = { ...makeCrudController(...), list: ... }
 */
export function makeCrudController<TInsert extends Record<string, unknown>>(options: {
  table: PgTableWithColumns<any> & { id: PgColumn; isActive?: PgColumn }
  cols: Record<string, PgColumn>
  singularName: string
  /** Columns to search on (default: name and code if they exist on the table) */
  searchCols?: PgColumn[]
  /** Column to order results by (default: code, then name, then id) */
  orderCol?: PgColumn
  /** Read-only extras worked out for the list and the get (subqueries), never written */
  readCols?: Record<string, SQL>
}) {
  const { table, cols, singularName } = options
  const readSel = { ...cols, ...(options.readCols ?? {}) }
  const searchCols = options.searchCols ?? [
    (table as any).name,
    (table as any).code,
  ].filter(Boolean) as PgColumn[]
  const orderCol: PgColumn = options.orderCol ?? (table as any).code ?? (table as any).name ?? (table as any).id

  return {
    list: async (req: Request, res: Response, next: NextFunction) => {
      try {
        const params = listParams(req)
        const tq = tableQueryFor(req, res, cols, table.id)
        const where = tq.whereWith(whereAll([
          searchCols.length ? searchOn(params.search, ...searchCols) : undefined,
          params.isActive !== undefined && (table as any).isActive
            ? eq((table as any).isActive, params.isActive)
            : undefined,
        ]))
        const result = await paginate(params, table, where, (limit, offset) =>
          db.select(readSel).from(table).where(where).orderBy(...tq.orderBy(asc(orderCol))).limit(limit).offset(offset))
        sendPage(res, result)
      } catch (err) { next(err) }
    },

    get: async (req: Request, res: Response, next: NextFunction) => {
      try {
        const [row] = await db.select(readSel).from(table).where(eq((table as any).id, req.params.id)).limit(1)
        if (!row) throw new AppError(`${singularName} not found`, 404)
        success(res, row)
      } catch (err) { next(err) }
    },

    create: async (req: Request, res: Response, next: NextFunction) => {
      try {
        const [row] = await db.insert(table).values(req.body as TInsert).returning(cols)
        success(res, row, `${singularName} created`, 201)
      } catch (err) { next(err) }
    },

    update: async (req: Request, res: Response, next: NextFunction) => {
      try {
        const [row] = await db.update(table).set(req.body as Partial<TInsert>).where(eq((table as any).id, req.params.id)).returning(cols)
        if (!row) throw new AppError(`${singularName} not found`, 404)
        success(res, row, `${singularName} updated`)
      } catch (err) { next(err) }
    },

    remove: async (req: Request, res: Response, next: NextFunction) => {
      try {
        await db.update(table).set({ isActive: false } as any).where(eq((table as any).id, req.params.id))
        success(res, null, `${singularName} deactivated`)
      } catch (err) { next(err) }
    },
  }
}
