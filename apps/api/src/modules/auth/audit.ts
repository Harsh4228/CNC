// Audit rows for sign-ins and account / login changes (Admin → Audit Logs). Writing the trail must never
// break the action itself: a failed audit insert is logged and swallowed. Never pass passwords or tokens.
import { db } from '@/config/database'
import { writeAudit, type AuditEntry } from '@/services/auditLog'
import type { Db } from '@/modules/engineering/drawingLinks'

/** Outside a transaction. */
export const auditSafely = async (e: AuditEntry) => {
  try {
    await writeAudit(db, e)
  } catch (err) {
    console.error(`[audit] could not record ${e.action}:`, err)
  }
}

/**
 * Inside a transaction: in a savepoint, so a failed audit insert does not abort the surrounding transaction
 * (Postgres refuses every further statement of a transaction after an error).
 */
export const auditInTx = async (tx: Db, e: AuditEntry) => {
  try {
    await tx.transaction(async (sp) => { await writeAudit(sp, e) })
  } catch (err) {
    console.error(`[audit] could not record ${e.action}:`, err)
  }
}
