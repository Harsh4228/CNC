// dashboard module types: shapes of the validated query strings (see dashboard.validation.ts).

/** Date filters across the OEE endpoints (/oee uses dateFrom/dateTo, /oee/:machineId uses fromDate/toDate). */
export type DateRange = { dateFrom?: Date; dateTo?: Date; fromDate?: Date; toDate?: Date }

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH'
