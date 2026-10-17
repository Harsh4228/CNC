import { eq, and, count, SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import { notifications } from '@/db/schema'

/** Columns the notification bell/list needs. */
export const notificationColumns = {
  id: notifications.id,
  notificationType: notifications.notificationType,
  title: notifications.title,
  message: notifications.message,
  dataJson: notifications.dataJson,
  isRead: notifications.isRead,
  createdAt: notifications.createdAt,
}

// Every query below is scoped to the caller's userId — never to an id supplied by the client alone.
export const ownedBy = (userId: string, ...extra: SQL[]) => and(eq(notifications.userId, userId), ...extra)

export const countUnread = async (userId: string) => {
  const [{ total }] = await db
    .select({ total: count() })
    .from(notifications)
    .where(ownedBy(userId, eq(notifications.isRead, false)))
  return Number(total)
}
