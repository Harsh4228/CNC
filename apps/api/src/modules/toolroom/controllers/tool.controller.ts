import { Request, Response, NextFunction } from 'express'
import { eq, desc, ilike, or } from 'drizzle-orm'
import { db } from '@/config/database'
import { tools, toolIssues, operationTools, employees, jobCards } from '@/db/schema'
import { success } from '@/utils/response'
import { redact, type RedactRules } from '@/utils/visibility'
import { toolColumns, toolIssueColumns } from '../toolroom.types'
import { q, whereAll, like, withLife, withIssueState } from '../toolroom.helpers'
import { issueTool, returnToolIssue } from '../toolIssue'

/** Tool purchase cost reaches roles with costing.view only. */
const TOOL_RULES: RedactRules = { cost: ['costPerUnit'] }

export const toolController = {
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const params = q<{ search?: string; lowLife?: boolean }>(req)
      const rows = await db
        .select(toolColumns)
        .from(tools)
        .where(whereAll([
          eq(tools.isActive, true),
          params.search ? or(ilike(tools.code, like(params.search)), ilike(tools.name, like(params.search))) : undefined,
        ]))
        .orderBy(tools.code)
      const all = rows.map(withLife)
      const list = params.lowLife ? all.filter(t => t.lifeLowAlert) : all
      success(res, redact(req.user?.role, list, TOOL_RULES))
    } catch (err) { next(err) }
  },

  issue: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { jobCardId, issuedTo, issuedQty } = req.body
      success(res, await issueTool(req.params.id, jobCardId, issuedTo, issuedQty, req.user?.userId), 'Tool issued', 201)
    } catch (err) { next(err) }
  },

  return: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { issueId, returnedQty, conditionOnReturn } = req.body
      success(res, await returnToolIssue(issueId, returnedQty, conditionOnReturn, req.params.id, req.user?.userId), 'Tool returned')
    } catch (err) { next(err) }
  },

  getUsageHistory: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const history = (await db
        .select(toolIssueColumns)
        .from(toolIssues)
        .leftJoin(tools, eq(toolIssues.toolId, tools.id))
        .leftJoin(employees, eq(toolIssues.issuedTo, employees.id))
        .leftJoin(jobCards, eq(toolIssues.jobCardId, jobCards.id))
        .where(eq(toolIssues.toolId, req.params.id))
        .orderBy(desc(toolIssues.issuedAt))).map(withIssueState)
      success(res, history)
    } catch (err) { next(err) }
  },

  /** Tools required by a routing operation (operator lookup). */
  getOperationTools: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const list = (await db
        .select({
          id: operationTools.id,
          quantity: operationTools.quantity,
          expectedLifePieces: operationTools.expectedLifePieces,
          toolId: tools.id,
          toolCode: tools.code,
          toolName: tools.name,
          toolType: tools.toolType,
          lifeUnit: tools.lifeUnit,
          totalLife: tools.totalLife,
          currentLifeRemaining: tools.currentLifeRemaining,
        })
        .from(operationTools)
        .leftJoin(tools, eq(operationTools.toolId, tools.id))
        .where(eq(operationTools.routingOperationId, req.params.id))).map(withLife)
      success(res, list)
    } catch (err) { next(err) }
  },
}
