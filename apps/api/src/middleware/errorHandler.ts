import { Request, Response, NextFunction } from 'express'
import { ZodError } from 'zod'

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
  console.error(`[ERROR] ${req.method} ${req.path}:`, err)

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
    res.status(409).json({ success: false, message: 'Record already exists (duplicate key)' })
    return
  }

  // Postgres foreign key violation
  if ((err as { code?: string }).code === '23503') {
    res.status(400).json({ success: false, message: 'Referenced record does not exist' })
    return
  }

  // Default internal error
  const statusCode = (err as AppError).statusCode ?? 500
  const message =
    process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message

  res.status(statusCode).json({
    success: false,
    message,
    ...(process.env.NODE_ENV !== 'production' && { stack: err.stack }),
  })
}
