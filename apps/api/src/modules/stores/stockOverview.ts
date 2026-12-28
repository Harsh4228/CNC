// Stores → Stock overview: everything we hold, in one place — raw material, items on the shelf (ours and the customers'),
// work in the shop, rework, finished goods, rejected goods waiting, and scrap — with what each is worth at cost and which
// are below their reorder level. Read only; each kind of stock is moved on its own screen.
//
// Value is only given where a cost exists: material (unit cost), goods we bought (bought price per piece) and scrap (the
// type's price per kg). Work in the shop and finished goods have no cost basis yet, so they are counted in pieces, not
// valued — and the page says so rather than guessing.
import { sql } from 'drizzle-orm'
import { db } from '@/config/database'
import { listRejected } from './rejectedStock'

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v) || 0)
const r3 = (n: number) => Math.round(n * 1000) / 1000
const r2 = (n: number) => Math.round(n * 100) / 100

/** Below the level the person set: nothing set, or stock at or above it → not below */
export const belowReorder = (onHand: number, level: number | null) => level !== null && level > 0 && onHand < level - 1e-9
/** How much to buy / make: the set quantity, else what brings stock back up to the level */
export const reorderSuggestion = (onHand: number, level: number | null, qty: number | null) =>
  belowReorder(onHand, level) ? (qty !== null && qty > 0 ? qty : Math.max(r3((level ?? 0) - onHand), 0)) : 0

export interface MaterialRow {
  id: string; code: string; name: string; unit: string; available: number; held: number; lots: number
  unitCost: number | null; value: number | null; reorderLevel: number | null; reorderQty: number | null; below: boolean; suggest: number
}
export interface ItemRow {
  id: string; code: string; name: string; itemType: string; unit: string
  ownShelf: number; customerShelf: number; held: number; wip: number; rework: number; finished: number; finishedHold: number
  price: number | null; value: number | null
  reorderLevel: number | null; reorderQty: number | null; below: boolean; suggest: number
}
export interface ScrapRow { id: string; code: string; name: string; kg: number; ratePerKg: number | null; value: number | null }

