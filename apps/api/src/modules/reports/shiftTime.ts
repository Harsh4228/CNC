// Time maths for the operator-shift and machine-hourly reports. Pure: no database, no clock (the caller passes `now`).
//
// A shift is a local wall-clock window (08:30 → 20:30, or 20:30 → 08:30 the next morning). Timestamps in the database are
// UTC, so the window is converted once (zonedToUtc) and everything after that is plain epoch milliseconds.
//
// The one rule that keeps the numbers honest: the window is cut into pieces by `partition`, every millisecond of it lands
// in exactly ONE category, and so categories always add up to the window. Logs that overlap the window edge, a handover
// or a break are clipped, never counted twice.

export const MIN = 60_000

/** Epoch milliseconds, start < end */
export interface Interval { start: number; end: number }

// ── Wall-clock → UTC ─────────────────────────────────────────────────────────

/** Wall-clock time of `ms` in `tz`, read back as if it were UTC (so wall − ms = the zone's offset). */
const wallAsUtc = (ms: number, tz: string) => {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  })
  const p: Record<string, string> = {}
  for (const part of f.formatToParts(new Date(ms))) p[part.type] = part.value
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second)
}

/** UTC offset of `tz` at that instant, in ms (+5:30 → 19 800 000). */
const offsetMs = (ms: number, tz: string) => wallAsUtc(ms, tz) - Math.floor(ms / 1000) * 1000

/** 'YYYY-MM-DD' + 'HH:MM' on the wall clock of `tz` → the UTC instant. Works across daylight-saving changes too. */
export const zonedToUtc = (date: string, time: string, tz: string) => {
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  const guess = Date.UTC(y, m - 1, d, hh, mm)
  const first = guess - offsetMs(guess, tz)
  return guess - offsetMs(first, tz)
}

