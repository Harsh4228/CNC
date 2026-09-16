import { eq, and, count, desc } from 'drizzle-orm'
import { db } from '../config/database'
import { notifications, users } from '../db/schema'
import { emitToUser, emitToRole } from '../sockets'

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
    .returning()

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
  // Get all users with this role
  const roleUsers = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, role as typeof users.$inferSelect['role']), eq(users.isActive, true)))

  for (const user of roleUsers) {
    await db.insert(notifications).values({
      userId: user.id,
      notificationType,
      title,
      message,
      dataJson: data ?? null,
    })
  }

  emitToRole(role, 'notification', { type: notificationType, title, message })
}

export const notificationsService = {
  async listNotifications(userId: string, params: { page?: number; pageSize?: number }) {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const offset = (page - 1) * pageSize

    const notifList = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, userId))
      .limit(pageSize)
      .offset(offset)
      .orderBy(desc(notifications.createdAt))

    const [{ total }] = await db
      .select({ total: count() })
      .from(notifications)
      .where(eq(notifications.userId, userId))

    return { items: notifList, total: Number(total), page, pageSize }
  },

  async markRead(id: string, userId: string) {
    const [notif] = await db
      .update(notifications)
      .set({ isRead: true })
      .where(and(eq(notifications.id, id), eq(notifications.userId, userId)))
      .returning()
    return notif
  },

  async markAllRead(userId: string) {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(and(eq(notifications.userId, userId), eq(notifications.isRead, false)))
  },

  async getUnreadCount(userId: string) {
    const [{ total }] = await db
      .select({ total: count() })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), eq(notifications.isRead, false)))
    return Number(total)
  },
}
