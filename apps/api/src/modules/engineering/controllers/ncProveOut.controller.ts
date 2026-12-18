// Prove-out record, program compare and proof state endpoints of NC program versions.
import { Request, Response, NextFunction } from 'express'
import { success } from '@/utils/response'
import { addProveOut, compareWithVersion, getProveOut, proofByRevision } from '../ncProveOut.service'

const run = (fn: (req: Request) => Promise<unknown>, message?: string) =>
  async (req: Request, res: Response, next: NextFunction) => { try { success(res, await fn(req), message) } catch (e) { next(e) } }

export const ncProveOutController = {
  get: run(req => getProveOut(req.params.id, req.params.vId)),
  add: run(req => addProveOut(req.params.id, req.params.vId, req.body, req.user!.userId), 'Prove-out step recorded'),
  compare: run(req => compareWithVersion(req.params.id, req.params.vId, req.body.theirs)),
  byRevision: run(req => proofByRevision(req.params.revId)),
}