export const addDays = (date: string, days: number) => {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/** 'YYYY-MM-DD' of an instant on the wall clock of `tz` */
export const dateInZone = (ms: number, tz: string) => new Date(wallAsUtc(ms, tz)).toISOString().slice(0, 10)

const minutesOfDay = (time: string) => {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

// ── Shift window ─────────────────────────────────────────────────────────────

export interface ShiftDef {
  startTime: string
  endTime: string
  breakStart?: string | null
  breakEnd?: string | null
}

export interface ShiftWindow {
  start: number
  end: number
  /** The scheduled break inside the window, or null when the shift has none (or it does not fit inside the shift) */
  scheduledBreak: Interval | null
  /** False when a break was defined but falls outside the shift — the report shows a warning */
  breakFits: boolean
}

/**
 * The window of a shift that STARTS on `date`. A shift whose end time is not after its start time ends the next day.
 * The break is placed at its first occurrence on/after the shift start (night shift 20:30–08:30, break 00:30 → next day).
 */
export const shiftWindow = (date: string, shift: ShiftDef, tz: string): ShiftWindow => {
  const start = zonedToUtc(date, shift.startTime, tz)
  let end = zonedToUtc(date, shift.endTime, tz)
  if (end <= start) end = zonedToUtc(addDays(date, 1), shift.endTime, tz)

  if (!shift.breakStart || !shift.breakEnd) return { start, end, scheduledBreak: null, breakFits: true }
  const lengthMin = (minutesOfDay(shift.breakEnd) - minutesOfDay(shift.breakStart) + 1440) % 1440
  if (lengthMin === 0) return { start, end, scheduledBreak: null, breakFits: true }
  let breakStart = zonedToUtc(date, shift.breakStart, tz)
  if (breakStart < start) breakStart = zonedToUtc(addDays(date, 1), shift.breakStart, tz)
  const scheduledBreak = { start: breakStart, end: breakStart + lengthMin * MIN }
  const fits = scheduledBreak.start >= start && scheduledBreak.end <= end
  return { start, end, scheduledBreak: fits ? scheduledBreak : null, breakFits: fits }
}

// ── Intervals ────────────────────────────────────────────────────────────────

export const clip = (a: Interval, w: Interval): Interval | null => {
  const start = Math.max(a.start, w.start)
  const end = Math.min(a.end, w.end)
  return end > start ? { start, end } : null
}

export const total = (list: Interval[]) => list.reduce((s, i) => s + (i.end - i.start), 0)

/** Overlapping / touching intervals merged into the smallest set covering the same time */
export const union = (list: Interval[]): Interval[] => {
  const sorted = list.filter(i => i.end > i.start).sort((a, b) => a.start - b.start)
  const out: Interval[] = []
  for (const i of sorted) {
    const last = out[out.length - 1]
    if (last && i.start <= last.end) last.end = Math.max(last.end, i.end)
    else out.push({ start: i.start, end: i.end })
  }
  return out
}

/** `list` with the time of `minus` taken out */
export const subtract = (list: Interval[], minus: Interval[]): Interval[] => {
  const cut = union(minus)
  const out: Interval[] = []
  for (const i of union(list)) {
    let from = i.start
    for (const c of cut) {
      if (c.end <= from || c.start >= i.end) continue
      if (c.start > from) out.push({ start: from, end: c.start })
      from = Math.max(from, c.end)
    }
    if (from < i.end) out.push({ start: from, end: i.end })
  }
  return out
}

// ── Partition: every millisecond in exactly one category ─────────────────────

export interface Item<M = unknown> extends Interval { label: string; meta?: M }
/** Layers are listed strongest first: a moment covered by two layers belongs to the first one. */
export interface Layer<M = unknown> { name: string; items: Item<M>[] }
export interface Segment<M = unknown> extends Interval { layer: string; label: string; meta?: M }

export interface Partition<M = unknown> {
  segments: Segment<M>[]
  /** Time covered by two items of the SAME layer (e.g. an operator with two timers open at once) — should be 0 */
  overlapMs: number
}

/**
 * Cuts `win` at every item edge and gives each piece to the strongest layer covering it (`fallback` label when none).
 * Inside a layer the item that started first wins. Adjacent pieces with the same layer / label / meta are merged.
 */
export const partition = <M>(win: Interval, layers: Layer<M>[], fallback: { layer: string; label: string }): Partition<M> => {
  if (win.end <= win.start) return { segments: [], overlapMs: 0 }
  const clipped = layers.map(l => ({
    name: l.name,
    items: l.items
      .map(it => { const c = clip(it, win); return c ? { ...it, ...c } : null })
      .filter((it): it is Item<M> => it !== null)
      .sort((a, b) => a.start - b.start),
  }))
  const edges = new Set<number>([win.start, win.end])
  for (const l of clipped) for (const it of l.items) { edges.add(it.start); edges.add(it.end) }
  const points = [...edges].sort((a, b) => a - b)

  const segments: Segment<M>[] = []
  let overlapMs = 0
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1]
    let seg: Segment<M> | null = null
    for (const l of clipped) {
      const covering = l.items.filter(it => it.start <= a && it.end >= b)
      if (covering.length > 1) overlapMs += (b - a)
      if (!seg && covering.length) seg = { start: a, end: b, layer: l.name, label: covering[0].label, meta: covering[0].meta }
    }
    seg ??= { start: a, end: b, layer: fallback.layer, label: fallback.label }
    const last = segments[segments.length - 1]
    if (last && last.end === seg.start && last.layer === seg.layer && last.label === seg.label && last.meta === seg.meta) last.end = seg.end
    else segments.push(seg)
  }
  return { segments, overlapMs }
}

/** Minutes per `layer:label`-style key of the segments inside `within` (default: all). */
export const sumBy = <M>(segments: Segment<M>[], key: (s: Segment<M>) => string, within?: Interval) => {
  const out = new Map<string, number>()
  for (const s of segments) {
    const c = within ? clip(s, within) : s
    if (!c) continue
    out.set(key(s), (out.get(key(s)) ?? 0) + (c.end - c.start))
  }
  return out
}

/** The segments cut to `slot` (a slot never gets time from outside itself) */
export const segmentsIn = <M>(segments: Segment<M>[], slot: Interval): Segment<M>[] =>
  segments.flatMap(s => { const c = clip(s, slot); return c ? [{ ...s, ...c }] : [] })

// ── Hour slots ───────────────────────────────────────────────────────────────

export interface Slot extends Interval {
  /** The slot lies inside the scheduled break */
  isBreak: boolean
}

/**
 * The window cut into 60-minute slots from its start (08:30–09:30, 09:30–10:30 …), also cut at the scheduled break's
 * edges so a break that does not sit on the hour grid still gets its own row. The last slot is shorter when needed.
 */
