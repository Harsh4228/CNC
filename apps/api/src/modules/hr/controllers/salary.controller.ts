// HR → Salary. Pay settings per person; a monthly salary run worked out from the attendance register (days, overtime),
// approved incentives and hand-typed advances / deductions. A DRAFT run can be recalculated as attendance changes
// (typed advances, deductions, additions and notes are kept); FINAL locks it. All of it is pay data: hr.pii.
// Maths: ../salaryMaths.ts.
import { Request, Response, NextFunction } from 'express'
import { and, asc, desc, eq, gte, inArray, lte, sql, count, sum } from 'drizzle-orm'
import { db } from '@/config/database'
import { employees, employeePay, salaryRuns, salaryRunLines, attendance, incentiveRecords, shifts } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { auditInTx } from '@/modules/auth/audit'
import { companyDetails } from '@/modules/sales/controllers/quotation.controller'
import { plantTimeZone } from '@/modules/reports/shiftReports'
import { markableDays, plantToday, summariseMonth, type MarkCount } from '../attendance.logic'
import { salaryFor, type PaySetting } from '../salaryMaths'
import { rulesOf } from '@/services/companySettings'
import type { SavePay, SalaryRunBody, SalaryLineBody } from '../hr.validation'

const num = (v: unknown) => Number(v ?? 0) || 0
const money = (v: number) => v.toFixed(2)
const monthBounds = (month: number, year: number) => ({
  first: `${year}-${String(month).padStart(2, '0')}-01`,
  last: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10),
  days: new Date(Date.UTC(year, month, 0)).getUTCDate(),
})

/** Works out every line of a run inside the transaction; keeps what was typed on existing lines */
const calculate = async (tx: Parameters<Parameters<typeof db.transaction>[0]>[0], runId: string, month: number, year: number) => {
  const { first, last, days } = monthBounds(month, year)
  const today = plantToday(Date.now(), plantTimeZone())
  const people = await tx.select({
    id: employees.id, joined: employees.dateOfJoining, wageType: employeePay.wageType, wageAmount: employeePay.wageAmount,
    otRatePerHour: employeePay.otRatePerHour, pfApplicable: employeePay.pfApplicable, esiApplicable: employeePay.esiApplicable,
  }).from(employeePay).innerJoin(employees, eq(employeePay.employeeId, employees.id))
    .where(sql`"employees"."is_active" or exists (select 1 from attendance a where a.employee_id = "employees"."id" and a.work_date between ${first} and ${last})`)
  const ids = people.map(p => p.id)
  if (!ids.length) return { lines: 0 }
  const marks = await tx.select({ employeeId: attendance.employeeId, status: attendance.status, days: count(), ot: sum(attendance.overtimeMin) })
    .from(attendance).where(and(inArray(attendance.employeeId, ids), gte(attendance.workDate, first), lte(attendance.workDate, last)))
    .groupBy(attendance.employeeId, attendance.status)
  const countsOf = new Map<string, MarkCount[]>()
  for (const m of marks) countsOf.set(m.employeeId, [...(countsOf.get(m.employeeId) ?? []), { status: m.status, days: Number(m.days), overtimeMin: num(m.ot) }])
  // Incentives approved for a period that starts in this month
  const start = new Date(`${first}T00:00:00Z`)
  const end = new Date(`${last}T23:59:59Z`)
  const inc = await tx.select({ employeeId: incentiveRecords.employeeId, total: sum(incentiveRecords.totalAmount) }).from(incentiveRecords)
    .where(and(inArray(incentiveRecords.employeeId, ids), gte(incentiveRecords.periodFrom, start), lte(incentiveRecords.periodFrom, end), inArray(incentiveRecords.status, ['APPROVED', 'PAID'])))
    .groupBy(incentiveRecords.employeeId)
  const incentiveOf = new Map(inc.map(i => [i.employeeId, num(i.total)]))
  const kept = new Map((await tx.select().from(salaryRunLines).where(eq(salaryRunLines.runId, runId))).map(l => [l.employeeId, l]))
  const rules = await rulesOf('salary', tx)

  let gross = 0
  let net = 0
  for (const p of people) {
    const joined = p.joined ? plantToday(p.joined.getTime(), plantTimeZone()) : null
    const s = summariseMonth(countsOf.get(p.id) ?? [], markableDays(month, year, today, joined))
    const pay: PaySetting = { wageType: p.wageType, wageAmount: num(p.wageAmount), otRatePerHour: p.otRatePerHour == null ? null : num(p.otRatePerHour), pfApplicable: p.pfApplicable, esiApplicable: p.esiApplicable }
    const k = kept.get(p.id)
    const r = salaryFor(pay, { present: s.present, halfDay: s.halfDay, leave: s.leave, weekOff: s.weekOff, holiday: s.holiday, absent: s.absent, unmarked: s.unmarked, overtimeHours: s.overtimeHours }, days, {
      incentive: incentiveOf.get(p.id) ?? 0, otherAddition: num(k?.otherAddition), advance: num(k?.advance), otherDeduction: num(k?.otherDeduction),
    }, rules)
    gross += r.gross
    net += r.netPay
    const values = {
      wageType: pay.wageType, wageAmount: money(pay.wageAmount), daysInMonth: days, paidDays: String(r.paidDays), daysWorked: String(r.daysWorked),
      absentDays: String(r.absentDays), otHours: String(r.otHours), otRate: money(r.otRate), basicEarned: money(r.basicEarned), otAmount: money(r.otAmount),
      incentive: money(r.incentive), otherAddition: money(r.otherAddition), gross: money(r.gross), pf: money(r.pf), esi: money(r.esi),
      advance: money(r.advance), otherDeduction: money(r.otherDeduction), netPay: money(r.netPay),
    }
    await tx.insert(salaryRunLines).values({ runId, employeeId: p.id, ...values })
      .onConflictDoUpdate({ target: [salaryRunLines.runId, salaryRunLines.employeeId], set: values })
  }
  // People whose pay setting was removed since the last calculation leave the draft
  const gone = [...kept.keys()].filter(id => !ids.includes(id))
  if (gone.length) await tx.delete(salaryRunLines).where(and(eq(salaryRunLines.runId, runId), inArray(salaryRunLines.employeeId, gone)))
  await tx.update(salaryRuns).set({ totalGross: money(gross), totalNet: money(net), calculatedAt: new Date() }).where(eq(salaryRuns.id, runId))
  return { lines: people.length }
}

