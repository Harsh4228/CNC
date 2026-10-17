import { Request, Response, NextFunction } from 'express'
import { and, desc, eq, gte, inArray, lte, sql, type SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import {
  pieceLogs, pieceRejectLog, rejectReasons, downtimeLogs, jobCards, workOrders, items, operations, machines,
  employees, shifts, routingOperations, maintenanceTickets, pieceOperations, productionPieces,
} from '@/db/schema'
import { success } from '@/utils/response'
import { round1, pct } from '../reports.helpers'
import type { DetailFilter } from '../reports.types'

export const detailController = {
  /**
   * Every production entry (who logged how many good / rejected pieces, when, on which machine, job card,
   * work order and item — with reject reasons and the piece serials finished in that entry) and every
   * downtime entry (who, machine, reason, duration, maintenance ticket) matching the filter.
   */
  list: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const f = req.query as unknown as DetailFilter
      const include = f.include ?? 'all'
      const prodWhere: SQL[] = [gte(pieceLogs.loggedAt, f.from), lte(pieceLogs.loggedAt, f.to)]
      if (f.machineId) prodWhere.push(eq(jobCards.machineId, f.machineId))
      if (f.operatorId) prodWhere.push(eq(pieceLogs.operatorId, f.operatorId))
      if (f.jobCardId) prodWhere.push(eq(pieceLogs.jobCardId, f.jobCardId))
      if (f.woId) prodWhere.push(eq(jobCards.woId, f.woId))
      if (f.rejectsOnly) prodWhere.push(sql`${pieceLogs.rejectQty} > 0`)
      if (f.reason) {
        prodWhere.push(sql`exists (select 1 from ${pieceRejectLog} prl join ${rejectReasons} rr on rr.id = prl.reject_reason_id
      where prl.piece_log_id = ${pieceLogs.id} and (rr.description = ${f.reason} or rr.code = ${f.reason}))`)
      }

      const production = include === 'downtime' ? [] : await db
        .select({
          id: pieceLogs.id, loggedAt: pieceLogs.loggedAt, goodQty: pieceLogs.goodQty, rejectQty: pieceLogs.rejectQty,
          operatorId: employees.id, operatorCode: employees.code, operatorName: employees.name, shiftName: shifts.name,
          machineId: machines.id, machineCode: machines.code, machineName: machines.name,
          jobCardId: jobCards.id, jcNo: jobCards.jcNo, sequence: jobCards.sequence, operationName: operations.name,
          woId: workOrders.id, woNo: workOrders.woNo, itemCode: items.code, itemName: items.name,
          cycleMin: routingOperations.cycleTimeMin,
        })
        .from(pieceLogs)
        .innerJoin(jobCards, eq(pieceLogs.jobCardId, jobCards.id))
        .leftJoin(employees, eq(pieceLogs.operatorId, employees.id))
        .leftJoin(shifts, eq(pieceLogs.shiftId, shifts.id))
        .leftJoin(machines, eq(jobCards.machineId, machines.id))
        .leftJoin(operations, eq(jobCards.operationId, operations.id))
        .leftJoin(routingOperations, eq(jobCards.routingOperationId, routingOperations.id))
        .leftJoin(workOrders, eq(jobCards.woId, workOrders.id))
        .leftJoin(items, eq(workOrders.itemId, items.id))
        .where(and(...prodWhere))
        .orderBy(desc(pieceLogs.loggedAt))
        .limit(1000)

      // Reject reasons per entry
      const logIds = production.map(p => p.id)
      const reasons = logIds.length ? await db
        .select({ pieceLogId: pieceRejectLog.pieceLogId, qty: pieceRejectLog.qty, reason: rejectReasons.description, code: rejectReasons.code })
        .from(pieceRejectLog)
        .leftJoin(rejectReasons, eq(pieceRejectLog.rejectReasonId, rejectReasons.id))
        .where(inArray(pieceRejectLog.pieceLogId, logIds)) : []
      const reasonsBy = new Map<string, { reason: string; qty: number }[]>()
      for (const r of reasons) reasonsBy.set(r.pieceLogId, [...(reasonsBy.get(r.pieceLogId) ?? []), { reason: r.reason ?? r.code ?? 'Unspecified', qty: Number(r.qty) }])

      // Piece serials: a piece finished at an operation writes its piece-log entry in the same moment
      const jcIds = [...new Set(production.map(p => p.jobCardId))]
      const finished = jcIds.length ? await db
        .select({
          jobCardId: pieceOperations.jobCardId, completedAt: pieceOperations.completedAt, status: pieceOperations.status,
          serialNo: productionPieces.serialNo, pieceNo: productionPieces.pieceNo, rejectReason: pieceOperations.rejectReason,
        })
        .from(pieceOperations)
        .innerJoin(productionPieces, eq(pieceOperations.pieceId, productionPieces.id))
        .where(and(inArray(pieceOperations.jobCardId, jcIds), gte(pieceOperations.completedAt, new Date(f.from.getTime() - 60_000)), lte(pieceOperations.completedAt, new Date(f.to.getTime() + 60_000)))) : []
      const piecesFor = (p: typeof production[number]) => finished
        .filter(x => x.jobCardId === p.jobCardId && x.completedAt && Math.abs(x.completedAt.getTime() - p.loggedAt.getTime()) < 5_000)
        .map(x => ({ serialNo: x.serialNo, pieceNo: x.pieceNo, result: x.status, rejectReason: x.rejectReason }))

      const downWhere: SQL[] = [gte(downtimeLogs.startTime, f.from), lte(downtimeLogs.startTime, f.to)]
      if (f.machineId) downWhere.push(eq(downtimeLogs.machineId, f.machineId))
      if (f.operatorId) downWhere.push(eq(downtimeLogs.operatorId, f.operatorId))
      if (f.jobCardId) downWhere.push(eq(downtimeLogs.jobCardId, f.jobCardId))
      if (f.woId) downWhere.push(eq(jobCards.woId, f.woId))
      if (f.downtimeReason) downWhere.push(sql`${downtimeLogs.reasonCategory} = ${f.downtimeReason}`)
      const downtime = include === 'production' || f.rejectsOnly || f.reason ? [] : await db
        .select({
          id: downtimeLogs.id, startTime: downtimeLogs.startTime, endTime: downtimeLogs.endTime, durationMin: downtimeLogs.durationMin,
          reasonCategory: downtimeLogs.reasonCategory, description: downtimeLogs.description,
          operatorId: employees.id, operatorCode: employees.code, operatorName: employees.name, shiftName: shifts.name,
          machineId: machines.id, machineCode: machines.code, machineName: machines.name,
          jobCardId: jobCards.id, jcNo: jobCards.jcNo, woId: jobCards.woId, woNo: workOrders.woNo,
          ticketId: maintenanceTickets.id, ticketNo: maintenanceTickets.ticketNo, ticketStatus: maintenanceTickets.status,
        })
        .from(downtimeLogs)
        .leftJoin(employees, eq(downtimeLogs.operatorId, employees.id))
        .leftJoin(shifts, eq(downtimeLogs.shiftId, shifts.id))
        .leftJoin(machines, eq(downtimeLogs.machineId, machines.id))
        .leftJoin(jobCards, eq(downtimeLogs.jobCardId, jobCards.id))
        .leftJoin(workOrders, eq(jobCards.woId, workOrders.id))
        .leftJoin(maintenanceTickets, eq(downtimeLogs.maintenanceTicketId, maintenanceTickets.id))
        .where(and(...downWhere))
        .orderBy(desc(downtimeLogs.startTime))
        .limit(500)

      const now = Date.now()
      const productionOut = production.map(p => ({
        ...p,
        goodQty: Number(p.goodQty), rejectQty: Number(p.rejectQty), cycleMin: p.cycleMin === null ? null : Number(p.cycleMin),
        reasons: reasonsBy.get(p.id) ?? [],
        pieces: piecesFor(p),
      }))
      const downtimeOut = downtime.map(d => ({
        ...d,
        durationMin: round1(d.durationMin != null ? Number(d.durationMin) : ((d.endTime?.getTime() ?? now) - d.startTime.getTime()) / 60000),
        ongoing: !d.endTime,
      }))

      // Who: per operator totals
      const people = new Map<string, { operatorId: string; code: string; name: string; entries: number; goodQty: number; rejectQty: number; downtimeMin: number; machines: Set<string> }>()
      const person = (id: string | null, code: string | null, name: string | null) => {
        const k = id ?? 'unknown'
        let x = people.get(k)
        if (!x) { x = { operatorId: k, code: code ?? '', name: name ?? 'Not recorded', entries: 0, goodQty: 0, rejectQty: 0, downtimeMin: 0, machines: new Set() }; people.set(k, x) }
        return x
      }
      for (const p of productionOut) {
        const x = person(p.operatorId, p.operatorCode, p.operatorName)
        x.entries++; x.goodQty += p.goodQty; x.rejectQty += p.rejectQty
        if (p.machineCode) x.machines.add(p.machineCode)
      }
      for (const d of downtimeOut) {
        const x = person(d.operatorId, d.operatorCode, d.operatorName)
        x.downtimeMin += d.durationMin
        if (d.machineCode) x.machines.add(d.machineCode)
      }

      const good = productionOut.reduce((s, p) => s + p.goodQty, 0)
      const reject = productionOut.reduce((s, p) => s + p.rejectQty, 0)
      success(res, {
        summary: {
          entries: productionOut.length, goodQty: good, rejectQty: reject, rejectionPct: pct(reject, good + reject),
          downtimeEvents: downtimeOut.length, downtimeMin: round1(downtimeOut.reduce((s, d) => s + d.durationMin, 0)),
          operators: people.size, truncated: production.length === 1000,
        },
        byOperator: [...people.values()]
          .map(x => ({ ...x, machines: [...x.machines].sort(), downtimeMin: round1(x.downtimeMin), rejectionPct: pct(x.rejectQty, x.goodQty + x.rejectQty) }))
          .sort((a, b) => b.goodQty + b.rejectQty - (a.goodQty + a.rejectQty)),
        production: productionOut,
        downtime: downtimeOut,
      })
    } catch (err) { next(err) }
  },
}
