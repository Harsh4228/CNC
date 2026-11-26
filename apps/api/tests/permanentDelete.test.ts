// Permanent delete: which lists it covers and what it accepts (the delete itself is checked end to end on a test DB)
import { describe, expect, it } from 'bun:test'
import { permanentDeleteSchema, ENTITY_KEYS } from '@/modules/admin/permanentDelete'
import { DOCUMENT_KEYS } from '@/modules/admin/documentDelete'

const id = '6f1c2b4e-8a3d-4c5e-9f10-1a2b3c4d5e6f'

describe('permanentDeleteSchema', () => {
  it('covers master data and documents, no key twice', () => {
    expect(ENTITY_KEYS).toContain('customers')
    expect(DOCUMENT_KEYS).toContain('work-orders')
    expect(DOCUMENT_KEYS).toContain('invoices')
    expect(new Set([...ENTITY_KEYS, ...DOCUMENT_KEYS]).size).toBe(ENTITY_KEYS.length + DOCUMENT_KEYS.length)
  })
  it('takes 1 to 200 ids of a known list only', () => {
    expect(permanentDeleteSchema.safeParse({ entity: 'customers', ids: [id] }).success).toBe(true)
    expect(permanentDeleteSchema.safeParse({ entity: 'work-orders', ids: [id] }).success).toBe(true)
    expect(permanentDeleteSchema.safeParse({ entity: 'users; drop table x', ids: [id] }).success).toBe(false)
    expect(permanentDeleteSchema.safeParse({ entity: 'customers', ids: [] }).success).toBe(false)
    expect(permanentDeleteSchema.safeParse({ entity: 'customers', ids: ['not-a-uuid'] }).success).toBe(false)
    expect(permanentDeleteSchema.safeParse({ entity: 'customers', ids: Array(201).fill(id) }).success).toBe(false)
  })
})
