// HR → Attendance: the daily register (one mark per employee per day) and the month summary used for salary.
// The register also shows when each operator was first and last active on the tablet that day, so HR can fill
// the marks from real shop-floor activity instead of a paper muster. Maths in ../attendance.logic.ts.
import { Request, Response, NextFunction } from 'express'
import { and, eq, gte, inArray, lt, lte, or, sql, count, sum, max, min, asc } from 'drizzle-orm'
import { db } from '@/config/database'
import { attendance, employees, shifts, jobTimeLogs, jobCardLogs, users } from '@/db/schema'
import { hasPermission } from '@/modules/access/rolePermissions'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { auditInTx } from '@/modules/auth/audit'
import { plantTimeZone } from '@/modules/reports/shiftReports'
import {
  activityWindow, clockOf, hoursAtWork, inOutInstants, isAtWork, markableDays, plantToday, summariseMonth,
  type AttendanceStatus, type MarkCount,
} from '../attendance.logic'
import type { SaveAttendanceInput, SelfAttendanceInput } from '../hr.validation'

/** A shop has tens to a few hundred people; the cap keeps the register bounded all the same */
const MAX_EMPLOYEES = 2000

/** A stored GPS point → { lat, lng, accuracyM } for the screen (null when none was shared) */
const whereOf = (lat: string | null, lng: string | null, accuracyM: number | null) =>
  lat !== null && lng !== null ? { lat: Number(lat), lng: Number(lng), accuracyM } : null

/** The signed-in login's employee; a login without one cannot check in */
const myEmployee = async (req: Request) => {
  const userId = req.user?.userId
  if (!userId) throw new AppError('Sign in first', 401)
  const [emp] = await db.select({ id: employees.id, code: employees.code, name: employees.name, shiftId: employees.shiftId, deletedAt: employees.deletedAt })
    .from(users).innerJoin(employees, eq(employees.id, users.employeeId)).where(eq(users.id, userId)).limit(1)
  if (!emp || emp.deletedAt) throw new AppError('Your login is not linked to an employee, so you cannot check in. Ask HR to link it.', 404, 'NO_EMPLOYEE')
  return { id: emp.id, code: emp.code, name: emp.name, shiftId: emp.shiftId }
}

/** Today's row → none / in (since) / done, with plant-clock times and minutes worked */
const todayState = (row: { inAt: Date | null; outAt: Date | null } | undefined, tz: string) => {
  const inTime = row?.inAt ? clockOf(row.inAt.getTime(), tz) : null
  const outTime = row?.outAt ? clockOf(row.outAt.getTime(), tz) : null
  const workedMin = row?.inAt && row.outAt ? Math.max(0, Math.round((row.outAt.getTime() - row.inAt.getTime()) / 60000)) : null
  return { state: (!inTime ? 'none' : !outTime ? 'in' : 'done') as 'none' | 'in' | 'done', inTime, outTime, inAt: row?.inAt ?? null, workedMin }
}

const shiftDef = (s: { startTime: string; endTime: string } | null) =>
  s ? { startTime: s.startTime.slice(0, 5), endTime: s.endTime.slice(0, 5) } : null

/** Active employees, plus inactive ones who already have a mark in [from, to] (so old marks stay visible). */
const employeesFor = async (from: string, to: string) => db
  .select({
    id: employees.id, code: employees.code, name: employees.name, department: employees.department,
    isActive: employees.isActive, dateOfJoining: employees.dateOfJoining,
    shiftId: shifts.id, shiftName: shifts.name, shiftStart: shifts.startTime, shiftEnd: shifts.endTime,
  })
  .from(employees)
  .leftJoin(shifts, eq(employees.shiftId, shifts.id))
  .where(or(
    eq(employees.isActive, true),
    inArray(employees.id, db.select({ id: attendance.employeeId }).from(attendance)
      .where(and(gte(attendance.workDate, from), lte(attendance.workDate, to)))),
  ))
  .orderBy(asc(employees.name))
  .limit(MAX_EMPLOYEES)

