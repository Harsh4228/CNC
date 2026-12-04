// Tool issue / return — shared by the tool routes (/tools/:id/issue|return) and the issue routes (/issues).
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { tools, toolIssues, employees, jobCards } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { toolIssueColumns } from './toolroom.types'
import { withIssueState } from './toolroom.helpers'
import { lockLine, moveStock } from './toolingStock'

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

/** What a return means for the stock: only a good tool goes back on the shelf. */
export const conditionOfReturn = (condition: string | null | undefined) => {
  const c = condition?.trim().toUpperCase() || 'GOOD'
  return { condition: c, backInStock: c === 'GOOD' }
}

/**
 * Takes the tools out of stock. A reusable tool (holder, boring bar) stays open until it is returned; a tool that wears
 * out is used up, so its issue is closed at once and it stays on record against the job.
 */
export const issueTool = async (
  toolId: string, jobCardId: string | null | undefined, issuedTo: string, issuedQty: number, userId?: string | null, notes?: string | null,
) => {
  const id = await db.transaction(async (tx) => {
    const line = await lockLine(tx, 'tool', toolId)
    if (!line.isActive) throw new AppError('Tool is inactive and cannot be issued', 400)
    const [issue] = await tx
      .insert(toolIssues)
      .values({
        toolId, jobCardId: jobCardId ?? null, issuedTo, issuedQty, returnedQty: 0,
        ...(line.isConsumable ? { returnedAt: new Date(), conditionOnReturn: 'CONSUMED' } : {}),
      })
      .returning({ id: toolIssues.id })
    // Usage always counts: a tool code never entered as received can still be issued (shown as used, not entered)
    await moveStock(tx, {
      kind: 'tool', id: toolId, delta: -issuedQty, txnType: 'ISSUE', jobCardId, employeeId: issuedTo, toolIssueId: issue.id, userId, allowNegative: true,
      reason: line.qty >= issuedQty ? notes : [notes, 'not in the entered stock'].filter(Boolean).join(' · '),
    })
    return issue.id
  })
  return getToolIssue(id)
}

/** Returns an open issue. returnedQty defaults to the issued qty and may not exceed it. */
export const returnToolIssue = async (issueId: string, returnedQty?: number, conditionOnReturn?: string | null, toolId?: string, userId?: string | null) => {
  const current = await getToolIssue(issueId)
  if (toolId && current.toolId !== toolId) throw new AppError('Tool issue record not found for this tool', 404)
  if (!current.isOpen) throw new AppError('This tool issue has already been returned', 409)
  const qty = returnedQty ?? current.issuedQty
  if (qty > current.issuedQty) throw new AppError(`Returned qty cannot exceed issued qty (${current.issuedQty})`, 400)

  const { condition, backInStock } = conditionOfReturn(conditionOnReturn)
  await db.transaction(async (tx) => {
    await tx.update(toolIssues).set({ returnedQty: qty, returnedAt: new Date(), conditionOnReturn: condition }).where(eq(toolIssues.id, issueId))
    await moveStock(tx, {
      kind: 'tool', id: current.toolId, delta: backInStock ? qty : 0, txnType: backInStock ? 'RETURN' : 'SCRAP',
      jobCardId: current.jobCardId, employeeId: current.issuedTo, toolIssueId: issueId,
      reason: backInStock ? null : `${qty} returned ${condition.toLowerCase()}, not back in stock`, userId,
    })
  })
  return getToolIssue(issueId)
}
