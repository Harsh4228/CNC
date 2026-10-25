import { useSearchParams } from 'react-router-dom'
import { PageHeader } from '@/components/shared/PageHeader'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { MaterialStock } from './MaterialStock'
import { ItemStockTab } from './ItemStockTab'

const TABS = ['materials', 'items'] as const
type Tab = (typeof TABS)[number]

/**
 * Stores → Stock: everything on the shelf in one place — materials (bar, consumables, spares) and items (parts that came
 * in to be machined, with their owner: your own or the customer's). The tab is kept in the address (?tab=items).
 */
export default function Stock() {
  const [params, setParams] = useSearchParams()
  const tab: Tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as Tab) : 'materials'

  return (
    <div className="space-y-4">
      <PageHeader
        title="Stock"
        description="What is on the shelf: materials and items"
        breadcrumbs={[{ label: 'Stores' }, { label: 'Stock' }]}
      />
      <Tabs value={tab} onValueChange={(v) => setParams(v === 'materials' ? {} : { tab: v }, { replace: true })}>
        <TabsList>
          <TabsTrigger value="materials">Materials</TabsTrigger>
          <TabsTrigger value="items">Items</TabsTrigger>
        </TabsList>
        <TabsContent value="materials" className="mt-4"><MaterialStock /></TabsContent>
        <TabsContent value="items" className="mt-4"><ItemStockTab /></TabsContent>
      </Tabs>
    </div>
  )
}
