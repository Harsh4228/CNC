// Tool issue / return — shared by the tool routes (/tools/:id/issue|return) and the issue routes (/issues).
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { tools, toolIssues, employees, jobCards } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { toolIssueColumns } from './toolroom.types'
import { withIssueState } from './toolroom.helpers'

export const getToolIssue = async (issueId: string) => {
  const [issue] = await db
    .select(toolIssueColumns)
    .from(toolIssues)
    .leftJoin(tools, eq(toolIssues.toolId, tools.id))
    .leftJoin(employees, eq(toolIssues.issuedTo, employees.id))
    .leftJoin(jobCards, eq(toolIssues.jobCardId, jobCards.id))
    .where(eq(toolIssues.id, issueId))
    .limit(1)
  if (!issue) throw new AppError('Tool issue record not found', 404)
  return withIssueState(issue)
}

export const issueTool = async (toolId: string, jobCardId: string | null | undefined, issuedTo: string, issuedQty: number) => {
  const [tool] = await db.select({ id: tools.id, isActive: tools.isActive }).from(tools).where(eq(tools.id, toolId)).limit(1)
  if (!tool) throw new AppError('Tool not found', 404)
  if (!tool.isActive) throw new AppError('Tool is inactive and cannot be issued', 400)

  const [issue] = await db
    .insert(toolIssues)
    .values({ toolId, jobCardId: jobCardId ?? null, issuedTo, issuedQty, returnedQty: 0 })
    .returning({ id: toolIssues.id })
  return getToolIssue(issue.id)
}

/** Returns an open issue. returnedQty defaults to the issued qty and may not exceed it. */
export const returnToolIssue = async (issueId: string, returnedQty?: number, conditionOnReturn?: string | null, toolId?: string) => {
  const current = await getToolIssue(issueId)
  if (toolId && current.toolId !== toolId) throw new AppError('Tool issue record not found for this tool', 404)
  if (!current.isOpen) throw new AppError('This tool issue has already been returned', 409)
  const qty = returnedQty ?? current.issuedQty
  if (qty > current.issuedQty) throw new AppError(`Returned qty cannot exceed issued qty (${current.issuedQty})`, 400)

  await db
    .update(toolIssues)
    .set({ returnedQty: qty, returnedAt: new Date(), conditionOnReturn: conditionOnReturn ?? null })
    .where(eq(toolIssues.id, issueId))
  return getToolIssue(issueId)
}