type Emp = Awaited<ReturnType<typeof employeesFor>>[number]

/**
 * First and last tablet activity of each employee on `date`. Employees are grouped by shift so each group is one
 * query per log table (a shop has a handful of shifts) — never one query per employee.
 */
const tabletActivity = async (date: string, emps: Emp[], tz: string) => {
  const groups = new Map<string, Emp[]>()
  for (const e of emps) {
    const key = e.shiftId ?? ''
    groups.set(key, [...(groups.get(key) ?? []), e])
  }
  const seen = new Map<string, { first: number; last: number }>()
  const note = (id: string | null, a: Date | null, b: Date | null) => {
    if (!id || !a || !b) return
    const cur = seen.get(id)
    seen.set(id, { first: Math.min(cur?.first ?? Infinity, a.getTime()), last: Math.max(cur?.last ?? -Infinity, b.getTime()) })
  }
  for (const group of groups.values()) {
    const first = group[0]
    const w = activityWindow(date, shiftDef(first.shiftId ? { startTime: first.shiftStart!, endTime: first.shiftEnd! } : null), tz)
    const ids = group.map(e => e.id)
    const from = new Date(w.start)
    const to = new Date(w.end)
    const [timers, actions] = await Promise.all([
      db.select({
        id: jobTimeLogs.operatorId,
        first: min(jobTimeLogs.startedAt),
        last: sql<Date | null>`max(coalesce(${jobTimeLogs.endedAt}, ${jobTimeLogs.startedAt}))`.mapWith(jobTimeLogs.startedAt),
      })
        .from(jobTimeLogs)
        .where(and(inArray(jobTimeLogs.operatorId, ids), gte(jobTimeLogs.startedAt, from), lt(jobTimeLogs.startedAt, to)))
        .groupBy(jobTimeLogs.operatorId),
      db.select({ id: jobCardLogs.operatorId, first: min(jobCardLogs.timestamp), last: max(jobCardLogs.timestamp) })
        .from(jobCardLogs)
        .where(and(inArray(jobCardLogs.operatorId, ids), gte(jobCardLogs.timestamp, from), lt(jobCardLogs.timestamp, to)))
        .groupBy(jobCardLogs.operatorId),
    ])
    for (const r of [...timers, ...actions]) {
      // A timer still running ends "now" at the earliest, but never after the window
      const last = r.last && r.last.getTime() > w.end ? new Date(w.end) : r.last
      note(r.id, r.first, last)
    }
  }
  return seen
}

