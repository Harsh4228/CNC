import multer from 'multer'
import path from 'path'
import fs from 'fs'
import type { Request } from 'express'
import { env } from '../config/env'
import { v4 as uuidv4 } from 'uuid'
import { AppError } from './errorHandler'
import { tenantUploadDir } from '@/platform/uploads'

/** NC program files from CAM software (Fanuc / Siemens / Heidenhain / generic G-code). */
export const NC_EXTENSIONS = ['.nc', '.mpf', '.spf', '.h', '.tap', '.ngc', '.cnc', '.eia', '.iso', '.min', '.ptp', '.txt']

// Browsers send an empty type or octet-stream for files the PC has no program registered for
const GENERIC = ['', 'application/octet-stream']
const TEXT = ['text/plain', ...GENERIC]
const CAD = ['application/acad', 'application/x-acad', 'application/autocad_dwg', 'application/dwg', 'application/x-dwg',
  'image/vnd.dwg', 'image/x-dwg', 'application/dxf', 'application/x-dxf', 'image/vnd.dxf', 'image/x-dxf',
  'application/step', 'application/x-step', 'model/step', 'application/iges', 'model/iges', 'text/plain', ...GENERIC]
const EXCEL = ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel', 'application/zip', ...GENERIC]
const WORD = ['application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/zip', ...GENERIC]

/**
 * Only these extensions are stored, each with the types a browser may declare for it. /uploads is served from the
 * API origin by extension, so anything a browser would run (html / svg / js / xml…) or an unknown extension is
 * refused — whatever type the browser claims.
 */
const ALLOWED: Record<string, string[]> = {
  '.jpg': ['image/jpeg', 'image/pjpeg', ...GENERIC],
  '.jpeg': ['image/jpeg', 'image/pjpeg', ...GENERIC],
  '.png': ['image/png', ...GENERIC],
  '.gif': ['image/gif', ...GENERIC],
  '.webp': ['image/webp', ...GENERIC],
  '.pdf': ['application/pdf', 'application/x-pdf', ...GENERIC],
  '.xlsx': EXCEL,
  '.xls': EXCEL,
  '.csv': ['text/csv', 'application/csv', 'text/x-csv', 'application/vnd.ms-excel', 'text/comma-separated-values', ...TEXT],
  '.doc': WORD,
  '.docx': WORD,
  '.dxf': CAD,
  '.dwg': CAD,
  '.step': CAD,
  '.stp': CAD,
  '.igs': CAD,
  '.iges': CAD,
  // Native CAD / mesh / scans / archives: no reliable browser type; always sent back as a download
  ...Object.fromEntries(['.stl', '.x_t', '.x_b', '.sldprt', '.sldasm', '.slddrw', '.ipt', '.iam', '.idw', '.catpart',
    '.catproduct', '.prt', '.zip', '.xlsm'].map(ext => [ext, ['application/zip', 'application/x-zip-compressed', 'model/stl',
    'application/sla', 'application/vnd.ms-pki.stl', 'application/vnd.ms-excel.sheet.macroenabled.12', ...GENERIC]])),
  '.tif': ['image/tiff', ...GENERIC],
  '.tiff': ['image/tiff', ...GENERIC],
  '.bmp': ['image/bmp', 'image/x-ms-bmp', ...GENERIC],
  // CAM output (G-code) has no registered type: browsers send it empty, as octet-stream or as some text/* type
  ...Object.fromEntries(NC_EXTENSIONS.map(ext => [ext, TEXT])),
}

/** Served inline from /uploads (everything else is sent as a download) — see app.ts */
export const INLINE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.pdf']

const extOf = (name: string) => path.extname(name).toLowerCase()

/** Files saved for this request: removed again when the request ends in an error (e.g. validate() after multer). */
const removeOnError = (req: Request, filePath: string) => {
  const r = req as Request & { uploadedPaths?: string[] }
  if (!r.uploadedPaths) {
    r.uploadedPaths = []
    req.res?.once('finish', () => {
      if ((req.res?.statusCode ?? 0) < 400) return
      for (const p of r.uploadedPaths ?? []) fs.promises.unlink(p).catch(() => { /* already gone */ })
    })
  }
  r.uploadedPaths.push(filePath)
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, tenantUploadDir())
  },
  filename: (req, file, cb) => {
    // The extension passed the filter below, so the stored name can only end in an allowed one
    const name = `${uuidv4()}${extOf(file.originalname)}`
    removeOnError(req as Request, path.join(tenantUploadDir(), name))
    cb(null, name)
  },
})

const fileFilter = (_req: Express.Request, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  const ext = extOf(file.originalname ?? '')
  const mimetype = (file.mimetype ?? '').toLowerCase()
  const types = ALLOWED[ext]
  const ok = !!types && (types.includes(mimetype) || (NC_EXTENSIONS.includes(ext) && mimetype.startsWith('text/')))
  if (ok) {
    cb(null, true)
  } else {
    const what = ext ? `${ext} files` : 'Files without an extension'
    cb(new AppError(`${what} cannot be uploaded (file type ${file.mimetype || 'unknown'} not allowed)`, 415))
  }
}

export const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
})
