import { eq, and } from 'drizzle-orm'
import { db } from '@/config/database'
import { notifications, users, type Role } from '@/db/schema'
import { emitToUser, emitToRole } from '@/sockets'

// Non-HTTP notification creation, used by other modules (production tasks, shopfloor).

export const createNotification = async (
  userId: string | null,
  notificationType: string,
  title: string,
  message: string,
  data?: Record<string, unknown>
): Promise<void> => {
  const [notif] = await db
    .insert(notifications)
    .values({
      userId,
      notificationType,
      title,
      message,
      dataJson: data ?? null,
    })
    .returning({ id: notifications.id })

  if (userId) {
    emitToUser(userId, 'notification', { id: notif.id, type: notificationType, title, message })
  }
}

export const broadcastNotification = async (
  role: string,
  notificationType: string,
  title: string,
  message: string,
  data?: Record<string, unknown>
): Promise<void> => {
  // Get all active users with this role
  const roleUsers = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, role as Role), eq(users.isActive, true)))

  if (roleUsers.length > 0) {
    await db.insert(notifications).values(roleUsers.map(u => ({
      userId: u.id,
      notificationType,
      title,
      message,
      dataJson: data ?? null,
    })))
  }

  emitToRole(role, 'notification', { type: notificationType, title, message })
}
