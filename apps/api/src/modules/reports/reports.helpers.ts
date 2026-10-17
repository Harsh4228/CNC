// Shared number helpers for the reports (OEE in oee.ts, drill-down in controllers/detail.controller.ts).
export const round1 = (n: number) => Math.round(n * 10) / 10
export const pct = (part: number, whole: number) => (whole > 0 ? round1((part / whole) * 100) : 0)
