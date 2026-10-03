import { Request, Response, NextFunction } from 'express'
import { maintenanceService } from './maintenance.service'
import { success } from '@/utils/response'
import { redact, RedactRules } from '@/utils/visibility'
import type { ListTicketsQuery, ListPmQuery, ListSparePartsQuery } from './maintenance.validators'

// ── Visibility rules (cost fields → costing.view only) ─────────────────────────
const SPARE_PART_RULES: RedactRules = { cost: ['unitCost', 'stockValue'] }
const SPARE_SUMMARY_RULES: RedactRules = { cost: ['totalValue'] }
const TICKET_RULES: RedactRules = { cost: ['sparePartsCost'] }
const TXN_RULES: RedactRules = { cost: ['unitCost'] }

/** paginated() shape plus a `summary` block. */
const sendPage = <T extends { items: unknown[]; total: number; page: number; pageSize: number }>(res: Response, r: T) =>
  success(res, { ...r, limit: r.pageSize, totalPages: Math.ceil(r.total / r.pageSize) })

const ownEmployeeId = async (req: Request) =>
  req.user?.userId ? maintenanceService.resolveEmployeeId(req.user.userId) : null

export const maintenanceController = {
  // ── Tickets ─────────────────────────────────────────────────────────────────

  listTickets: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { mine, reportedBy, ...query } = req.query as unknown as ListTicketsQuery
      // Operators only ever see the tickets they reported
      const onlyMine = mine || req.user?.role === 'OPERATOR'
      const reporter = onlyMine ? await ownEmployeeId(req) : reportedBy
      if (onlyMine && !reporter) {
        const pageSize = query.pageSize ?? 20
        return sendPage(res, { items: [], total: 0, page: 1, pageSize, summary: { open: 0, inProgress: 0, resolved: 0, critical: 0 } })
      }
      sendPage(res, await maintenanceService.listTickets({ ...query, reportedBy: reporter ?? undefined }))
    } catch (err) { next(err) }
  },

  getTicket: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ticket = await maintenanceService.getTicket(req.params.id)
      success(res, redact(req.user?.role, ticket, TICKET_RULES))
    } catch (err) { next(err) }
  },

  createTicket: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ticket = await maintenanceService.createTicket(req.body, await ownEmployeeId(req))
      success(res, ticket, 'Maintenance ticket created', 201)
    } catch (err) { next(err) }
  },

  updateTicket: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await maintenanceService.updateTicket(req.params.id, req.body), 'Ticket updated')
    } catch (err) { next(err) }
  },

  addWorkLog: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await maintenanceService.addWorkLog(req.params.id, req.body), 'Work log added', 201)
    } catch (err) { next(err) }
  },

  startTicket: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await maintenanceService.startTicket(req.params.id), 'Ticket started')
    } catch (err) { next(err) }
  },

  resolveTicket: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await maintenanceService.resolveTicket(req.params.id, req.body.resolution), 'Ticket resolved')
    } catch (err) { next(err) }
  },

  closeTicket: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await maintenanceService.closeTicket(req.params.id), 'Ticket closed')
    } catch (err) { next(err) }
  },

  // ── PM schedules ────────────────────────────────────────────────────────────

  listPmSchedules: async (req: Request, res: Response, next: NextFunction) => {
    try {
      sendPage(res, await maintenanceService.listPmSchedules(req.query as unknown as ListPmQuery))
    } catch (err) { next(err) }
  },

  getOverduePmSchedules: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await maintenanceService.getOverduePmSchedules())
    } catch (err) { next(err) }
  },

  createPmSchedule: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await maintenanceService.createPmSchedule(req.body), 'PM schedule created', 201)
    } catch (err) { next(err) }
  },

  getPmSchedule: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await maintenanceService.getPmSchedule(req.params.id))
    } catch (err) { next(err) }
  },

  updatePmSchedule: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await maintenanceService.updatePmSchedule(req.params.id, req.body), 'PM schedule updated')
    } catch (err) { next(err) }
  },

  deletePmSchedule: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await maintenanceService.deletePmSchedule(req.params.id)
      success(res, null, 'PM schedule deleted')
    } catch (err) { next(err) }
  },

  completePm: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await maintenanceService.completePm(req.params.id), 'PM completed, next due date updated')
    } catch (err) { next(err) }
  },

  // ── Spare parts ─────────────────────────────────────────────────────────────

  listSpareParts: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const role = req.user?.role
      const r = await maintenanceService.listSpareParts(req.query as unknown as ListSparePartsQuery)
      sendPage(res, {
        ...redact(role, r, SPARE_PART_RULES),
        summary: redact(role, r.summary, SPARE_SUMMARY_RULES),
      })
    } catch (err) { next(err) }
  },

  getSparePart: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, redact(req.user?.role, await maintenanceService.getSparePart(req.params.id), SPARE_PART_RULES))
    } catch (err) { next(err) }
  },

  createSparePart: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const part = await maintenanceService.createSparePart(req.body)
      success(res, redact(req.user?.role, part, SPARE_PART_RULES), 'Spare part created', 201)
    } catch (err) { next(err) }
  },

  updateSparePart: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const part = await maintenanceService.updateSparePart(req.params.id, req.body)
      success(res, redact(req.user?.role, part, SPARE_PART_RULES), 'Spare part updated')
    } catch (err) { next(err) }
  },

  deleteSparePart: async (req: Request, res: Response, next: NextFunction) => {
    try {
      await maintenanceService.deleteSparePart(req.params.id)
      success(res, null, 'Spare part deleted')
    } catch (err) { next(err) }
  },

  adjustSparePartQty: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { quantity, type, reason } = req.body
      const part = await maintenanceService.adjustSparePartQty(req.params.id, quantity, type, reason, req.user!.userId)
      success(res, redact(req.user?.role, part, SPARE_PART_RULES), 'Stock adjusted')
    } catch (err) { next(err) }
  },

  issueSparePart: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { ticketId, qty } = req.body
      const txn = await maintenanceService.issueSparePart(req.params.id, ticketId, qty, req.user!.userId)
      success(res, redact(req.user?.role, txn, TXN_RULES), 'Spare part issued')
    } catch (err) { next(err) }
  },

  getLowStockSpareParts: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, redact(req.user?.role, await maintenanceService.getLowStockSpareParts(), SPARE_PART_RULES))
    } catch (err) { next(err) }
  },

  // ── History ─────────────────────────────────────────────────────────────────

  getMachineHistory: async (req: Request, res: Response, next: NextFunction) => {
    try {
      success(res, await maintenanceService.getMachineMaintenanceHistory(req.params.id))
    } catch (err) { next(err) }
  },
}