export const hourSlots = (win: Interval, scheduledBreak: Interval | null): Slot[] => {
  const edges = new Set<number>([win.start, win.end])
  for (let t = win.start + 60 * MIN; t < win.end; t += 60 * MIN) edges.add(t)
  if (scheduledBreak) { edges.add(scheduledBreak.start); edges.add(scheduledBreak.end) }
  const points = [...edges].filter(t => t >= win.start && t <= win.end).sort((a, b) => a - b)
  const slots: Slot[] = []
  for (let i = 0; i < points.length - 1; i++) {
    const s = { start: points[i], end: points[i + 1] }
    slots.push({ ...s, isBreak: !!scheduledBreak && s.start >= scheduledBreak.start && s.end <= scheduledBreak.end })
  }
  return slots
}

// ── Operator ─────────────────────────────────────────────────────────────────

export type OperatorCategory = 'BREAK' | 'WORK' | 'NOT_ARRIVED' | 'HANDED_OVER' | 'SCHEDULED_BREAK' | 'UNBOOKED'

export interface OperatorLog { start: number; end: number | null; activity: string; meta?: unknown }
export interface OperatorBreak { start: number; end: number | null; type: string; machineRunning: boolean }

export interface OperatorInput {
  window: ShiftWindow
  now: number
  logs: OperatorLog[]
  breaks: OperatorBreak[]
  /** When the operator really started (a recorded check-in / handover-in). Time before it is NOT_ARRIVED, not idle. */
  arrivedAt?: number | null
  /** When the operator really left (a recorded handover-out). Time after it is HANDED_OVER, not idle. */
  leftAt?: number | null
}

/**
 * Where an operator's shift went. Strongest first: a recorded break, then logged work, then (outside the operator's
 * presence) not-arrived / handed-over, then the unrecorded scheduled break, and what is left is unbooked time.
 * A running activity or break counts up to `now` (never past the shift end).
 *
 * Break beats work on purpose: when the machine runs through the operator's break, its open cycle timer must not be
 * paid to the operator.
 */
export const classifyOperator = (inp: OperatorInput) => {
  const { window: w, now } = inp
  const effEnd = Math.min(w.end, now)
  const win: Interval = { start: w.start, end: effEnd }
  const open = (end: number | null) => end ?? effEnd

  const layers: Layer[] = [
    { name: 'BREAK', items: inp.breaks.map(b => ({ start: b.start, end: open(b.end), label: b.type, meta: b })) },
    { name: 'WORK', items: inp.logs.map(l => ({ start: l.start, end: open(l.end), label: l.activity, meta: l.meta })) },
    { name: 'NOT_ARRIVED', items: inp.arrivedAt != null && inp.arrivedAt > w.start ? [{ start: w.start, end: inp.arrivedAt, label: 'NOT_ARRIVED' }] : [] },
    { name: 'HANDED_OVER', items: inp.leftAt != null && inp.leftAt < effEnd ? [{ start: inp.leftAt, end: effEnd, label: 'HANDED_OVER' }] : [] },
    { name: 'SCHEDULED_BREAK', items: w.scheduledBreak ? [{ ...w.scheduledBreak, label: 'SCHEDULED_BREAK' }] : [] },
  ]
  const result = partition(win, layers, { layer: 'UNBOOKED', label: 'UNBOOKED' })
  const byLayer = sumBy(result.segments, s => s.layer)
  const ms = (c: OperatorCategory) => byLayer.get(c) ?? 0
  return {
    ...result,
    windowMs: Math.max(0, effEnd - w.start),
    workMs: ms('WORK'), breakMs: ms('BREAK'), notArrivedMs: ms('NOT_ARRIVED'), handedOverMs: ms('HANDED_OVER'),
    scheduledBreakMs: ms('SCHEDULED_BREAK'), unbookedMs: ms('UNBOOKED'),
    /** Time the operator could have worked: window minus break (taken or scheduled) and the time not present */
    availableMs: Math.max(0, effEnd - w.start) - ms('BREAK') - ms('SCHEDULED_BREAK') - ms('NOT_ARRIVED') - ms('HANDED_OVER'),
    byActivity: sumBy(result.segments.filter(s => s.layer === 'WORK'), s => s.label),
    byBreakType: sumBy(result.segments.filter(s => s.layer === 'BREAK'), s => s.label),
  }
}

// ── Machine ──────────────────────────────────────────────────────────────────

export type MachineCategory = 'RUNNING' | 'STOPPED' | 'NO_OPERATOR' | 'SCHEDULED_BREAK' | 'IDLE'