export const attendanceController = {
  /** GET /hr/attendance?date=YYYY-MM-DD — the register of one day */
  day: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const date = String(req.query.date)
      const tz = plantTimeZone()
      const emps = await employeesFor(date, date)
      const ids = emps.map(e => e.id)
      const [marks, activity] = await Promise.all([
        ids.length
          ? db.select().from(attendance).where(and(eq(attendance.workDate, date), inArray(attendance.employeeId, ids)))
          : Promise.resolve([]),
        tabletActivity(date, emps, tz),
      ])
      const markOf = new Map(marks.map(m => [m.employeeId, m]))

      const rows = emps.map(e => {
        const m = markOf.get(e.id)
        const t = activity.get(e.id)
        return {
          employee: { id: e.id, code: e.code, name: e.name, department: e.department, isActive: e.isActive },
          shift: e.shiftId ? { id: e.shiftId, name: e.shiftName, startTime: e.shiftStart!.slice(0, 5), endTime: e.shiftEnd!.slice(0, 5) } : null,
          mark: m ? {
            status: m.status,
            inTime: m.inAt ? clockOf(m.inAt.getTime(), tz) : null,
            outTime: m.outAt ? clockOf(m.outAt.getTime(), tz) : null,
            hours: hoursAtWork(m.inAt, m.outAt),
            overtimeMin: m.overtimeMin,
            notes: m.notes,
            source: m.source,
            updatedAt: m.updatedAt,
          } : null,
          tablet: t ? { firstTime: clockOf(t.first, tz), lastTime: clockOf(t.last, tz) } : null,
        }
      })
      const counted = (s: AttendanceStatus) => marks.filter(m => m.status === s).length
      success(res, {
        date,
        timeZone: tz,
        rows,
        totals: {
          employees: rows.length,
          present: counted('PRESENT'),
          halfDay: counted('HALF_DAY'),
          absent: counted('ABSENT'),
          off: counted('LEAVE') + counted('WEEK_OFF') + counted('HOLIDAY'),
          unmarked: rows.filter(r => !r.mark).length,
          seenOnTablet: rows.filter(r => r.tablet).length,
        },
      })
    } catch (err) { next(err) }
  },

  /** PUT /hr/attendance — save the changed rows of one day (insert, change or remove marks), audited as one entry */
  save: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { date, entries } = req.body as SaveAttendanceInput
      const tz = plantTimeZone()
      // Leave, week-offs and holidays may be planned ahead; being at work or absent can only be marked once the day has come
      if (date > plantToday(Date.now(), tz) && entries.some(e => e.status && !['LEAVE', 'WEEK_OFF', 'HOLIDAY'].includes(e.status))) {
        throw new AppError('For a future day you can only mark leave, week off or holiday', 400)
      }
      const ids = entries.map(e => e.employeeId)

      const changed = await db.transaction(async (tx) => {
        const emps = await tx.select({ id: employees.id, shiftId: employees.shiftId }).from(employees).where(inArray(employees.id, ids))
        if (emps.length !== ids.length) throw new AppError('One of the employees no longer exists. Reload the page and try again.', 404)
        const shiftOf = new Map(emps.map(e => [e.id, e.shiftId]))

        // Two people saving the same day at once: the later one waits and compares against the saved rows
        const existing = await tx.select().from(attendance)
          .where(and(eq(attendance.workDate, date), inArray(attendance.employeeId, ids))).for('update')
        const before = new Map(existing.map(r => [r.employeeId, r]))

        const log: { employeeId: string; from: unknown; to: unknown }[] = []
        for (const e of entries) {
          const old = before.get(e.employeeId)
          if (e.status === null) {
            if (!old) continue
            await tx.delete(attendance).where(eq(attendance.id, old.id))
            log.push({ employeeId: e.employeeId, from: old.status, to: null })
            continue
          }
          const atWork = isAtWork(e.status)
          const { inAt, outAt } = atWork ? inOutInstants(date, e.inTime ?? null, e.outTime ?? null, tz) : { inAt: null, outAt: null }
          const next = {
            status: e.status,
            inAt,
            outAt,
            overtimeMin: atWork ? e.overtimeMin : 0,
            notes: e.notes ?? null,
          }
          const same = old && old.status === next.status && old.inAt?.getTime() === next.inAt?.getTime()
            && old.outAt?.getTime() === next.outAt?.getTime() && old.overtimeMin === next.overtimeMin && (old.notes ?? null) === next.notes
          if (same) continue

          const values = { ...next, source: e.source, markedBy: req.user?.userId ?? null, updatedAt: new Date() }
          await tx.insert(attendance)
            .values({ employeeId: e.employeeId, workDate: date, shiftId: old?.shiftId ?? shiftOf.get(e.employeeId) ?? null, ...values })
            .onConflictDoUpdate({ target: [attendance.employeeId, attendance.workDate], set: values })
          log.push({
            employeeId: e.employeeId,
            from: old ? { status: old.status, inAt: old.inAt, outAt: old.outAt, overtimeMin: old.overtimeMin } : null,
            to: { status: next.status, inAt: next.inAt, outAt: next.outAt, overtimeMin: next.overtimeMin },
          })
        }
        // Attendance drives salary: every change is traceable (Admin → Audit Logs)
        if (log.length) {
          await auditInTx(tx, {
            userId: req.user?.userId, action: 'ATTENDANCE_SAVED', entityType: 'attendance', entityId: null,
            newValues: { date, changes: log }, ipAddress: req.ip ?? null,
          })
        }
        return log.length
      })

      success(res, { date, changed }, changed ? `Attendance saved for ${changed} ${changed === 1 ? 'person' : 'people'}` : 'Nothing changed')
    } catch (err) { next(err) }
  },

  /** GET /hr/attendance/summary?month&year — days worked, absences and overtime per employee for one month */
  /** GET /hr/attendance/employee?employeeId=&month=&year= — one person's marks for a month (calendar view) */
  employeeMonth: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const month = Number(req.query.month)
      const year = Number(req.query.year)
      const employeeId = String(req.query.employeeId)
      const first = `${year}-${String(month).padStart(2, '0')}-01`
      const last = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
      const [emp] = await db.select({ id: employees.id, code: employees.code, name: employees.name }).from(employees).where(eq(employees.id, employeeId)).limit(1)
      if (!emp) throw new AppError('Employee not found', 404)
      const days = await db.select({
        date: attendance.workDate, status: attendance.status, inAt: attendance.inAt, outAt: attendance.outAt,
        overtimeMin: attendance.overtimeMin, notes: attendance.notes, source: attendance.source,
        inLat: attendance.inLat, inLng: attendance.inLng, inAccuracyM: attendance.inAccuracyM,
        outLat: attendance.outLat, outLng: attendance.outLng, outAccuracyM: attendance.outAccuracyM,
      }).from(attendance)
        .where(and(eq(attendance.employeeId, employeeId), gte(attendance.workDate, first), lte(attendance.workDate, last)))
        .orderBy(asc(attendance.workDate))
      const tz = plantTimeZone()
      // Check-in locations are private (hr.pii): others see the times only
      const seesWhere = hasPermission(req.user?.role, 'hr.pii')
      success(res, {
        month, year, today: plantToday(Date.now(), tz), employee: emp, seesWhere,
        days: days.map(d => ({
          date: d.date, status: d.status, overtimeMin: d.overtimeMin, notes: d.notes, source: d.source,
          inTime: d.inAt ? clockOf(d.inAt.getTime(), tz) : null, outTime: d.outAt ? clockOf(d.outAt.getTime(), tz) : null,
          inWhere: seesWhere ? whereOf(d.inLat, d.inLng, d.inAccuracyM) : null,
          outWhere: seesWhere ? whereOf(d.outLat, d.outLng, d.outAccuracyM) : null,
        })),
      })
    } catch (err) { next(err) }
  },

  /** GET /hr/attendance/me — the signed-in person's day: not in yet, in since, or done (with times) */
  myToday: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const emp = await myEmployee(req)
      const tz = plantTimeZone()
      const today = plantToday(Date.now(), tz)
      const [row] = await db.select({ status: attendance.status, inAt: attendance.inAt, outAt: attendance.outAt })
        .from(attendance).where(and(eq(attendance.employeeId, emp.id), eq(attendance.workDate, today))).limit(1)
      success(res, { employee: emp, today, ...todayState(row, tz) })
    } catch (err) { next(err) }
  },

  /**
   * POST /hr/attendance/me — check in (today's mark becomes Present, in = now) or check out (out = now), with the
   * device location when shared. One check-in and one check-out a day; a day HR marked as leave / off is refused.
   */
  checkInOut: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as SelfAttendanceInput
      const emp = await myEmployee(req)
      const tz = plantTimeZone()
      const now = new Date()
      const today = plantToday(now.getTime(), tz)
      const lat = body.lat == null ? null : body.lat.toFixed(6)
      const lng = body.lng == null ? null : body.lng.toFixed(6)
      const acc = body.accuracy == null ? null : Math.round(body.accuracy)
      const saved = await db.transaction(async (tx) => {
        const [row] = await tx.select().from(attendance)
          .where(and(eq(attendance.employeeId, emp.id), eq(attendance.workDate, today))).limit(1).for('update')
        if (row && !['PRESENT', 'HALF_DAY'].includes(row.status) && (body.kind === 'out' || row.status !== 'ABSENT')) {
          throw new AppError(`Today is marked as ${row.status.toLowerCase().replace('_', ' ')}. Ask HR to change it.`, 409)
        }
        if (body.kind === 'in') {
          if (row?.inAt) throw new AppError(`You already checked in today at ${clockOf(row.inAt.getTime(), tz)}`, 409)
          const values = { status: 'PRESENT' as const, inAt: now, inLat: lat, inLng: lng, inAccuracyM: acc, source: 'SELF' as const, markedBy: req.user?.userId ?? null, updatedAt: now }
          const [r] = row
            ? await tx.update(attendance).set(values).where(eq(attendance.id, row.id)).returning()
            : await tx.insert(attendance).values({ employeeId: emp.id, workDate: today, shiftId: emp.shiftId, ...values }).returning()
          return r
        }
        if (!row?.inAt) throw new AppError('Check in first — there is no check-in today', 409)
        if (row.outAt) throw new AppError(`You already checked out today at ${clockOf(row.outAt.getTime(), tz)}`, 409)
        const [r] = await tx.update(attendance).set({ outAt: now, outLat: lat, outLng: lng, outAccuracyM: acc, markedBy: req.user?.userId ?? null, updatedAt: now })
          .where(eq(attendance.id, row.id)).returning()
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'ATTENDANCE_SELF_OUT', entityType: 'attendance', entityId: row.id, ipAddress: req.ip,
          newValues: { located: lat !== null },
        })
        return r
      })
      const state = todayState(saved, tz)
      success(res, { employee: emp, today, ...state },
        body.kind === 'in' ? `Checked in at ${state.inTime}` : `Checked out at ${state.outTime}${state.workedMin !== null ? `, ${Math.floor(state.workedMin / 60)} h ${state.workedMin % 60} min` : ''}`)
    } catch (err) { next(err) }
  },

  summary: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const month = Number(req.query.month)
      const year = Number(req.query.year)
      const tz = plantTimeZone()
      const first = `${year}-${String(month).padStart(2, '0')}-01`
      const last = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
      const today = plantToday(Date.now(), tz)

      const emps = await employeesFor(first, last)
      const ids = emps.map(e => e.id)
      const counts = ids.length
        ? await db.select({
          employeeId: attendance.employeeId,
          status: attendance.status,
          days: count(),
          overtimeMin: sum(attendance.overtimeMin),
        })
          .from(attendance)
          .where(and(inArray(attendance.employeeId, ids), gte(attendance.workDate, first), lte(attendance.workDate, last)))
          .groupBy(attendance.employeeId, attendance.status)
        : []
      // Each person's mark per day (the team month grid): day of the month → status
      const marks = ids.length
        ? await db.select({ employeeId: attendance.employeeId, workDate: attendance.workDate, status: attendance.status }).from(attendance)
          .where(and(inArray(attendance.employeeId, ids), gte(attendance.workDate, first), lte(attendance.workDate, last)))
        : []
      const marksOf = new Map<string, Record<number, string>>()
      for (const m of marks) {
        const day = Number(m.workDate.slice(8, 10))
        marksOf.set(m.employeeId, { ...(marksOf.get(m.employeeId) ?? {}), [day]: m.status })
      }
      const byEmployee = new Map<string, MarkCount[]>()
      for (const c of counts) {
        byEmployee.set(c.employeeId, [...(byEmployee.get(c.employeeId) ?? []),
          { status: c.status, days: Number(c.days), overtimeMin: Number(c.overtimeMin ?? 0) }])
      }

      const rows = emps.map(e => {
        const joined = e.dateOfJoining ? plantToday(e.dateOfJoining.getTime(), tz) : null
        return {
          employee: { id: e.id, code: e.code, name: e.name, department: e.department, isActive: e.isActive },
          shiftName: e.shiftName,
          ...summariseMonth(byEmployee.get(e.id) ?? [], markableDays(month, year, today, joined)),
          marks: marksOf.get(e.id) ?? {},
        }
      })
      success(res, { month, year, today, daysInMonth: Number(last.slice(8, 10)), rows })
    } catch (err) { next(err) }
  },
}