export const stockOverview = async () => {
  const [mats, itemLots, pieces, fg, scrap, rejected] = await Promise.all([
    db.execute(sql`
      select m.id::text as id, m.code, m.name, m.unit, m.unit_cost::float as "unitCost", m.reorder_level::float as "reorderLevel", m.reorder_qty::float as "reorderQty",
             coalesce(sum(l.qty_available) filter (where l.status = 'AVAILABLE'), 0)::float as available,
             coalesce(sum(l.qty_available) filter (where l.status = 'QUARANTINE'), 0)::float as held,
             count(l.id) filter (where l.qty_available > 0 and l.status in ('AVAILABLE', 'QUARANTINE'))::int as lots
      from materials m left join material_lots l on l.material_id = m.id
      where m.is_active
      group by m.id
      having coalesce(sum(l.qty_available) filter (where l.status in ('AVAILABLE', 'QUARANTINE')), 0) > 0 or m.reorder_level is not null
      order by m.code`) as unknown as Record<string, unknown>[],
    db.execute(sql`
      select i.id::text as id, i.code, i.name, i.item_type::text as "itemType", i.unit, i.bought_price_per_piece::float as price,
             i.reorder_level::float as "reorderLevel", i.reorder_qty::float as "reorderQty",
             coalesce(sum(l.qty_available) filter (where l.owner_type = 'OWN' and l.status = 'AVAILABLE'), 0)::float as "ownShelf",
             coalesce(sum(l.qty_available) filter (where l.owner_type = 'CUSTOMER' and l.status = 'AVAILABLE'), 0)::float as "customerShelf",
             coalesce(sum(l.qty_available) filter (where l.status = 'QUARANTINE'), 0)::float as held
      from items i left join item_lots l on l.item_id = i.id
      group by i.id
      having coalesce(sum(l.qty_available) filter (where l.status in ('AVAILABLE', 'QUARANTINE')), 0) > 0 or i.reorder_level is not null
      order by i.code`) as unknown as Record<string, unknown>[],
    db.execute(sql`
      select w.item_id::text as "itemId",
             count(*) filter (where pp.status = 'IN_PROCESS')::int as wip,
             count(*) filter (where pp.status = 'REWORK')::int as rework
      from production_pieces pp join production_lots pl on pl.id = pp.lot_id join work_orders w on w.id = pl.wo_id
      where w.status in ('RELEASED', 'IN_PROGRESS') and pp.status in ('IN_PROCESS', 'REWORK')
      group by w.item_id`) as unknown as { itemId: string; wip: number; rework: number }[],
    db.execute(sql`
      select fg.item_id::text as "itemId",
             coalesce(sum(fg.qty) filter (where fg.status = 'AVAILABLE'), 0)::float as available,
             coalesce(sum(fg.qty) filter (where fg.status = 'ON_HOLD'), 0)::float as hold
      from finished_goods fg where fg.status in ('AVAILABLE', 'ON_HOLD') group by fg.item_id`) as unknown as { itemId: string; available: number; hold: number }[],
    db.execute(sql`
      select t.id::text as id, t.code, t.name, t.rate_per_kg::float as "ratePerKg", coalesce(sum(l.qty_kg), 0)::float as kg
      from scrap_types t left join scrap_ledger l on l.scrap_type_id = t.id
      where t.is_active group by t.id order by t.name`) as unknown as Record<string, unknown>[],
    listRejected(),
  ])

  const wipBy = new Map(pieces.map((p) => [p.itemId, p]))
  const fgBy = new Map(fg.map((f) => [f.itemId, f]))
  const materials: MaterialRow[] = mats.map((m) => {
    const available = r3(num(m.available))
    const unitCost = m.unitCost === null ? null : num(m.unitCost)
    const level = m.reorderLevel === null ? null : num(m.reorderLevel)
    const qty = m.reorderQty === null ? null : num(m.reorderQty)
    return {
      id: String(m.id), code: String(m.code), name: String(m.name), unit: String(m.unit), available, held: r3(num(m.held)), lots: num(m.lots),
      unitCost, value: unitCost === null ? null : r2((available + num(m.held)) * unitCost), reorderLevel: level, reorderQty: qty,
      below: belowReorder(available, level), suggest: reorderSuggestion(available, level, qty),
    }
  })
  const items: ItemRow[] = itemLots.map((i) => {
    const w = wipBy.get(String(i.id))
    const f = fgBy.get(String(i.id))
    const ownShelf = r3(num(i.ownShelf))
    const finished = r3(num(f?.available))
    const price = i.price === null ? null : num(i.price)
    const level = i.reorderLevel === null ? null : num(i.reorderLevel)
    const qty = i.reorderQty === null ? null : num(i.reorderQty)
    const usable = ownShelf + finished
    return {
      id: String(i.id), code: String(i.code), name: String(i.name), itemType: String(i.itemType), unit: String(i.unit),
      ownShelf, customerShelf: r3(num(i.customerShelf)), held: r3(num(i.held)), wip: num(w?.wip), rework: num(w?.rework), finished, finishedHold: r3(num(f?.hold)),
      price, value: price === null ? null : r2((ownShelf + num(i.held)) * price), reorderLevel: level, reorderQty: qty,
      below: belowReorder(usable, level), suggest: reorderSuggestion(usable, level, qty),
    }
  })
  // Items that have only work in the shop or finished goods (nothing on the shelf) still belong on the list
  const known = new Set(items.map((i) => i.id))
  const extra = [...new Set([...wipBy.keys(), ...fgBy.keys()])].filter((id) => !known.has(id))
  if (extra.length) {
    const rows = await db.execute(sql`select id::text as id, code, name, item_type::text as "itemType", unit, bought_price_per_piece::float as price, reorder_level::float as "reorderLevel", reorder_qty::float as "reorderQty"
      from items where id in ${sql`(${sql.join(extra.map((id) => sql`${id}::uuid`), sql`, `)})`}`) as unknown as Record<string, unknown>[]
    for (const i of rows) {
      const w = wipBy.get(String(i.id)); const f = fgBy.get(String(i.id))
      const finished = r3(num(f?.available))
      const level = i.reorderLevel === null ? null : num(i.reorderLevel)
      const qty = i.reorderQty === null ? null : num(i.reorderQty)
      items.push({
        id: String(i.id), code: String(i.code), name: String(i.name), itemType: String(i.itemType), unit: String(i.unit),
        ownShelf: 0, customerShelf: 0, held: 0, wip: num(w?.wip), rework: num(w?.rework), finished, finishedHold: r3(num(f?.hold)),
        price: i.price === null ? null : num(i.price), value: null, reorderLevel: level, reorderQty: qty,
        below: belowReorder(finished, level), suggest: reorderSuggestion(finished, level, qty),
      })
    }
    items.sort((a, b) => a.code.localeCompare(b.code))
  }
  const scrapRows: ScrapRow[] = scrap.map((s) => {
    const kg = r3(num(s.kg)); const rate = s.ratePerKg === null ? null : num(s.ratePerKg)
    return { id: String(s.id), code: String(s.code), name: String(s.name), kg, ratePerKg: rate, value: rate === null ? null : r2(kg * rate) }
  })

  const sum = <T,>(list: T[], f: (t: T) => number) => list.reduce((s, t) => s + f(t), 0)
  const rejectedPcs = sum(rejected.filter((r) => r.kind === 'ITEM' || r.kind === 'BATCH'), (r) => r.pending)
  return {
    cards: {
      material: { kg: r3(sum(materials, (m) => (m.unit.toUpperCase().startsWith('KG') ? m.available : 0))), lots: sum(materials, (m) => m.lots), value: r2(sum(materials, (m) => m.value ?? 0)), unpriced: materials.filter((m) => m.available > 0 && m.unitCost === null).length },
      shelf: { own: r3(sum(items, (i) => i.ownShelf)), customer: r3(sum(items, (i) => i.customerShelf)), held: r3(sum(items, (i) => i.held)), value: r2(sum(items, (i) => i.value ?? 0)) },
      wip: sum(items, (i) => i.wip),
      rework: sum(items, (i) => i.rework),
      finished: { available: r3(sum(items, (i) => i.finished)), hold: r3(sum(items, (i) => i.finishedHold)) },
      rejected: { pieces: r3(rejectedPcs), lines: rejected.filter((r) => r.pending > 0 && r.kind !== 'OWN_BATCH').length },
      scrap: { kg: r3(sum(scrapRows, (s) => s.kg)), value: r2(sum(scrapRows, (s) => s.value ?? 0)) },
      below: items.filter((i) => i.below).length + materials.filter((m) => m.below).length,
    },
    totalValue: r2(sum(materials, (m) => m.value ?? 0) + sum(items, (i) => i.value ?? 0) + sum(scrapRows, (s) => s.value ?? 0)),
    materials, items, scrap: scrapRows,
  }
}
