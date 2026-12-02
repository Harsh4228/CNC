// The references of an item, the same everywhere: part code, customer part code, drawing no. with its revision.
// <ItemRefs item={…} /> — small labelled chips; itemRefsText(…) — one plain line for pickers and print.
import { cn } from '@/lib/utils'

export interface ItemRefSource {
  code?: string | null
  customerPartNo?: string | null
  drawingNo?: string | null
  drawingRev?: string | null
}

/** [label, value] of the references the item has, in the shop's order */
export const itemRefParts = (i: ItemRefSource | null | undefined): [string, string][] => {
  if (!i) return []
  const parts: [string, string][] = []
  if (i.code) parts.push(['Part', i.code])
  if (i.customerPartNo) parts.push(['Cust', i.customerPartNo])
  if (i.drawingNo) parts.push(['Drg', `${i.drawingNo}${i.drawingRev ? ` Rev ${i.drawingRev}` : ''}`])
  else if (i.drawingRev) parts.push(['Rev', i.drawingRev])
  return parts
}

/** "Part GJ0003 · Cust PI-1729 · Drg 2-060-089 Rev C.1" */
export const itemRefsText = (i: ItemRefSource | null | undefined) => itemRefParts(i).map(([l, v]) => `${l} ${v}`).join(' · ')

export function ItemRefs({ item, className, hideCode }: { item: ItemRefSource | null | undefined; className?: string; hideCode?: boolean }) {
  const parts = itemRefParts(item).filter(([l]) => !(hideCode && l === 'Part'))
  if (!parts.length) return null
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs', className)}>
      {parts.map(([l, v]) => (
        <span key={l} className="whitespace-nowrap">
          <span className="text-2xs font-bold uppercase text-muted-foreground">{l} </span>
          <b className="font-mono font-semibold">{v}</b>
        </span>
      ))}
    </span>
  )
}
