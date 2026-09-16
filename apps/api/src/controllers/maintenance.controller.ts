import { Request, Response, NextFunction } from 'express'
import { maintenanceService } from '../services/maintenance.service'
import { success, paginated } from '../utils/response'

export const maintenanceController = {
  async listTickets(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await maintenanceService.listTickets({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 20,
        status: req.query.status as string,
        machineId: req.query.machineId as string,
        search: req.query.search as string,
      })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getTicket(req: Request, res: Response, next: NextFunction) {
    try {
      const ticket = await maintenanceService.getTicket(req.params.id)
      success(res, ticket)
    } catch (err) { next(err) }
  },

  async createTicket(req: Request, res: Response, next: NextFunction) {
    try {
      const ticket = await maintenanceService.createTicket({ ...req.body, reportedBy: req.body.reportedBy ?? req.user?.userId })
      success(res, ticket, 'Maintenance ticket created', 201)
    } catch (err) { next(err) }
  },

  async updateTicket(req: Request, res: Response, next: NextFunction) {
    try {
      const ticket = await maintenanceService.updateTicket(req.params.id, req.body)
      success(res, ticket, 'Ticket updated')
    } catch (err) { next(err) }
  },

  async addWorkLog(req: Request, res: Response, next: NextFunction) {
    try {
      const log = await maintenanceService.addWorkLog(req.params.id, req.body)
      success(res, log, 'Work log added', 201)
    } catch (err) { next(err) }
  },

  async startTicket(req: Request, res: Response, next: NextFunction) {
    try {
      const ticket = await maintenanceService.startTicket(req.params.id)
      success(res, ticket, 'Ticket started')
    } catch (err) { next(err) }
  },

  async resolveTicket(req: Request, res: Response, next: NextFunction) {
    try {
      const ticket = await maintenanceService.resolveTicket(req.params.id, req.body.resolution)
      success(res, ticket, 'Ticket resolved')
    } catch (err) { next(err) }
  },

  async closeTicket(req: Request, res: Response, next: NextFunction) {
    try {
      const ticket = await maintenanceService.closeTicket(req.params.id)
      success(res, ticket, 'Ticket closed')
    } catch (err) { next(err) }
  },

  async listPmSchedules(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await maintenanceService.listPmSchedules({
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 50,
        machineId: req.query.machineId as string,
      })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async getOverduePmSchedules(req: Request, res: Response, next: NextFunction) {
    try {
      const schedules = await maintenanceService.getOverduePmSchedules()
      success(res, schedules)
    } catch (err) { next(err) }
  },

  async createPmSchedule(req: Request, res: Response, next: NextFunction) {
    try {
      const schedule = await maintenanceService.createPmSchedule(req.body)
      success(res, schedule, 'PM schedule created', 201)
    } catch (err) { next(err) }
  },

  async getPmSchedule(req: Request, res: Response, next: NextFunction) {
    try {
      const schedule = await maintenanceService.getPmSchedule(req.params.id)
      success(res, schedule)
    } catch (err) { next(err) }
  },

  async updatePmSchedule(req: Request, res: Response, next: NextFunction) {
    try {
      const schedule = await maintenanceService.updatePmSchedule(req.params.id, req.body)
      success(res, schedule, 'PM schedule updated')
    } catch (err) { next(err) }
  },

  async deletePmSchedule(req: Request, res: Response, next: NextFunction) {
    try {
      await maintenanceService.deletePmSchedule(req.params.id)
      success(res, null, 'PM schedule deleted')
    } catch (err) { next(err) }
  },

  async completePm(req: Request, res: Response, next: NextFunction) {
    try {
      const schedule = await maintenanceService.completePm(req.params.id)
      success(res, schedule, 'PM completed, next due date updated')
    } catch (err) { next(err) }
  },

  async listSpareParts(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await maintenanceService.listSpareParts({ page: Number(req.query.page) || 1, pageSize: Number(req.query.pageSize) || 20 })
      paginated(res, result.items, result.total, result.page, result.pageSize)
    } catch (err) { next(err) }
  },

  async createSparePart(req: Request, res: Response, next: NextFunction) {
    try {
      const part = await maintenanceService.createSparePart(req.body)
      success(res, part, 'Spare part created', 201)
    } catch (err) { next(err) }
  },

  async getSparePart(req: Request, res: Response, next: NextFunction) {
    try {
      const part = await maintenanceService.getSparePart(req.params.id)
      success(res, part)
    } catch (err) { next(err) }
  },

  async updateSparePart(req: Request, res: Response, next: NextFunction) {
    try {
      const part = await maintenanceService.updateSparePart(req.params.id, req.body)
      success(res, part, 'Spare part updated')
    } catch (err) { next(err) }
  },

  async deleteSparePart(req: Request, res: Response, next: NextFunction) {
    try {
      await maintenanceService.deleteSparePart(req.params.id)
      success(res, null, 'Spare part deleted')
    } catch (err) { next(err) }
  },

  async adjustSparePartQty(req: Request, res: Response, next: NextFunction) {
    try {
      const { quantity, type, reason } = req.body
      const part = await maintenanceService.adjustSparePartQty(req.params.id, quantity, type, reason, req.user!.userId)
      success(res, part, 'Stock adjusted')
    } catch (err) { next(err) }
  },

  async issueSparePart(req: Request, res: Response, next: NextFunction) {
    try {
      const { ticketId, qty } = req.body
      const txn = await maintenanceService.issueSparePart(req.params.id, ticketId, qty, req.user!.userId)
      success(res, txn, 'Spare part issued')
    } catch (err) { next(err) }
  },

  async getLowStockSpareParts(req: Request, res: Response, next: NextFunction) {
    try {
      const parts = await maintenanceService.getLowStockSpareParts()
      success(res, parts)
    } catch (err) { next(err) }
  },

  async getMachineHistory(req: Request, res: Response, next: NextFunction) {
    try {
      const history = await maintenanceService.getMachineMaintenanceHistory(req.params.id)
      success(res, history)
    } catch (err) { next(err) }
  },
}
