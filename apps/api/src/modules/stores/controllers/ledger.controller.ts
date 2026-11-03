import { tableQueryFor, tableColumns } from '@/utils/tableQuery'
import { Request, Response, NextFunction } from 'express'
import { eq, count, desc } from 'drizzle-orm'
import { db } from '@/config/database'
import { materialLots, stockLedger, materials } from '@/db/schema'
import { paginated } from '@/utils/response'
import type { LedgerQuery } from '../stores.validation'
import { pageOf, whereOf } from '../stores.helpers'

// Visibility: stores responses carry quantities only — no unit cost / stock valuation is selected,
// so there is nothing to redact per role.

export const ledgerController = {
  // Stock ledger / transaction history
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tq = tableQueryFor(req, res, tableColumns(stockLedger, ['id', 'txnType', 'qty', 'referenceId', 'referenceType', 'txnDate', 'balanceAfter', 'notes']), stockLedger.id)
      const params = req.query as unknown as LedgerQuery
      const { page, pageSize, offset } = pageOf(params, 30)
      const where = tq.whereWith(whereOf([
        params.materialId ? eq(stockLedger.materialId, params.materialId) : undefined,
        params.txnType ? eq(stockLedger.txnType, params.txnType) : undefined,
      ]))

      const ledger = await db
        .select({
          id: stockLedger.id,
          txnType: stockLedger.txnType,
          qty: stockLedger.qty,
          referenceId: stockLedger.referenceId,
          referenceType: stockLedger.referenceType,
          txnDate: stockLedger.txnDate,
          balanceAfter: stockLedger.balanceAfter,
          notes: stockLedger.notes,
          material: { name: materials.name, code: materials.code, unit: materials.unit },
          lotNo: materialLots.lotNo,
        })
        .from(stockLedger)
        .leftJoin(materials, eq(stockLedger.materialId, materials.id))
        .leftJoin(materialLots, eq(stockLedger.lotId, materialLots.id))
        .where(where)
        .orderBy(...tq.orderBy(desc(stockLedger.txnDate)))
        .limit(pageSize)
        .offset(offset)

      const [{ total }] = await db.select({ total: count() }).from(stockLedger).where(where)
      paginated(res, ledger, Number(total), page, pageSize)
    } catch (err) { next(err) }
  },
}
