import { Request, Response, NextFunction } from 'express'
import { ZodSchema, ZodError } from 'zod'
import { error } from '../utils/response'

export const validate = (schema: ZodSchema) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body)
    if (!result.success) {
      const errors = result.error.errors.map(e => ({
        field: e.path.join('.'),
        message: e.message,
      }))
      error(res, 'Validation failed', 422, errors)
      return
    }
    req.body = result.data
    next()
  }
}

export const validateQuery = (schema: ZodSchema) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.query)
    if (!result.success) {
      const errors = result.error.errors.map(e => ({
        field: e.path.join('.'),
        message: e.message,
      }))
      error(res, 'Invalid query parameters', 422, errors)
      return
    }
    req.query = result.data as typeof req.query
    next()
  }
}

export const validateParams = (schema: ZodSchema) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.params)
    if (!result.success) {
      const errors = result.error.errors.map(e => ({
        field: e.path.join('.'),
        message: e.message,
      }))
      error(res, 'Invalid path parameters', 422, errors)
      return
    }
    req.params = result.data as typeof req.params
    next()
  }
}
