import { Request, Response, NextFunction } from 'express'
import { ZodError } from 'zod'
import multer from 'multer'

export class AppError extends Error {
  statusCode: number
  isOperational: boolean
  /** Machine-readable reason the web client acts on (e.g. SESSION_EXPIRED) */
  code?: string

  constructor(message: string, statusCode = 500, code?: string) {
    super(message)
    this.statusCode = statusCode
    this.code = code
    this.isOperational = true
    Error.captureStackTrace(this, this.constructor)
  }
}

export const errorHandler = (
  err: Error,
  req: Request,
  res: Response,
  _next: NextFunction
): void => {
  if (err instanceof AppError && err.statusCode >= 400 && err.statusCode < 500) {
    console.warn(`[WARN] ${req.method} ${req.path}: ${err.statusCode}${err.code ? ` ${err.code}` : ''}`)
  } else {
    console.error(`[ERROR] ${req.method} ${req.path}:`, err)
  }

  // Zod validation errors
  if (err instanceof ZodError) {
    res.status(422).json({
      success: false,
      message: 'Validation failed',
      errors: err.errors.map(e => ({ field: e.path.join('.'), message: e.message })),
    })
    return
  }

  // Application errors
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      message: err.message,
      ...(err.code && { code: err.code }),
    })
    return
  }

  // Upload refused by multer itself (too big, too many files, unexpected field) — it sets no status
  if (err instanceof multer.MulterError) {
    const tooBig = err.code === 'LIMIT_FILE_SIZE'
    res.status(tooBig ? 413 : 400).json({
      success: false,
      message: tooBig ? 'The file is too large (50 MB at most)' : 'This file could not be uploaded — add one file at a time and try again',
    })
    return
  }

  // JWT errors
  if (err.name === 'JsonWebTokenError') {
    res.status(401).json({ success: false, message: 'Invalid token', code: 'TOKEN_INVALID' })
    return
  }

  if (err.name === 'TokenExpiredError') {
    res.status(401).json({ success: false, message: 'Token expired', code: 'TOKEN_EXPIRED' })
    return
  }

  // Postgres unique constraint violation
  if ((err as { code?: string }).code === '23505') {
    res.status(409).json({ success: false, message: 'This already exists — use a different name or code' })
    return
  }

  // Postgres foreign key violation
  if ((err as { code?: string }).code === '23503') {
    res.status(400).json({ success: false, message: 'Something this points to no longer exists — refresh the page and pick it again' })
    return
  }

  // Default internal error. The stack is only logged (above), never sent; the raw message (it may name tables,
  // paths or SQL) only when the API runs explicitly as development
  const statusCode = (err as AppError).statusCode ?? 500
  const message =
    process.env.NODE_ENV === 'development' ? err.message : 'Something went wrong on our side — please try again. If it keeps happening, tell your admin.'

  res.status(statusCode).json({
    success: false,
    message,
  })
}
