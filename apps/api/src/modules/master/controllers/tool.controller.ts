import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, asc } from 'drizzle-orm'
import { db } from '@/config/database'
import { tools } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { redact, type RedactRules } from '@/utils/visibility'
import { toolCols, type ToolInsert } from '../master.types'
import { listParams, role, sendPage, paginate, whereAll, searchOn, n } from '../master.helpers'
import { newToolValues } from '../masterWrites'

// ── Field visibility per role (see utils/visibility) ─────────────────────────
const toolRules: RedactRules = { cost: ['costPerUnit'] }

export const toolController = {
  /** Tools with remaining life as a percentage of total life. */
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(tools, ['id', 'code', 'name', 'toolType', 'specification', 'lifeUnit', 'totalLife', 'currentLifeRemaining', 'make', 'isConsumable', 'isActive']), tools.id)
      const params = listParams(req)
      const where = tq.whereWith(whereAll([
        searchOn(params.search, tools.name, tools.code),
        params.isActive !== undefined ? eq(tools.isActive, params.isActive) : undefined,
      ]))
      const result = await paginate(params, tools, where, (limit, offset) =>
        db.select(toolCols).from(tools).where(where).orderBy(...tq.orderBy(asc(tools.code))).limit(limit).offset(offset))
      const rows = result.items.map(t => {
        const total = n(t.totalLife)
        const lifeRemainingPct = total > 0 ? Math.max(0, Math.min(100, Math.round((n(t.currentLifeRemaining) / total) * 100))) : 0
        return { ...t, lifeRemainingPct }
      })
      const page = { ...result, items: rows }
      sendPage(res, redact(role(req), page, toolRules))
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as ToolInsert
      const [tool] = await db.insert(tools).values(newToolValues(data)).returning(toolCols)
      success(res, redact(role(req), tool, toolRules), 'Tool created', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = { ...(req.body as Partial<ToolInsert>) }
      // Name emptied: the tool is called by its code
      if ('name' in data && !data.name?.trim()) {
        if (data.code) data.name = data.code
        else {
          const [cur] = await db.select({ code: tools.code }).from(tools).where(eq(tools.id, req.params.id))
          if (!cur) throw new AppError('Tool not found', 404)
          data.name = cur.code
        }
      }
      const [tool] = await db.update(tools).set(data).where(eq(tools.id, req.params.id)).returning(toolCols)
      if (!tool) throw new AppError('Tool not found', 404)
      success(res, redact(role(req), tool, toolRules), 'Tool updated')
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await db.update(tools).set({ isActive: false }).where(eq(tools.id, req.params.id))
      success(res, null, 'Tool deactivated')
    } catch (err) { next(err) }
  },
}
