import { useSearchParams } from 'react-router-dom'
import { PageHeader } from '@/components/shared/PageHeader'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { MaterialLedger } from './MaterialLedger'
import { ItemLedgerTab } from './ItemLedgerTab'

const TABS = ['materials', 'items'] as const
type Tab = (typeof TABS)[number]

/**
 * Stores → Ledger: every movement of stock in one place — materials and items (with their owner and who did it).
 * The tab is kept in the address (?tab=items); ?materialId= still opens the materials tab filtered to one material.
 */
export default function Ledger() {
  const [params, setParams] = useSearchParams()
  const tab: Tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as Tab) : 'materials'

  const choose = (v: string) => {
    const next = new URLSearchParams(params)
    if (v === 'materials') next.delete('tab')
    else next.set('tab', v)
    setParams(next, { replace: true })
  }

  return (
    <div className="space-y-4">
      <Tabs value={tab} onValueChange={choose}>
      <PageHeader
        title="Ledger"
        description="Every stock movement: materials and items"
        breadcrumbs={[{ label: 'Stores' }, { label: 'Ledger' }]}
        tabs={<TabsList>
        <TabsTrigger value="materials">Materials</TabsTrigger>
        <TabsTrigger value="items">Items</TabsTrigger>
        </TabsList>}
      />

        <TabsContent value="materials" className="mt-4"><MaterialLedger /></TabsContent>
        <TabsContent value="items" className="mt-4"><ItemLedgerTab /></TabsContent>
      </Tabs>
    </div>
  )
}
