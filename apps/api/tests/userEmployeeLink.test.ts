// Admin → User Management → New user: a login is always for an employee; operators get a PIN, others a password
import { describe, expect, it } from 'bun:test'
import { createUserSchema } from '@/modules/auth/auth.validation'

const emp = '6f1c2b4e-8a3d-4c5e-9f10-1a2b3c4d5e6f'

describe('createUserSchema', () => {
  it('needs the employee', () => {
    const r = createUserSchema.safeParse({ role: 'SUPERVISOR', password: 'Lathe-Spindle-Q7!x' })
    expect(r.success).toBe(false)
  })

  it('operator: tablet PIN, no password', () => {
    expect(createUserSchema.safeParse({ employeeId: emp, role: 'OPERATOR', tabletPin: '4821' }).success).toBe(true)
    const noPin = createUserSchema.safeParse({ employeeId: emp, role: 'OPERATOR', password: 'Lathe-Spindle-Q7!x' })
    expect(noPin.success).toBe(false)
    expect(createUserSchema.safeParse({ employeeId: emp, role: 'OPERATOR', tabletPin: '12' }).success).toBe(false)
  })

  it('others: first password; e-mail optional (blank is none)', () => {
    const r = createUserSchema.safeParse({ employeeId: emp, role: 'SUPERVISOR', password: 'Lathe-Spindle-Q7!x', email: '' })
    expect(r.success).toBe(true)
    if (r.success) expect(r.data.email).toBeUndefined()
    expect(createUserSchema.safeParse({ employeeId: emp, role: 'SUPERVISOR' }).success).toBe(false)
    expect(createUserSchema.safeParse({ employeeId: emp, role: 'SUPERVISOR', password: 'Lathe-Spindle-Q7!x', email: 'not-mail' }).success).toBe(false)
  })
})