const runWithLines = async (id: string) => {
  const [run] = await db.select().from(salaryRuns).where(eq(salaryRuns.id, id)).limit(1)
  if (!run) throw new AppError('Salary run not found', 404)
  const rows = await db.select({
    line: salaryRunLines, code: employees.code, name: employees.name, department: employees.department, designation: employees.designation,
    bankAccount: employees.bankAccount, ifsc: employees.ifsc, shiftName: shifts.name,
  }).from(salaryRunLines).innerJoin(employees, eq(salaryRunLines.employeeId, employees.id))
    .leftJoin(shifts, eq(employees.shiftId, shifts.id))
    .where(eq(salaryRunLines.runId, id)).orderBy(asc(employees.name))
  return {
    ...run,
    lines: rows.map(r => ({ ...r.line, employee: { code: r.code, name: r.name, department: r.department, designation: r.designation, bankAccount: r.bankAccount, ifsc: r.ifsc, shiftName: r.shiftName } })),
  }
}

export const salaryController = {
  /** GET /salary/pay — everyone active with their pay setting (or none yet) */
  paySettings: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db.select({
        employeeId: employees.id, code: employees.code, name: employees.name, department: employees.department,
        wageType: employeePay.wageType, wageAmount: employeePay.wageAmount, otRatePerHour: employeePay.otRatePerHour,
        pfApplicable: employeePay.pfApplicable, esiApplicable: employeePay.esiApplicable, updatedAt: employeePay.updatedAt,
      }).from(employees).leftJoin(employeePay, eq(employeePay.employeeId, employees.id))
        .where(eq(employees.isActive, true)).orderBy(asc(employees.name)).limit(2000)
      success(res, rows)
    } catch (err) { next(err) }
  },

  /** PUT /salary/pay/:employeeId — pay changes are money: audited with old and new */
  savePay: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as SavePay
      const employeeId = req.params.employeeId
      await db.transaction(async (tx) => {
        const [emp] = await tx.select({ id: employees.id, code: employees.code }).from(employees).where(eq(employees.id, employeeId)).limit(1)
        if (!emp) throw new AppError('Employee not found', 404)
        const [old] = await tx.select().from(employeePay).where(eq(employeePay.employeeId, employeeId)).limit(1)
        const values = {
          wageType: data.wageType, wageAmount: money(data.wageAmount), otRatePerHour: data.otRatePerHour == null ? null : money(data.otRatePerHour),
          pfApplicable: data.pfApplicable, esiApplicable: data.esiApplicable, updatedBy: req.user?.userId ?? null, updatedAt: new Date(),
        }
        await tx.insert(employeePay).values({ employeeId, ...values }).onConflictDoUpdate({ target: employeePay.employeeId, set: values })
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'PAY_SETTING_CHANGED', entityType: 'employee', entityId: employeeId,
          oldValues: old ? { wageType: old.wageType, wageAmount: old.wageAmount, otRatePerHour: old.otRatePerHour, pf: old.pfApplicable, esi: old.esiApplicable } : null,
          newValues: { code: emp.code, ...data }, ipAddress: req.ip ?? null,
        })
      })
      success(res, { employeeId }, 'Pay saved')
    } catch (err) { next(err) }
  },

  runs: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db.select({
        id: salaryRuns.id, month: salaryRuns.month, year: salaryRuns.year, status: salaryRuns.status,
        totalGross: salaryRuns.totalGross, totalNet: salaryRuns.totalNet, calculatedAt: salaryRuns.calculatedAt, finalizedAt: salaryRuns.finalizedAt,
        // Outer table written out (see purchaseRfq.controller: unqualified "id" would be the inner table's)
        people: sql<number>`(select count(*)::int from salary_run_lines l where l.run_id = "salary_runs"."id")`,
      }).from(salaryRuns).orderBy(desc(salaryRuns.year), desc(salaryRuns.month)).limit(120)
      success(res, rows)
    } catch (err) { next(err) }
  },

  get: async (req: Request, res: Response, next: NextFunction) => {
    try { success(res, { ...(await runWithLines(req.params.id)), company: await companyDetails() }) } catch (err) { next(err) }
  },

  /** POST /salary/runs {month, year} — makes the month's run, or recalculates its draft */
  calculate: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { month, year } = req.body as SalaryRunBody
      const result = await db.transaction(async (tx) => {
        // Serialise two people pressing "Calculate" for the same month
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`salary-${year}-${month}`}))`)
        let [run] = await tx.select({ id: salaryRuns.id, status: salaryRuns.status }).from(salaryRuns)
          .where(and(eq(salaryRuns.month, month), eq(salaryRuns.year, year))).limit(1)
        if (run?.status === 'FINAL') throw new AppError('This month is final: its salary cannot be recalculated', 409)
        if (!run) [run] = await tx.insert(salaryRuns).values({ month, year, createdBy: req.user?.userId ?? null }).returning({ id: salaryRuns.id, status: salaryRuns.status })
        const done = await calculate(tx, run.id, month, year)
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'SALARY_CALCULATED', entityType: 'salary_run', entityId: run.id,
          newValues: { month, year, people: done.lines }, ipAddress: req.ip ?? null,
        })
        return { id: run.id, people: done.lines }
      })
      success(res, result, result.people ? `Salary worked out for ${result.people} people` : 'Nobody has pay set yet')
    } catch (err) { next(err) }
  },

  /** PUT /salary/runs/:id/lines/:lineId — advance, other deduction / addition, notes (draft only) */
  updateLine: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = req.body as SalaryLineBody
      await db.transaction(async (tx) => {
        const [run] = await tx.select({ id: salaryRuns.id, status: salaryRuns.status, month: salaryRuns.month, year: salaryRuns.year })
          .from(salaryRuns).where(eq(salaryRuns.id, req.params.id)).for('update').limit(1)
        if (!run) throw new AppError('Salary run not found', 404)
        if (run.status === 'FINAL') throw new AppError('This month is final: nothing can change', 409)
        const [line] = await tx.select().from(salaryRunLines)
          .where(and(eq(salaryRunLines.id, req.params.lineId), eq(salaryRunLines.runId, run.id))).limit(1)
        if (!line) throw new AppError('Line not found', 404)
        await tx.update(salaryRunLines).set({
          advance: money(data.advance), otherDeduction: money(data.otherDeduction), otherAddition: money(data.otherAddition), notes: data.notes ?? null,
        }).where(eq(salaryRunLines.id, line.id))
        await calculate(tx, run.id, run.month, run.year)
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'SALARY_LINE_CHANGED', entityType: 'salary_run', entityId: run.id,
          oldValues: { employeeId: line.employeeId, advance: line.advance, otherDeduction: line.otherDeduction, otherAddition: line.otherAddition },
          newValues: { employeeId: line.employeeId, ...data }, ipAddress: req.ip ?? null,
        })
      })
      success(res, await runWithLines(req.params.id), 'Saved')
    } catch (err) { next(err) }
  },

  /** POST /salary/runs/:id/finalize — locks the month (approvers only) */
  finalize: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const run = await db.transaction(async (tx) => {
        const [r] = await tx.select({ id: salaryRuns.id, status: salaryRuns.status, month: salaryRuns.month, year: salaryRuns.year, totalNet: salaryRuns.totalNet })
          .from(salaryRuns).where(eq(salaryRuns.id, req.params.id)).for('update').limit(1)
        if (!r) throw new AppError('Salary run not found', 404)
        if (r.status === 'FINAL') throw new AppError('Already final', 409)
        await calculate(tx, r.id, r.month, r.year)
        await tx.update(salaryRuns).set({ status: 'FINAL', finalizedBy: req.user?.userId ?? null, finalizedAt: new Date() }).where(eq(salaryRuns.id, r.id))
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'SALARY_FINALIZED', entityType: 'salary_run', entityId: r.id,
          newValues: { month: r.month, year: r.year }, ipAddress: req.ip ?? null,
        })
        return r
      })
      success(res, { id: run.id }, `Salary of ${run.month}/${run.year} is final`)
    } catch (err) { next(err) }
  },
}
