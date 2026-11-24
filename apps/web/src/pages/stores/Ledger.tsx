import { useSearchParams } from 'react-router-dom'
import { PageHeader } from '@/components/shared/PageHeader'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { MaterialLedger } from './MaterialLedger'
import { ItemLedgerTab } from './ItemLedgerTab'
import { useT } from '@/lib/i18n'

const TABS = ['materials', 'items'] as const
type Tab = (typeof TABS)[number]

/**
 * Stores → Ledger: every movement of stock in one place — materials and items (with their owner and who did it).
 * The tab is kept in the address (?tab=items); ?materialId= still opens the materials tab filtered to one material.
 */
export default function Ledger() {
  const t = useT()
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
      <PageHeader
        title={t('Ledger')}
        description={t('Every stock movement: materials and items')}
        breadcrumbs={[{ label: t('Stores') }, { label: t('Ledger') }]}
      />
      <Tabs value={tab} onValueChange={choose}>
        <TabsList>
          <TabsTrigger value="materials">{t('Materials')}</TabsTrigger>
          <TabsTrigger value="items">{t('Items')}</TabsTrigger>
        </TabsList>
        <TabsContent value="materials" className="mt-4"><MaterialLedger /></TabsContent>
        <TabsContent value="items" className="mt-4"><ItemLedgerTab /></TabsContent>
      </Tabs>
    </div>
  )
}
