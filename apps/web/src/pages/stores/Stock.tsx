import { useSearchParams } from 'react-router-dom'
import { PageHeader } from '@/components/shared/PageHeader'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { MaterialStock } from './MaterialStock'
import { ItemStockTab } from './ItemStockTab'
import { MaterialLotsTab } from './MaterialLotsTab'
import { useT } from '@/lib/i18n'

const TABS = ['materials', 'items', 'lots'] as const
type Tab = (typeof TABS)[number]

/**
 * Stores → Stock: everything on the shelf in one place — materials (bar, consumables, spares), items (parts that came
 * in to be machined, with their owner: your own or the customer's) and the material lots behind the materials.
 * The tab is kept in the address (?tab=items, ?tab=lots); ?materialId= filters the lots tab.
 */
export default function Stock() {
  const t = useT()
  const [params, setParams] = useSearchParams()
  const tab: Tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as Tab) : 'materials'

  const choose = (v: string) => {
    // the material filter belongs to the lots tab only
    const next = new URLSearchParams()
    if (v !== 'materials') next.set('tab', v)
    setParams(next, { replace: true })
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('Stock')}
        description={t('What is on the shelf: materials, items and material lots')}
        breadcrumbs={[{ label: t('Stores') }, { label: t('Stock') }]}
      />
      <Tabs value={tab} onValueChange={choose}>
        <TabsList>
          <TabsTrigger value="materials">{t('Materials')}</TabsTrigger>
          <TabsTrigger value="items">{t('Items')}</TabsTrigger>
          <TabsTrigger value="lots">{t('Material lots')}</TabsTrigger>
        </TabsList>
        <TabsContent value="materials" className="mt-4"><MaterialStock /></TabsContent>
        <TabsContent value="items" className="mt-4"><ItemStockTab /></TabsContent>
        <TabsContent value="lots" className="mt-4"><MaterialLotsTab /></TabsContent>
      </Tabs>
    </div>
  )
}
