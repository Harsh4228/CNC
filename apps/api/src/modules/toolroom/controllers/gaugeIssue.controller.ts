import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, count, desc, ilike, or } from 'drizzle-orm'
import { db } from '@/config/database'
import { gauges, gaugeIssues, employees } from '@/db/schema'
import { paginated } from '@/utils/response'
import { gaugeIssueColumns, type IssueState, type Page } from '../toolroom.types'
import { q, paging, whereAll, like, issueStateFilter } from '../toolroom.helpers'

export const gaugeIssueController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, {
        ...tableColumns(gaugeIssues, ['id', 'gaugeId', 'jobCardId', 'inspectionId', 'issuedTo', 'issuedAt', 'returnedAt', 'purpose']),
        gaugeCode: gauges.code, gaugeName: gauges.name,
      }, gaugeIssues.id)
      const params = q<Page & { status?: IssueState; gaugeId?: string; search?: string }>(req)
      const { page, pageSize, offset } = paging(params)
      const where = tq.whereWith(whereAll([
        issueStateFilter(gaugeIssues.returnedAt, params.status),
        params.gaugeId ? eq(gaugeIssues.gaugeId, params.gaugeId) : undefined,
        params.search ? or(ilike(gauges.code, like(params.search)), ilike(gauges.name, like(params.search))) : undefined,
      ]))
      const rows = await db
        .select(gaugeIssueColumns)
        .from(gaugeIssues)
        .leftJoin(gauges, eq(gaugeIssues.gaugeId, gauges.id))
        .leftJoin(employees, eq(gaugeIssues.issuedTo, employees.id))
        .where(where)
        .orderBy(...tq.orderBy(desc(gaugeIssues.issuedAt)))
        .limit(pageSize)
        .offset(offset)
      const [{ total }] = await db
        .select({ total: count() })
        .from(gaugeIssues)
        .leftJoin(gauges, eq(gaugeIssues.gaugeId, gauges.id))
        .where(where)
      paginated(res, rows, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },
}
