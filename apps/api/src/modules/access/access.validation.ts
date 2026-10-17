import { z } from 'zod'

const roleCode = z.string().trim().min(2).max(30)
  .regex(/^[A-Za-z][A-Za-z0-9_]*$/, 'Letters, digits and _ only, starting with a letter')
export const codeParams = z.object({ code: roleCode })
export const emptyQuery = z.object({})

export const createRoleSchema = z.object({
  code: roleCode,
  name: z.string().trim().min(2, 'Name is required').max(60),
  idPrefix: z.string().trim().regex(/^[A-Za-z]{3}$/, 'Exactly 3 letters, e.g. PLI'),
  description: z.string().trim().max(500).nullish(),
  /** Start with the permissions of this role */
  copyFrom: z.string().trim().max(30).nullish(),
})
export const updateRoleSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  description: z.string().trim().max(500).nullish(),
})
export const permissionsSchema = z.object({ permissions: z.array(z.string().max(60)).max(500) })
