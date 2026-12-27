// The form number printed on every tag (ISO document control: form number, revision, issue date). It is the
// company's own text — changed here when the form is revised, never in the code.
import { eq } from 'drizzle-orm'
import { db } from '@/config/database'
import { systemConfigs } from '@/db/schema'
import { writeAudit } from '@/services/auditLog'
import { qualityLetterhead } from '@/modules/quality/letterhead'

const KEY = 'TAG_FORM_NO'
export const DEFAULT_FORM_NO = 'F QA 05 (00/10.03.2025)'

export const getFormNo = async () => {
  const [row] = await db.select({ v: systemConfigs.configValue }).from(systemConfigs).where(eq(systemConfigs.configKey, KEY)).limit(1)
  return row?.v?.trim() || DEFAULT_FORM_NO
}

export const saveFormNo = async (formNo: string, actor: { userId: string; ip: string | null }) => {
  const before = await getFormNo()
  await db.transaction(async (tx) => {
    await tx.insert(systemConfigs).values({ configKey: KEY, configValue: formNo, category: 'tags', updatedBy: actor.userId })
      .onConflictDoUpdate({ target: systemConfigs.configKey, set: { configValue: formNo, updatedBy: actor.userId, updatedAt: new Date() } })
    await writeAudit(tx, {
      userId: actor.userId, action: 'TAG_FORM_NO_CHANGED', entityType: 'tags', entityId: null, ipAddress: actor.ip,
      oldValues: { formNo: before }, newValues: { formNo },
    })
  })
  return formNo
}

/** Company name, logo and the form number: the head of every tag */
export const tagLetterhead = async () => ({ ...(await qualityLetterhead()), formNo: await getFormNo() })
