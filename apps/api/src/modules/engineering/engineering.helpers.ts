// Shared helpers for the engineering controllers.
import { Request } from 'express'

// req.query / req.body / req.params are already parsed and typed by validate() — see engineering.validation.ts
export const q = <T>(req: Request) => req.query as unknown as T
