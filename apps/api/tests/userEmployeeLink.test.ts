// Admin → Users → New user: one form for the whole person, the same fields as HR → Add Employee.
// Operators get a PIN, others a password.
import { describe, expect, it } from 'bun:test'
import { createUserSchema, updateUserSchema } from '@/modules/auth/auth.validation'

const person = { name: 'Karan Gurjar', phone: '98798 79520', department: 'Production', aadharNo: '1234 5678 9012', bankAccount: '123456', ifsc: 'sbin0001234' }

describe('createUserSchema', () => {
  it('needs the person', () => {
    expect(createUserSchema.safeParse({ role: 'SUPERVISOR', password: 'Lathe-Spindle-Q7!x' }).success).toBe(false)
    expect(createUserSchema.safeParse({ newEmployee: { name: 'X', phone: '123' }, role: 'OPERATOR', tabletPin: '4821' }).success).toBe(false)
  })

  it('takes every field HR has, cleaned the same way', () => {
    const r = createUserSchema.safeParse({ newEmployee: person, role: 'OPERATOR', tabletPin: '4821' })
    expect(r.success).toBe(true)
    if (r.success) {
      expect(r.data.newEmployee.phone).toBe('9879879520')
      expect(r.data.newEmployee.aadharNo).toBe('1234 5678 9012')
      expect(r.data.newEmployee.ifsc).toBe('SBIN0001234')
    }
    expect(createUserSchema.safeParse({ newEmployee: { ...person, aadharNo: '12' }, role: 'OPERATOR', tabletPin: '4821' }).success).toBe(false)
  })

  it('operator: tablet PIN, no password', () => {
    expect(createUserSchema.safeParse({ newEmployee: person, role: 'OPERATOR', tabletPin: '4821' }).success).toBe(true)
    expect(createUserSchema.safeParse({ newEmployee: person, role: 'OPERATOR', password: 'Lathe-Spindle-Q7!x' }).success).toBe(false)
    expect(createUserSchema.safeParse({ newEmployee: person, role: 'OPERATOR', tabletPin: '12' }).success).toBe(false)
  })

  it('others: first password; e-mail optional (blank is none)', () => {
    const r = createUserSchema.safeParse({ newEmployee: person, role: 'SUPERVISOR', password: 'Lathe-Spindle-Q7!x', email: '' })
    expect(r.success).toBe(true)
    if (r.success) expect(r.data.email).toBeUndefined()
    expect(createUserSchema.safeParse({ newEmployee: person, role: 'SUPERVISOR' }).success).toBe(false)
    expect(createUserSchema.safeParse({ newEmployee: person, role: 'SUPERVISOR', password: 'Lathe-Spindle-Q7!x', email: 'not-mail' }).success).toBe(false)
  })
})

describe('updateUserSchema', () => {
  it('changes the person with the same fields; no linking to another employee', () => {
    const r = updateUserSchema.safeParse({ role: 'SUPERVISOR', employee: { bankAccount: '999', biometricId: '12' }, employeeId: '6f1c2b4e-8a3d-4c5e-9f10-1a2b3c4d5e6f' })
    expect(r.success).toBe(true)
    if (r.success) {
      expect(r.data.employee?.bankAccount).toBe('999')
      expect('employeeId' in r.data).toBe(false)
    }
  })
})

describe('employee ID typed by hand', () => {
  it('3 to 20 letters, digits, - or _', async () => {
    const { EMPLOYEE_ID_RULE } = await import('@/modules/hr/roles')
    for (const ok of ['ADI253770', 'KARAN-01', 'A_1', 'EMP0001']) expect(EMPLOYEE_ID_RULE.test(ok)).toBe(true)
    for (const bad of ['', 'AB', 'has space', '-lead', 'x'.repeat(21), 'rām01']) expect(EMPLOYEE_ID_RULE.test(bad)).toBe(false)
  })
})
