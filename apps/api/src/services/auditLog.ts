// Writes one audit_logs row (Admin → Audit Logs shows them). Used for actions that must be traceable,
// e.g. an Admin reverting an approval (with the reason).
import { auditLogs } from '@/db/schema'
import type { Db } from '@/modules/engineering/drawingLinks'

export interface AuditEntry {
  userId: string | null | undefined
  action: string
  entityType: string
  /** null when the entity has no UUID (e.g. a role, identified by its code in the values) */
  entityId: string | null
  oldValues?: Record<string, unknown> | null
  newValues?: Record<string, unknown> | null
  ipAddress?: string | null
}

export const writeAudit = async (tx: Db, e: AuditEntry) => {
  await tx.insert(auditLogs).values({
    userId: e.userId ?? null,
    action: e.action,
    entityType: e.entityType,
    entityId: e.entityId,
    oldValuesJson: e.oldValues ?? null,
    newValuesJson: e.newValues ?? null,
    ipAddress: e.ipAddress?.slice(0, 50) ?? null,
  })
}
