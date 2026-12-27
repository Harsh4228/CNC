import { z } from 'zod'
import { idParams } from '@/utils/validation'

export { idParams }
export const emptyQuery = z.object({})
/** Search box of the item and batch lists */
export const searchQuery = z.object({ search: z.string().trim().max(100).optional() })
