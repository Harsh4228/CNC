// HR → Attendance → Import from the attendance machine. Upload the machine's export (Excel .xlsx or .csv):
// ?commit=false (default) returns a preview — who, which day, in / out, and what will happen to each day;
// ?commit=true saves it in one transaction (one audit entry). People are matched by Biometric ID, else employee code.
// A day already marked by hand is left alone unless ?overwrite=true; days from the tablet or an earlier import are
// replaced. Reading and day rules: ../punchImport.ts.
import { Request, Response, NextFunction } from 'express'
import * as fs from 'fs'
import * as path from 'path'
import ExcelJS from 'exceljs'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { attendance, employees, shifts } from '@/db/schema'
import { AppError } from '@/middleware/errorHandler'
import { success } from '@/utils/response'
import { auditInTx } from '@/modules/auth/audit'
import { plantTimeZone } from '@/modules/reports/shiftReports'
import { inOutInstants } from '../attendance.logic'
import { rulesOf } from '@/services/companySettings'
import { MAX_PUNCH_ROWS, groupPunches, marksFromDaily, marksFromPunches, readRows, type DayMark } from '../punchImport'

const pad = (n: number) => String(n).padStart(2, '0')
/** Excel dates carry the wall clock as UTC: write them back as text the readers understand */
const cellText = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return ''
  if (v instanceof Date) return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())} ${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map(t => t.text).join('')
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue)
    if ('text' in v) return String(v.text)
    return ''
  }
  return String(v)
}

/** Small CSV reader: commas or semicolons, quoted fields with "" escapes */
const csvRows = (text: string): string[][] => {
  const sep = (text.split(/\r?\n/, 1)[0].match(/;/g)?.length ?? 0) > (text.split(/\r?\n/, 1)[0].match(/,/g)?.length ?? 0) ? ';' : ','
  const out: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === sep) { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell); out.push(row); row = []; cell = ''
    } else cell += c
  }
  if (cell || row.length) { row.push(cell); out.push(row) }
  return out
}

const readFileRows = async (filePath: string, ext: string): Promise<string[][]> => {
  if (ext === '.csv') return csvRows((await fs.promises.readFile(filePath, 'utf8')).replace(/^﻿/, ''))
  const wb = new ExcelJS.Workbook()
  try { await wb.xlsx.readFile(filePath) } catch { throw new AppError('Could not read the file — save it as .xlsx or .csv and try again', 400) }
  const sheet = wb.worksheets[0]
  if (!sheet) throw new AppError('The file has no sheets', 400)
  // The header may sit under a title block: take the first row that names an employee-number column
  const rows: string[][] = []
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = []
    row.eachCell({ includeEmpty: true }, (cell, col) => { cells[col - 1] = cellText(cell.value) })
    rows.push(Array.from(cells, c => c ?? ''))
  })
  return rows
}

/** Drop title lines above the header (machine reports often start with the company name and the period) */
const fromHeader = (rows: string[][]) => {
  const i = rows.findIndex(r => r.some(c => /^(emp(loyee)?\.?\s*(code|id|no)|user\s*id|ac[-\s]?no|e\.?\s*code|enrol)/i.test(c.trim())))
  return i > 0 ? rows.slice(i) : rows
}

const norm = (code: string) => code.trim().toUpperCase().replace(/^0+(?=\d)/, '')

type Action = 'NEW' | 'REPLACE' | 'KEEP_MANUAL' | 'SAME' | 'UNKNOWN'

