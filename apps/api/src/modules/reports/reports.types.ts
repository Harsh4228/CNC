// ── Drill-down: the records behind a report number ───────────────────────────

export interface DetailFilter {
  from: Date
  to: Date
  machineId?: string
  operatorId?: string
  jobCardId?: string
  woId?: string
  /** Only production entries with rejects (and, with `reason`, only that reject reason) */
  rejectsOnly?: boolean
  reason?: string
  downtimeReason?: string
  include?: 'all' | 'production' | 'downtime'
}
