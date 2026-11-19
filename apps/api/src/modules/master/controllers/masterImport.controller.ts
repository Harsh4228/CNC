import { Request, Response, NextFunction } from 'express'
import * as fs from 'fs'
import * as path from 'path'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { MASTER_SPECS, type MasterKey } from '../masterImportSpecs'
import { buildMasterTemplate } from '../masterImportExcel'
import { importMaster } from '../masterImport'
import type { ImportMode } from '../masterImportRows'

/** Excel import of a master: GET …/import-template.xlsx and POST …/import (see masterImport.ts) */
export const masterImportController = (master: MasterKey) => ({
  template: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const { buffer, fileName } = await buildMasterTemplate(MASTER_SPECS[master])
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`)
      res.send(buffer)
    } catch (err) { next(err) }
  },

  /** Multipart `file`; ?dryRun=true (default) only checks, false saves every row in one transaction */
  import: async (req: Request, res: Response, next: NextFunction) => {
    const filePath = req.file?.path
    try {
      if (!req.file || !filePath) throw new AppError('Choose the filled-in Excel template', 400)
      if (path.extname(req.file.originalname).toLowerCase() !== '.xlsx') throw new AppError('Upload the .xlsx template', 400)
      const q = req.query as unknown as { dryRun: boolean; mode: ImportMode; onlyValid: boolean }
      const file = await fs.promises.readFile(filePath)
      const result = await importMaster({
        master, file, fileName: req.file.originalname, dryRun: q.dryRun, mode: q.mode, onlyValid: q.onlyValid,
        userId: req.user!.userId, ip: req.ip ?? null,
      })
      const spec = MASTER_SPECS[master]
      success(res, result, result.applied
        ? `Imported: ${result.saved.created} ${spec.plural} added, ${result.saved.updated} updated`
        : 'File checked — nothing saved yet')
    } catch (err) { next(err) } finally {
      // A temporary file: never kept, so never counted in the company's storage (middleware/upload.ts)
      if (filePath) await fs.promises.unlink(filePath).catch(() => {})
    }
  },
})