export const attendanceImportController = {
  import: async (req: Request, res: Response, next: NextFunction) => {
    const filePath = req.file?.path
    try {
      if (!req.file || !filePath) throw new AppError('Choose the file exported from the attendance machine', 400)
      const ext = path.extname(req.file.originalname).toLowerCase()
      if (!['.xlsx', '.csv'].includes(ext)) throw new AppError('Upload an Excel (.xlsx) or .csv file. An old .xls file: open it in Excel and save as .xlsx.', 400)
      const q = req.query as unknown as { commit: boolean; overwrite: boolean }
      const tz = plantTimeZone()

      const rows = fromHeader(await readFileRows(filePath, ext))
      if (rows.length - 1 > MAX_PUNCH_ROWS) throw new AppError(`Too many rows (${rows.length - 1}); at most ${MAX_PUNCH_ROWS} per file — export a shorter period`, 400)
      const read = readRows(rows)
      if ('error' in read) throw new AppError(`${read.error}. Check that the first row of the sheet is the header.`, 400)
      const { layout, punches, daily, bad } = read

      // People by biometric id, then by employee code
      const emps = await db.select({ id: employees.id, code: employees.code, name: employees.name, biometricId: employees.biometricId, isActive: employees.isActive, shiftId: employees.shiftId, start: shifts.startTime, end: shifts.endTime })
        .from(employees).leftJoin(shifts, eq(employees.shiftId, shifts.id))
      const byBio = new Map(emps.filter(e => e.biometricId).map(e => [norm(e.biometricId!), e]))
      const byCode = new Map(emps.map(e => [norm(e.code), e]))
      const who = (code: string) => byBio.get(norm(code)) ?? byCode.get(norm(code)) ?? null
      const shiftOf = (code: string) => {
        const e = who(code)
        return e?.start && e.end ? { startTime: e.start.slice(0, 5), endTime: e.end.slice(0, 5) } : null
      }
      const { halfDayBelowHours } = await rulesOf('attendance')
      const marks: DayMark[] = layout === 'DAILY' ? marksFromDaily(daily, halfDayBelowHours) : marksFromPunches(groupPunches(punches, shiftOf, tz), tz, halfDayBelowHours)
      if (marks.length > 20_000) throw new AppError('More than 20 000 person-days in one file — export a shorter period', 400)

      // What is already marked for those people and days
      const known = marks.map(m => ({ m, e: who(m.code) }))
      const ids = [...new Set(known.filter(k => k.e).map(k => k.e!.id))]
      const days = [...new Set(marks.map(m => m.workDate))]
      const existing = ids.length && days.length
        ? await db.select({ employeeId: attendance.employeeId, workDate: attendance.workDate, status: attendance.status, source: attendance.source, inAt: attendance.inAt, outAt: attendance.outAt })
          .from(attendance).where(and(inArray(attendance.employeeId, ids), inArray(attendance.workDate, days)))
        : []
      const existingOf = new Map(existing.map(x => [`${x.employeeId}|${x.workDate}`, x]))

      const preview = known.map(({ m, e }) => {
        const ex = e ? existingOf.get(`${e.id}|${m.workDate}`) : undefined
        const { inAt, outAt } = inOutInstants(m.workDate, m.inTime, m.outTime, tz)
        let action: Action = 'NEW'
        if (!e) action = 'UNKNOWN'
        else if (ex && ex.status === m.status && ex.inAt?.getTime() === inAt?.getTime() && ex.outAt?.getTime() === outAt?.getTime()) action = 'SAME'
        else if (ex && ex.source === 'MANUAL' && !q.overwrite) action = 'KEEP_MANUAL'
        else if (ex) action = 'REPLACE'
        return {
          code: m.code, employee: e ? { id: e.id, code: e.code, name: e.name, isActive: e.isActive } : null,
          workDate: m.workDate, inTime: m.inTime, outTime: m.outTime, hours: m.hours, punches: m.punches, status: m.status,
          existing: ex ? { status: ex.status, source: ex.source } : null, action, inAt, outAt, shiftId: e?.shiftId ?? null,
        }
      })
      const counts = (a: Action) => preview.filter(p => p.action === a).length
      const summary = {
        layout, rowsRead: rows.length - 1, unreadable: bad.length, days: preview.length,
        new: counts('NEW'), replace: counts('REPLACE'), keepManual: counts('KEEP_MANUAL'), same: counts('SAME'),
        unknownCodes: [...new Set(preview.filter(p => p.action === 'UNKNOWN').map(p => p.code))],
        from: days.length ? days.reduce((a, b) => (a < b ? a : b)) : null, to: days.length ? days.reduce((a, b) => (a > b ? a : b)) : null,
      }

      if (!q.commit) {
        success(res, { summary, bad: bad.slice(0, 200), preview: preview.slice(0, 2000).map(({ inAt: _i, outAt: _o, shiftId: _s, ...p }) => p) })
        return
      }
      const toWrite = preview.filter(p => p.action === 'NEW' || p.action === 'REPLACE')
      await db.transaction(async (tx) => {
        for (let i = 0; i < toWrite.length; i += 500) {
          const chunk = toWrite.slice(i, i + 500)
          await tx.insert(attendance).values(chunk.map(p => ({
            employeeId: p.employee!.id, workDate: p.workDate, shiftId: p.shiftId, status: p.status, inAt: p.inAt, outAt: p.outAt,
            source: 'IMPORT' as const, markedBy: req.user?.userId ?? null, notes: `${p.punches} punch${p.punches === 1 ? '' : 'es'} from the machine`,
          }))).onConflictDoUpdate({
            target: [attendance.employeeId, attendance.workDate],
            set: { status: attendanceSql.status, inAt: attendanceSql.inAt, outAt: attendanceSql.outAt, source: attendanceSql.source, notes: attendanceSql.notes, markedBy: attendanceSql.markedBy, updatedAt: new Date() },
          })
        }
        await auditInTx(tx, {
          userId: req.user?.userId, action: 'ATTENDANCE_IMPORTED', entityType: 'attendance', entityId: null,
          newValues: { file: req.file?.originalname, ...summary, written: toWrite.length, overwrite: q.overwrite }, ipAddress: req.ip ?? null,
        })
      })
      success(res, { summary, written: toWrite.length }, `${toWrite.length} days saved from the machine`)
    } catch (err) { next(err) } finally {
      if (filePath) await fs.promises.unlink(filePath).catch(() => {})
    }
  },
}

/** "excluded" row values for the upsert (Postgres EXCLUDED.*) */
const attendanceSql = {
  status: sql`excluded.status`,
  inAt: sql`excluded.in_at`,
  outAt: sql`excluded.out_at`,
  source: sql`excluded.source`,
  notes: sql`excluded.notes`,
  markedBy: sql`excluded.marked_by`,
}
