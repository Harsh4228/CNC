import type { ReactNode } from 'react'
import { differenceInCalendarDays, isValid, parseISO } from 'date-fns'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { cn, formatDate } from '@/lib/utils'
import type { Machine } from '@/types'

/** Read-only Details tab of a machine: three groups of label / value rows that are easy to scan. */

type Value = ReactNode | null | undefined

const isSet = (v: Value) => v !== null && v !== undefined && v !== '' && v !== false

/** "11.00" → "11", "1500" → "1,500" (numbers arrive as strings from Postgres numeric columns) */
const num = (v: string | number | null | undefined): string | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  if (!Number.isFinite(n) || n === 0) return null
  return n.toLocaleString('en-IN', { maximumFractionDigits: 2 })
}

const withUnit = (v: string | number | null | undefined, unit: string) => {
  const n = num(v)
  return n ? <>{n} <span className="text-muted-foreground">{unit}</span></> : null
}

function Row({ label, value, mono }: { label: string; value: Value; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-border/60 py-2.5 last:border-b-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className={cn('text-right text-sm', isSet(value) ? 'font-medium text-foreground tabular-nums' : 'text-muted-foreground/70', mono && isSet(value) && 'font-mono')}>
        {isSet(value) ? value : 'Not set'}
      </dd>
    </div>
  )
}

function Group({ title, rows }: { title: string; rows: { label: string; value: Value; mono?: boolean }[] }) {
  const filled = rows.filter(r => isSet(r.value)).length
  return (
    <Card>
      <CardHeader className="flex-row items-baseline justify-between space-y-0 pb-2">
        <CardTitle className="text-base">{title}</CardTitle>
        <span className="text-xs text-muted-foreground">{filled} of {rows.length} set</span>
      </CardHeader>
      <CardContent>
        <dl>
          {rows.map(r => <Row key={r.label} {...r} />)}
        </dl>
      </CardContent>
    </Card>
  )
}

/** A date with what it means today: expired / overdue in red, due within 30 days in amber — in words too. */
function DueDate({ date, pastWord }: { date?: string | null; pastWord: 'expired' | 'overdue' }) {
  if (!date) return null
  const d = parseISO(date)
  if (!isValid(d)) return null
  const days = differenceInCalendarDays(d, new Date())
  let note: string | null = null
  let tone = ''
  if (days < 0) {
    note = pastWord === 'expired' ? 'Expired' : `${-days} day${days === -1 ? '' : 's'} overdue`
    tone = 'text-destructive'
  } else if (days === 0) {
    note = pastWord === 'expired' ? 'Expires today' : 'Due today'
    tone = 'text-amber-700 dark:text-amber-400'
  } else if (days <= 30) {
    note = `in ${days} day${days === 1 ? '' : 's'}`
    tone = 'text-amber-700 dark:text-amber-400'
  }
  return (
    <span className="inline-flex flex-col items-end">
      <span className={tone}>{formatDate(date)}</span>
      {note && <span className={cn('text-xs font-normal', tone)}>{note}</span>}
    </span>
  )
}

export function MachineDetailsView({ machine, typeLabel, nextPmDue }: {
  machine?: Machine
  typeLabel: (type?: string) => string
  nextPmDue?: string | null
}) {
  const m = machine
  const travel = [m?.xTravelMm, m?.yTravelMm, m?.zTravelMm].map(num)
  const travelValue = travel.some(Boolean)
    ? <>{(['X', 'Y', 'Z'] as const).map((axis, i) => (
        <span key={axis} className={i ? 'ml-3' : ''}><span className="text-muted-foreground">{axis}</span> {travel[i] ?? '–'}</span>
      ))} <span className="text-muted-foreground">mm</span></>
    : null

  return (
    <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
      <Group title="Machine details" rows={[
        { label: 'Code', value: m?.code, mono: true },
        { label: 'Type', value: m ? typeLabel(m.machineType) : null },
        { label: 'Controller', value: m?.controllerMake },
        { label: 'Manufacturer', value: m?.manufacturer },
        { label: 'Model', value: m?.model },
        { label: 'Serial no.', value: m?.serialNo, mono: true },
        { label: 'Location', value: m?.location },
        { label: 'Status', value: m?.currentStatus ? <StatusBadge status={m.currentStatus} /> : null },
      ]} />

      <Group title="Technical specification" rows={[
        { label: 'Year of manufacture', value: m?.yearOfManufacture ? String(m.yearOfManufacture) : null },
        { label: 'Shift capacity', value: withUnit(m?.shiftCapacityHours, 'hrs per shift') },
        { label: 'Connected load', value: withUnit(m?.energyRatingKw, 'kW') },
        { label: 'Axes', value: num(m?.numberOfAxes) },
        { label: 'Spindle speed', value: withUnit(m?.spindleMaxRpm, 'rpm max') },
        { label: 'Spindle power', value: withUnit(m?.spindlePowerKw, 'kW') },
        { label: 'Tool magazine', value: withUnit(m?.toolMagazineCapacity, 'tools') },
        { label: 'Travel', value: travelValue },
        { label: 'Table size', value: m?.tableSize },
        { label: 'Max job weight', value: withUnit(m?.maxJobWeightKg, 'kg') },
        { label: 'Max turning dia', value: withUnit(m?.maxTurningDiaMm, 'mm') },
      ]} />

      <Group title="Maintenance" rows={[
        { label: 'Purchase date', value: m?.purchaseDate ? formatDate(m.purchaseDate) : null },
        { label: 'Warranty expiry', value: m?.warrantyExpiry ? <DueDate date={m.warrantyExpiry} pastWord="expired" /> : null },
        { label: 'AMC expiry', value: m?.amcExpiry ? <DueDate date={m.amcExpiry} pastWord="expired" /> : null },
        { label: 'Next PM due', value: nextPmDue ? <DueDate date={nextPmDue} pastWord="overdue" /> : null },
      ]} />
    </div>
  )
}
