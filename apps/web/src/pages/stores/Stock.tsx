import { Link, useSearchParams } from 'react-router-dom'
import { PageHeader } from '@/components/shared/PageHeader'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { MaterialStock } from './MaterialStock'
import { ItemStockByItem } from './ItemStockByItem'
import { MaterialLotsTab } from './MaterialLotsTab'
import { ItemLotsTable } from './ItemStockTab'
import { RejectedStockTab } from './RejectedStockTab'

const TABS = ['items', 'item-lots', 'materials', 'lots', 'rejected'] as const
type Tab = (typeof TABS)[number]

/**
 * Stores → Stock: everything on the shelf in one place — materials (bar, consumables, spares), items (parts that came
 * in to be machined, with their owner: your own or the customer's) and the material lots behind the materials.
 * The tab is kept in the address (?tab=items, ?tab=lots); ?materialId= filters the lots tab.
 */
export default function Stock() {
  const [params, setParams] = useSearchParams()
  const tab: Tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as Tab) : 'items'

  const choose = (v: string) => {
    // the material filter belongs to the lots tab only
    const next = new URLSearchParams()
    if (v !== 'items') next.set('tab', v)
    setParams(next, { replace: true })
  }

  return (
    <div className="space-y-4">
      <Tabs value={tab} onValueChange={choose}>
      <PageHeader
        title="Stock"
        description="What is on the shelf, by item, lot and material"
        breadcrumbs={[{ label: 'Stores' }, { label: 'Stock' }]}
        tabs={<TabsList>
        <TabsTrigger value="items">Items</TabsTrigger>
        <TabsTrigger value="item-lots">Item lots</TabsTrigger>
        <TabsTrigger value="materials">Materials</TabsTrigger>
        <TabsTrigger value="lots">Material lots</TabsTrigger>
        <TabsTrigger value="rejected">Rejected</TabsTrigger>
        </TabsList>}
      />

        <TabsContent value="items" className="mt-4"><ItemStockByItem /></TabsContent>
        {/* Every lot of every item (customers' and own): search, owner filter, and Issue / Make batch / Hold / Return / Correct */}
        <TabsContent value="item-lots" className="mt-4"><ItemLotsTable /></TabsContent>
        <TabsContent value="materials" className="mt-4"><MaterialStock /></TabsContent>
        <TabsContent value="lots" className="mt-4"><MaterialLotsTab /></TabsContent>
        {/* Rejected at goods receipt, still with us (not stock): back to the customer / supplier from here */}
        <TabsContent value="rejected" className="mt-4">
          {/* Settled in Dispatch: goods that go back or out leave from there */}
          <p className="mb-3 rounded-md border bg-muted/40 px-3 py-2 text-sm">This is the list only. Sending rejected goods back, or keeping them as scrap, is done in <Link className="font-medium text-primary underline" to="/dispatch/rejects">Dispatch → Rejects &amp; Returns</Link>.</p>
          <RejectedStockTab readOnly />
        </TabsContent>
      </Tabs>
    </div>
  )
}
