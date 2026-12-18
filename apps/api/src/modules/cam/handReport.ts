// What is worked out from the finished by-hand programs: the cycle time from the machine's limits, and the cutting
// minutes of each tool against its life. Reads the program text (codeTime.ts) before any shop style or control
// translation is applied, so the words it reads are the ones this module wrote.
import { type CodeTime, type MachineLimits, type ToolUse, cuttingByTool, readCodeTime, toolUse } from './codeTime'
import type { MillSettings } from './mill'
import { forSide, type SideMill } from './sideSetup'
import { dialectRefusal } from './holeExtra'
import type { MillDialect } from './dialects'

export interface HandTime extends CodeTime { basis: 'MACHINE_LIMITS'; estimateMin: number }
type Program = { side: 'A' | 'B' | 'R'; code: string; minutes: number; notes: string[] }

/** The time of each program and the tool life report. With machine limits, `minutes` becomes the time from the limits (the old estimate is kept in `time.estimateMin`). */
export function annotatePrograms<T extends Program>(
  programs: T[], mill: MillSettings, life?: Record<string, { lifeMin: number | null; usedMin?: number }>,
): { programs: (T & { time?: HandTime })[]; toolUse: ToolUse[] } {
  const machine = (mill as SideMill & { machine?: MachineLimits }).machine
  const times = programs.map(p => readCodeTime(p.code, forSide(mill, p.side === 'R' ? 'A' : p.side).safeZ, machine))
  const cutting = cuttingByTool(times)
  const lives: Record<number, { lifeMin?: number | null; usedMin?: number }> = {}
  for (const [k, v] of Object.entries(life ?? {})) lives[Number(k)] = v
  const use = toolUse(cutting, lives)
  const warn = use.filter(u => u.level === 'over' || u.level === 'near')
  const out = programs.map((p, i) => {
    const mine = warn.filter(u => times[i].perTool.some(t => t.toolNo === u.toolNo))
    const notes = [...p.notes, ...mine.map(u => `${u.level === 'over' ? 'TOOL LIFE' : 'Tool life'}: ${u.text}`)]
    const unread = times[i].unread ? [`${times[i].unread} line(s) of this program were not read for the time (cycles or moves this module does not read), so the time is a little short.`] : []
    // A wrapped (4th-axis) program moves the rotary axis with the linear one: the time reader does not read that, so its own estimate stays
    if (!machine || p.side === 'R') return { ...p, notes: [...notes, ...unread] }
    const time: HandTime = { ...times[i], basis: 'MACHINE_LIMITS', estimateMin: p.minutes }
    return { ...p, minutes: Math.round(times[i].totalMin * 100) / 100, notes: [...notes, ...unread], time }
  })
  return { programs: out, toolUse: use }
}

/** A refusal from the chosen control, in words, before any code is made */
export function checkDialect(operations: { kind: string }[], dialect: MillDialect | undefined): void {
  operations.forEach((o, n) => {
    const why = dialectRefusal(o.kind, dialect)
    if (why) throw new Error(`Operation ${n + 1}: ${why}`)
  })
}
