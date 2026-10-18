import { Request, Response, NextFunction } from 'express'
import { asc, desc, eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { shopCosts } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { shopOverhead } from '@/services/shopOverhead'
import { updateCostingSettings } from '@/services/costingSettings'
import type { ShopCostInput, ShopCalendarInput } from '../finance.validation'

const cols = {
  id: shopCosts.id, name: shopCosts.name, category: shopCosts.category, amount: shopCosts.amount,
  frequency: shopCosts.frequency, notes: shopCosts.notes, isActive: shopCosts.isActive, updatedAt: shopCosts.updatedAt,
}

export const shopCostController = {
  /** Every cost line with the summary (₹ per month / day / hour / minute and per machine hour). */
  list: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const [rows, summary] = await Promise.all([
        db.select(cols).from(shopCosts).orderBy(desc(shopCosts.isActive), asc(shopCosts.category), asc(shopCosts.name)),
        shopOverhead(),
      ])
      success(res, { items: rows, summary })
    } catch (err) { next(err) }
  },

  /** Just the summary — dashboard card and quotes. */
  summary: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await shopOverhead())
    } catch (err) { next(err) }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as ShopCostInput
      const [row] = await db.insert(shopCosts).values(data).returning(cols)
      success(res, row, 'Cost added', 201)
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as Partial<ShopCostInput>
      const [row] = await db.update(shopCosts).set({ ...data, updatedAt: new Date() }).where(eq(shopCosts.id, req.params.id)).returning(cols)
      if (!row) throw new AppError('Cost not found', 404)
      success(res, row, 'Cost updated')
    } catch (err) { next(err) }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [row] = await db.delete(shopCosts).where(eq(shopCosts.id, req.params.id)).returning({ id: shopCosts.id })
      if (!row) throw new AppError('Cost not found', 404)
      success(res, null, 'Cost removed')
    } catch (err) { next(err) }
  },

  /** Working days a month and hours a day the per-day / per-hour figures use. */
  updateCalendar: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as ShopCalendarInput
      await updateCostingSettings(data, req.user?.userId)
      success(res, await shopOverhead(), 'Shop calendar updated')
    } catch (err) { next(err) }
  },
}
