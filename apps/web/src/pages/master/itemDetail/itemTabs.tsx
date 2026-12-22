/**
 * The tabs of the item page, as a list. Each tab is one entry: its name, who may see it, whether it keeps unsaved edits
 * while hidden, and what it shows. A new part of the item (a new module) adds one entry here — the item page itself
 * does not change. The order here is the order of the tab bar (same as the engineering flow: drawing → dimensions →
 * material → routing → NC programs).
 */
import type { ReactNode } from 'react'
import { ItemRoutingPanel } from '../ItemRoutingPanel'
import { ItemDrawingFiles } from '../ItemDrawingFiles'
import { ItemDimensionsPanel } from '../ItemDimensionsPanel'
import { ItemBomPanel } from '../ItemBomPanel'
import { ItemPieceCost } from '../ItemPieceCost'
import { ItemManufacturing } from './ItemManufacturing'
import { ItemNcPrograms, ItemPpapDocuments, ItemProductionHistory } from './ItemRecordTabs'

/** What a tab gets to draw itself */
export interface ItemTabContext {
  id: string
  /** The saved item as the API returns it (undefined while loading) */
  item: { code?: string } | undefined
  setTab: (tab: string) => void
  /** The Manufacturing workspace holds this editor inline: the tab then leaves out its own copy */
  inlineRouting: boolean
  inlineDims: boolean
  /** The Details tab is drawn by the page: its form is shared with the page's Save */
  details: ReactNode
}

export interface ItemTabDef {
  value: string
  label: string
  /** Permission needed to see the tab (omitted = everyone who can open the item) */
  permission?: string
  /** Stays mounted (hidden) while another tab is open, so unsaved edits survive switching tabs */
  keepMounted?: boolean
  render: (ctx: ItemTabContext) => ReactNode
}

export const ITEM_TABS: readonly ItemTabDef[] = [
  { value: 'details', label: 'Details', keepMounted: true, render: c => c.details },
  { value: 'make', label: 'Manufacturing', render: c => <ItemManufacturing itemId={c.id} itemCode={c.item?.code ?? 'ITEM'} onOpenTab={c.setTab} /> },
  { value: 'drawings', label: 'Drawings', render: c => <ItemDrawingFiles itemId={c.id} /> },
  { value: 'dimensions', label: 'Dimensions', keepMounted: true, render: c => (c.inlineDims ? null : <ItemDimensionsPanel itemId={c.id} onGoToDrawings={() => c.setTab('drawings')} />) },
  { value: 'bom', label: 'BOM', keepMounted: true, render: c => (c.item ? <ItemBomPanel item={c.item as never} /> : null) },
  { value: 'routing', label: 'Routing', keepMounted: true, render: c => (c.inlineRouting ? null : <ItemRoutingPanel itemId={c.id} itemCode={c.item?.code ?? 'ITEM'} />) },
  // Piece cost shows prices and rates: only for roles that may see costs
  { value: 'cost', label: 'Piece Cost', permission: 'costing.view', render: c => <ItemPieceCost itemId={c.id} onGoToTab={c.setTab} /> },
  { value: 'nc-programs', label: 'NC Programs', render: c => <ItemNcPrograms itemId={c.id} /> },
  { value: 'ppap', label: 'PPAP', render: c => <ItemPpapDocuments itemId={c.id} /> },
  { value: 'history', label: 'Production History', render: c => <ItemProductionHistory itemId={c.id} /> },
]

/** The tabs this person may see */
export const visibleItemTabs = (can: (permission: string) => boolean) => ITEM_TABS.filter(t => !t.permission || can(t.permission))
