// Who is at fault for a rejected piece of the customer's own material (job work):
// - the CUSTOMER: their material was bad (case 2) — the piece goes back to them, it is not our scrap;
// - US: our process spoilt it (case 3) — it is our scrap, and we pay the customer for their material (credit note).
// Decided by the reject reason's category in Master → Reject reasons (a category starting with MATERIAL), matched by
// the reason's code or description; a reason text that itself starts with MATERIAL counts too (older pieces).
import { sql, type SQL } from 'drizzle-orm'

/** SQL true when the reject reason in `reason` (a column / expression) is the customer's material defect */
export const customerFaultSql = (reason: SQL | string) => {
  const r = typeof reason === 'string' ? sql.raw(reason) : reason
  return sql`(upper(coalesce(${r}, '')) like 'MATERIAL%' or exists (select 1 from reject_reasons rr
    where upper(rr.category) like 'MATERIAL%' and (upper(rr.code) = upper(${r}) or upper(rr.description) = upper(${r}))))`
}
