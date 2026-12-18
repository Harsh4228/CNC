import { Request, Response, NextFunction } from 'express'
import { success } from '@/utils/response'
import { modelDfm } from './dfm.service'

export const dfmController = {
  get: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, await modelDfm(req.params.revId)) } catch (err) { next(err) }
  },
}
