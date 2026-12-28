// Batches: create, material, stock to plan, update.
import { workTypeOf } from '@/modules/master/stepWork'
import { Request, Response, NextFunction } from 'express'
import { eq, and, sql, inArray, ne } from 'drizzle-orm'
import { db } from '@/config/database'
import { workOrders, jobCards, routingOperations, salesOrders, soItems, operations } from '@/db/schema'
import { generateNumber, nextBatchNumber, partCodeOf } from '@/utils/numberSequence'
import { generateJobCardQR } from '@/utils/qrcode'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { assertItemsReleased } from '@/modules/master/itemRelease'
import { stockToPlan } from '@/modules/stores/itemStockLedger'
import { workOrderMaterial } from '@/modules/stores/workOrderMaterial'
import { issueItemToWo } from '@/modules/stores/controllers/itemStock.controller'
import { where } from '../../production.helpers'
import type { CreateWorkOrderBody, UpdateWorkOrderBody } from '../../production.validation'
import { assertBatchNoFree, renumberBatch } from './shared'

export const editHandlers = {
  /**
   * New batch. From a Sales Order line (`soItemId`): item and SO come from the line; qty (line qty − qty
   * already on its batches) and due date (line / SO delivery date) too, unless given.
   */
  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data: CreateWorkOrderBody = req.body
      const createdBy: string = req.user!.userId
      let { itemId, qty, soId, dueDate } = data
      if (data.soItemId) {
        const [line] = await db
          .select({
            soId: soItems.soId, itemId: soItems.itemId, qty: soItems.qty, deliveryDate: soItems.deliveryDate,
            soNo: salesOrders.soNo, soStatus: salesOrders.status, soDeliveryDate: salesOrders.deliveryDate,
          })
          .from(soItems)
          .innerJoin(salesOrders, eq(soItems.soId, salesOrders.id))
          .where(eq(soItems.id, data.soItemId))
          .limit(1)
        if (!line) throw new AppError('Sales Order line not found', 404)
        if (line.soStatus === 'CANCELLED' || line.soStatus === 'CLOSED') {
          throw new AppError(`Sales Order ${line.soNo} is ${line.soStatus.toLowerCase()}`, 422)
        }
        if (itemId && itemId !== line.itemId) throw new AppError('The item does not match the Sales Order line', 422)
        if (soId && soId !== line.soId) throw new AppError('The Sales Order does not match the line', 422)
        itemId = line.itemId
        soId = line.soId
        if (!qty) {
          const [{ onWos }] = await db
            .select({ onWos: sql<string>`coalesce(sum(${workOrders.qty}), 0)` })
            .from(workOrders)
            .where(and(eq(workOrders.soItemId, data.soItemId), ne(workOrders.status, 'CANCELLED')))
          const left = Number(line.qty) - Number(onWos)
          if (left <= 0) {
            throw new AppError(`The whole line quantity of ${line.soNo} is already on batches — enter a quantity to make more`, 422)
          }
          qty = String(left)
        }
        dueDate = dueDate ?? line.deliveryDate ?? line.soDeliveryDate
      }
      if (!itemId || !qty) throw new AppError('Item and quantity are required', 422)
      // Only released items (approved drawing + routing) go into production
      await assertItemsReleased([itemId], 'make them')

      const { operations: opRows, fromItemLotId, ...woData } = data

      const result = await db.transaction(async (tx) => {
        // No batch no. typed: <customer part code>-<count of that part's batches>-<batch size> (PI1729-12-20), given now
        // so the batch is known by it everywhere from the start (stock, batch, operator panel, dispatch)
        if (woData.lotNo) await assertBatchNoFree(tx, woData.lotNo)
        const batchNo = woData.lotNo || await nextBatchNumber(tx, await partCodeOf(tx, itemId), Number(qty))
        const [wo] = await tx
          .insert(workOrders)
          // The batch no. is the batch's only number: wo_no and lot_no always hold the same
          .values({ ...woData, itemId, qty, soId, dueDate, woNo: batchNo, lotNo: batchNo, createdBy })
          .returning({ id: workOrders.id, woNo: workOrders.woNo, status: workOrders.status, soItemId: workOrders.soItemId, lotNo: workOrders.lotNo })
        // Made from Item Stock: the pieces leave stock now and show as in production on that stock lot
        if (fromItemLotId) await issueItemToWo(tx, { lotId: fromItemLotId, woId: wo.id, qty: Number(qty) }, createdBy)

        // If manager provided operations on the form, create job cards immediately (no separate release needed)
        if (opRows && opRows.length > 0) {
          const sorted = [...opRows].sort((a, b) => a.sequence - b.sequence)
          // Each operation's kind: its routing step's when picked from the routing, else from the operation type
          const formTypes = new Map((await tx.select({ id: operations.id, type: operations.operationType }).from(operations)
            .where(inArray(operations.id, sorted.map(o => o.operationId)))).map(r => [r.id, r.type] as const))
          const stepKinds = new Map((await tx.select({ id: routingOperations.id, workType: routingOperations.workType }).from(routingOperations)
            .where(inArray(routingOperations.id, sorted.flatMap(o => (o.routingOperationId ? [o.routingOperationId] : []))))).map(r => [r.id, r.workType] as const))
          const formKind = (o: (typeof sorted)[number]) =>
            workTypeOf({ workType: o.isExternal ? 'OUTSIDE' : (o.routingOperationId ? stepKinds.get(o.routingOperationId) : null), isExternal: o.isExternal }, formTypes.get(o.operationId))
          const createdJcs: { id: string; jcNo: string; sequence: number }[] = []
          for (let i = 0; i < sorted.length; i++) {
            const op = sorted[i]
            const jcNo = await generateNumber('JOB_CARD', tx)
            const qrCode = await generateJobCardQR(jcNo)
            const [jc] = await tx.insert(jobCards).values({
              jcNo,
              woId: wo.id,
              operationId: op.operationId,
              routingOperationId: op.routingOperationId ?? null,
              sequence: i + 1,           // re-sequence 1,2,3… in the manager's chosen order
              plannedQty: qty,
              status: 'PENDING',
              workType: formKind(op),
              isExternal: formKind(op) === 'OUTSIDE',
              vendorId: op.vendorId ?? null,
              qrCode,
            }).returning({ id: jobCards.id, jcNo: jobCards.jcNo, sequence: jobCards.sequence })
            createdJcs.push(jc)
          }
          return { ...wo, jobCards: createdJcs }
        }

        return { ...wo, jobCards: [] }
      })

      success(res, result, 'Batch created', 201)
    } catch (err) { next(err) }
  },

  /** The bar of a batch whose item starts from bar: needed and issued so far. */
  material: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await workOrderMaterial(db, req.params.id))
    } catch (err) { next(err) }
  },

  /** GET /work-orders/stock-to-plan?itemId=&soId= — item stock behind a new batch (shown on the form). */
  stockToPlan: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { itemId, soId } = req.query as { itemId: string; soId?: string }
      success(res, await stockToPlan(db, itemId, soId || null))
    } catch (err) { next(err) }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id
      const data: UpdateWorkOrderBody = req.body
      const [current] = await db.select({ woNo: workOrders.woNo, status: workOrders.status, itemId: workOrders.itemId, qty: workOrders.qty, soId: workOrders.soId })
        .from(workOrders).where(eq(workOrders.id, id)).limit(1)
      if (!current) throw new AppError('Batch not found', 404)
      // Another batch no.: only before release. Blank = keep the one it has (a batch always has a number)
      const { lotNo, ...changes } = data
      const batchNo = lotNo && lotNo !== current.woNo ? lotNo : null
      if (batchNo) {
        if (current.status !== 'PLANNED') throw new AppError('The batch number can only be changed before release — its pieces carry it', 422)
      }
      // After release the operations, lot, pieces and tasks are built from item + qty: they can't change any more
      if (current.status !== 'PLANNED') {
        const changed = (['itemId', 'qty', 'soId'] as const).filter(k => data[k] !== undefined && String(data[k]) !== String(current[k] ?? ''))
        if (changed.length) {
          throw new AppError('Item, quantity and sales order can only be changed before release — create another batch instead', 422)
        }
      } else if (data.itemId && data.itemId !== current.itemId) {
        await assertItemsReleased([data.itemId], 'make them')
      }
      const wo = await db.transaction(async (tx) => {
        if (batchNo) {
          await assertBatchNoFree(tx, batchNo, id)
          await renumberBatch(tx, id, batchNo)
        }
        if (Object.keys(changes).length) await tx.update(workOrders).set(changes).where(eq(workOrders.id, id))
        const [row] = await tx.select({ id: workOrders.id, woNo: workOrders.woNo, status: workOrders.status })
          .from(workOrders).where(eq(workOrders.id, id)).limit(1)
        return row
      })
      success(res, wo, 'Batch updated')
    } catch (err) { next(err) }
  },
}
