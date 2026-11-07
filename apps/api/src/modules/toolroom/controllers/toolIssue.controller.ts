import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, count, desc, ilike, or } from 'drizzle-orm'
import { db } from '@/config/database'
import { tools, toolIssues, employees, jobCards } from '@/db/schema'
import { success, paginated } from '@/utils/response'
import { toolIssueColumns, type IssueState, type Page } from '../toolroom.types'
import { q, paging, whereAll, like, withIssueState, issueStateFilter } from '../toolroom.helpers'
import { issueTool, returnToolIssue } from '../toolIssue'

export const toolIssueController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, {
        ...tableColumns(toolIssues, ['id', 'toolId', 'jobCardId', 'issuedTo', 'issuedQty', 'returnedQty', 'issuedAt', 'returnedAt', 'conditionOnReturn']),
        toolCode: tools.code, toolName: tools.name, issuedToName: employees.name,
      }, toolIssues.id)
      const params = q<Page & { status?: IssueState; toolId?: string; search?: string }>(req)
      const { page, pageSize, offset } = paging(params)
      const where = tq.whereWith(whereAll([
        issueStateFilter(toolIssues.returnedAt, params.status),
        params.toolId ? eq(toolIssues.toolId, params.toolId) : undefined,
        params.search
          ? or(ilike(tools.code, like(params.search)), ilike(tools.name, like(params.search)), ilike(employees.name, like(params.search)))
          : undefined,
      ]))
      const rows = await db
        .select(toolIssueColumns)
        .from(toolIssues)
        .leftJoin(tools, eq(toolIssues.toolId, tools.id))
        .leftJoin(employees, eq(toolIssues.issuedTo, employees.id))
        .leftJoin(jobCards, eq(toolIssues.jobCardId, jobCards.id))
        .where(where)
        .orderBy(...tq.orderBy(desc(toolIssues.issuedAt)))
        .limit(pageSize)
        .offset(offset)
      const [{ total }] = await db
        .select({ total: count() })
        .from(toolIssues)
        .leftJoin(tools, eq(toolIssues.toolId, tools.id))
        .leftJoin(employees, eq(toolIssues.issuedTo, employees.id))
        .where(where)
      paginated(res, rows.map(withIssueState), Number(total), page, pageSize)
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { toolId, jobCardId, issuedTo, issuedQty } = req.body
      success(res, await issueTool(toolId, jobCardId, issuedTo, issuedQty, req.user?.userId), 'Tool issued', 201)
    } catch (err) { next(err) }
  },

  return: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { returnedQty, conditionOnReturn } = req.body
      success(res, await returnToolIssue(req.params.id, returnedQty, conditionOnReturn, undefined, req.user?.userId), 'Tool returned')
    } catch (err) { next(err) }
  },
}
