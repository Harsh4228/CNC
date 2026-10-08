import multer from 'multer'
import path from 'path'
import { env } from '../config/env'
import { v4 as uuidv4 } from 'uuid'

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, env.UPLOAD_DIR)
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname)
    cb(null, `${uuidv4()}${ext}`)
  },
})

/** NC program files from CAM software (Fanuc / Siemens / Heidenhain / generic G-code). */
export const NC_EXTENSIONS = ['.nc', '.mpf', '.spf', '.h', '.tap', '.ngc', '.cnc', '.eia', '.iso', '.min', '.ptp', '.txt']

const fileFilter = (_req: Express.Request, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  const allowed = [
    'image/jpeg', 'image/png', 'image/gif', 'image/webp',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'text/plain',
    'text/csv',
    'application/octet-stream',
  ]
  // CAM output (G-code) has no registered type: browsers send it empty or as octet-stream → allow by extension
  const ncFile = NC_EXTENSIONS.includes(path.extname(file.originalname).toLowerCase())
  if (allowed.includes(file.mimetype) || (ncFile && (!file.mimetype || file.mimetype.startsWith('text/')))) {
    cb(null, true)
  } else {
    cb(new Error(`File type ${file.mimetype} not allowed`))
  }
}

export const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
})
