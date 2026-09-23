import { eq, and, count, desc, SQL } from 'drizzle-orm'
import { db } from '@/config/database'
import { notifications, users, type Role } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { emitToUser, emitToRole } from '@/sockets'

export interface ListNotificationsParams {
  page?: number
  pageSize?: number
  unreadOnly?: boolean
}

/** Columns the notification bell/list needs. */
const notificationColumns = {
  id: notifications.id,
  notificationType: notifications.notificationType,
  title: notifications.title,
  message: notifications.message,
  dataJson: notifications.dataJson,
  isRead: notifications.isRead,
  createdAt: notifications.createdAt,
}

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

// Every query below is scoped to the caller's userId — never to an id supplied by the client alone.
const ownedBy = (userId: string, ...extra: SQL[]) => and(eq(notifications.userId, userId), ...extra)

const countUnread = async (userId: string) => {
  const [{ total }] = await db
    .select({ total: count() })
    .from(notifications)
    .where(ownedBy(userId, eq(notifications.isRead, false)))
  return Number(total)
}

export const notificationsService = {
  listNotifications: async (userId: string, params: ListNotificationsParams) => {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const where = params.unreadOnly ? ownedBy(userId, eq(notifications.isRead, false)) : ownedBy(userId)

    const [items, [{ total }], unreadCount] = await Promise.all([
      db
        .select(notificationColumns)
        .from(notifications)
        .where(where)
        .orderBy(desc(notifications.createdAt))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      db.select({ total: count() }).from(notifications).where(where),
      countUnread(userId),
    ])

    return { items, total: Number(total), page, pageSize, unreadCount }
  },

  markRead: async (id: string, userId: string) => {
    const [notif] = await db
      .update(notifications)
      .set({ isRead: true })
      .where(ownedBy(userId, eq(notifications.id, id)))
      .returning({ id: notifications.id, isRead: notifications.isRead })
    if (!notif) throw new AppError('Notification not found', 404)
    return notif
  },

  markAllRead: async (userId: string) => {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(ownedBy(userId, eq(notifications.isRead, false)))
  },

  getUnreadCount: countUnread,

  deleteNotification: async (id: string, userId: string) => {
    const [notif] = await db
      .delete(notifications)
      .where(ownedBy(userId, eq(notifications.id, id)))
      .returning({ id: notifications.id })
    if (!notif) throw new AppError('Notification not found', 404)
  },
}
