import { Request, Response, NextFunction } from 'express'
import { ZodSchema, ZodError } from 'zod'
import { error } from '../utils/response'

type Part = 'body' | 'query' | 'params'
type Schemas = Partial<Record<Part, ZodSchema>>

const MESSAGES: Record<Part, string> = {
  body: 'Validation failed',
  query: 'Invalid query parameters',
  params: 'Invalid path parameters',
}

const toErrors = (err: ZodError) =>
  err.errors.map(e => ({ field: e.path.join('.'), message: e.message }))

const isZodSchema = (v: unknown): v is ZodSchema =>
  typeof v === 'object' && v !== null && 'safeParse' in v

/**
 * validate(bodySchema)                              — body only (legacy form)
 * validate({ params: idParams, body: updateX })     — any combination of body / query / params
 * Parsed output replaces the request part, so unknown keys are stripped and values are coerced.
 */
export const validate = (schemas: ZodSchema | Schemas) => {
  const parts: Schemas = isZodSchema(schemas) ? { body: schemas } : schemas
  return (req: Request, res: Response, next: NextFunction): void => {
    for (const part of ['params', 'query', 'body'] as const) {
      const schema = parts[part]
      if (!schema) continue
      const result = schema.safeParse(req[part] ?? {})
      if (!result.success) {
        error(res, MESSAGES[part], 422, toErrors(result.error))
        return
      }
      if (part === 'query' && req.query.tableQuery !== undefined && result.data.tableQuery === undefined) {
        error(res, 'tableQuery is not supported by this endpoint', 422)
        return
      }
      req[part] = result.data
    }
    next()
  }
}

export const validateQuery = (schema: ZodSchema) => validate({ query: schema })
export const validateParams = (schema: ZodSchema) => validate({ params: schema })