export interface MachineLog { start: number; end: number | null; activity: string; operatorId: string | null }
export interface MachineDowntime { start: number; end: number | null; reason: string }
/** A break of the operator on this machine; `machineRunning` false = the machine was stopped for it, with `stopReason` */
export interface MachineBreak { start: number; end: number | null; type: string; machineRunning: boolean; stopReason?: string | null }

export interface MachineInput {
  window: ShiftWindow
  now: number
  logs: MachineLog[]
  downtimes: MachineDowntime[]
  breaks: MachineBreak[]
  /** Stretches with nobody on the machine (shift started late, handover gap) */
  noOperator: Interval[]
}

/**
 * Where a machine's shift went. Strongest first: an operator timer on it (RUNNING, by activity), a logged stop
 * (downtime, or a break during which the machine was stopped), nobody on the machine, the unlogged scheduled break,
 * and what is left is IDLE. `throughBreakMs` is the part of RUNNING time that fell in a break while the machine kept going.
 */
export const classifyMachine = (inp: MachineInput) => {
  const { window: w, now } = inp
  const effEnd = Math.min(w.end, now)
  const win: Interval = { start: w.start, end: effEnd }
  const open = (end: number | null) => end ?? effEnd

  const stoppedBreaks = inp.breaks.filter(b => !b.machineRunning)
  const layers: Layer[] = [
    { name: 'RUNNING', items: inp.logs.map(l => ({ start: l.start, end: open(l.end), label: l.activity, meta: l.operatorId })) },
    {
      name: 'STOPPED',
      items: [
        ...inp.downtimes.map(d => ({ start: d.start, end: open(d.end), label: d.reason })),
        ...stoppedBreaks.map(b => ({ start: b.start, end: open(b.end), label: b.stopReason || `${b.type}_BREAK` })),
      ],
    },
    { name: 'NO_OPERATOR', items: inp.noOperator.map(i => ({ ...i, label: 'NO_OPERATOR' })) },
    { name: 'SCHEDULED_BREAK', items: w.scheduledBreak ? [{ ...w.scheduledBreak, label: 'SCHEDULED_BREAK' }] : [] },
  ]
  const result = partition(win, layers, { layer: 'IDLE', label: 'IDLE' })
  const byLayer = sumBy(result.segments, s => s.layer)
  const ms = (c: MachineCategory) => byLayer.get(c) ?? 0

  const breakWindows = union([
    ...inp.breaks.filter(b => b.machineRunning).map(b => ({ start: b.start, end: open(b.end) })),
    ...(w.scheduledBreak ? [w.scheduledBreak] : []),
  ])
  const running = result.segments.filter(s => s.layer === 'RUNNING')
  const throughBreakMs = running.reduce((s, seg) => s + breakWindows.reduce((n, bw) => {
    const c = clip(seg, bw)
    return n + (c ? c.end - c.start : 0)
  }, 0), 0)

  return {
    ...result,
    windowMs: Math.max(0, effEnd - w.start),
    runningMs: ms('RUNNING'), stoppedMs: ms('STOPPED'), noOperatorMs: ms('NO_OPERATOR'),
    scheduledBreakMs: ms('SCHEDULED_BREAK'), idleMs: ms('IDLE'),
    throughBreakMs,
    byActivity: sumBy(running, s => s.label),
    byStopReason: sumBy(result.segments.filter(s => s.layer === 'STOPPED'), s => s.label),
  }
}

// ── Handover gaps ────────────────────────────────────────────────────────────

export interface HandoverTimes {
  /** When the outgoing operator stopped (null: first operator of the shift) */
  endedAt: number | null
  /** When the incoming operator started */
  startedAt: number
}

/** The stretches with nobody on the machine: shift start → first operator, and from each leaving operator to the next one. */
export const noOperatorGaps = (win: Interval, handovers: HandoverTimes[]): Interval[] => {
  const gaps: Interval[] = []
  for (const h of handovers) {
    if (h.endedAt != null && h.startedAt > h.endedAt) gaps.push({ start: h.endedAt, end: h.startedAt })
    // First operator of the shift arrived late
    if (h.endedAt == null && h.startedAt > win.start) gaps.push({ start: win.start, end: h.startedAt })
  }
  return union(gaps.flatMap(g => { const c = clip(g, win); return c ? [c] : [] }))
}
