// notifications request validation schemas.
// Wire with validate() / validateQuery() / validateParams() from @/middleware/validate
import { listQueryWith, idParams, emptyObject, bool } from '@/utils/validation'

export const listNotificationsQuery = listQueryWith({
  unreadOnly: bool.optional(),
})

export const notificationIdParams = idParams
export const emptyQuery = emptyObject
export const emptyBody = emptyObject
