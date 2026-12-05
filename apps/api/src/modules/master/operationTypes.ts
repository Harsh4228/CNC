// Operation types: the six built-in kinds (they decide machine / by hand / outside work for the steps) and the types
// the company adds (Grinding, Welding, Heat treatment…), each working like one built-in kind. An operation keeps its
// built-in kind in operation_type (everything that decides keeps working) and the added type in type_code.
import { eq, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { operationTypes, operations, operationTypeEnum } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import type { Db } from '@/modules/engineering/drawingLinks'

export const BUILT_IN_NAMES: Record<string, string> = {
  MACHINING: 'Machining', INSPECTION: 'Inspection', QUALITY_CHECK: 'Quality check', EXTERNAL: 'Outside work', DEBURRING: 'Deburring', ASSEMBLY: 'Assembly',
}
type Kind = (typeof operationTypeEnum.enumValues)[number]
const isBuiltIn = (v: string): v is Kind => (operationTypeEnum.enumValues as readonly string[]).includes(v)

/** Every type to pick from: built-in first, then the added ones (with how many operations use them) */
export const listOperationTypes = async () => {
  const added = await db.select({
    code: operationTypes.code, name: operationTypes.name, baseType: operationTypes.baseType,
    used: sql<number>`(select count(*)::int from operations o where o.type_code = ${operationTypes.code})`,
  }).from(operationTypes).orderBy(operationTypes.name)
  const usedBuiltIn = await db.select({ t: operations.operationType, n: sql<number>`count(*)::int` }).from(operations).groupBy(operations.operationType)
  return [
    ...operationTypeEnum.enumValues.map(code => ({ code, name: BUILT_IN_NAMES[code], baseType: code, builtIn: true, used: usedBuiltIn.find(u => u.t === code)?.n ?? 0 })),
    ...added.map(a => ({ ...a, builtIn: false })),
  ]
}

export const addOperationType = async (name: string, baseType: Kind) => {
  const code = name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 36) || 'TYPE'
  if (isBuiltIn(code) || Object.values(BUILT_IN_NAMES).some(n => n.toLowerCase() === name.trim().toLowerCase())) throw new AppError(`${name} is already a built-in type`, 409)
  const [dup] = await db.select({ code: operationTypes.code }).from(operationTypes).where(sql`lower(${operationTypes.name}) = lower(${name.trim()}) or ${operationTypes.code} = ${code}`).limit(1)
  if (dup) throw new AppError(`${name} is already in the list`, 409)
  const [row] = await db.insert(operationTypes).values({ code, name: name.trim(), baseType }).returning()
  return row
}

/** Only an added type nobody uses; built-in ones stay */
export const removeOperationType = async (code: string) => {
  if (isBuiltIn(code)) throw new AppError('Built-in types cannot be removed', 409)
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(operations).where(eq(operations.typeCode, code))
  if (n > 0) throw new AppError(`${n} operation${n === 1 ? ' uses' : 's use'} this type — change ${n === 1 ? 'it' : 'them'} to another type first`, 409)
  const del = await db.delete(operationTypes).where(eq(operationTypes.code, code)).returning({ code: operationTypes.code })
  if (!del.length) throw new AppError('Type not found', 404)
}

/** What an operation stores for the type picked: a built-in kind, or an added type (its kind + its code) */
export const resolveOperationType = async (tx: Db, picked: string): Promise<{ operationType: Kind; typeCode: string | null }> => {
  if (isBuiltIn(picked)) return { operationType: picked, typeCode: null }
  const [t] = await tx.select({ baseType: operationTypes.baseType }).from(operationTypes).where(eq(operationTypes.code, picked)).limit(1)
  if (!t) throw new AppError('Pick a type from the list', 422)
  return { operationType: t.baseType, typeCode: picked }
}
