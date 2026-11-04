// Quoting rate per machine type (see machineRates.ts). Cost data: costing.view only (route-level).
import { Request, Response, NextFunction } from 'express'
import { success } from '@/utils/response'
import { getMachineTypeRates, setMachineTypeRate, type MachineType } from '../machineRates'

export const machineTypeRateController = {
  list: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const rates = await getMachineTypeRates()
      success(res, rates)
    } catch (err) { next(err) }
  },

  /** Body { hourlyRate, setupHourlyRate }: null run rate = the average of the type's machines; null setup rate = the run rate. */
  set: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rate = await setMachineTypeRate(req.params.machineType as MachineType, req.body.hourlyRate ?? null, req.body.setupHourlyRate ?? null)
      success(res, rate, 'Machine rate saved')
    } catch (err) { next(err) }
  },
}
