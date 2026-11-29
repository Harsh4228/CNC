// Master → Outside work: pick an item and decide which of its setups a vendor does now, at what price — beside what
// each setup costs in the shop. The item's routing and Piece Cost stay ideal (all in the shop).
import { useSearchParams } from 'react-router-dom'
import { PageHeader } from '@/components/shared/PageHeader'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { ItemOutsidePanel } from './ItemOutsidePanel'

export default function OutsideWork() {
  const [params, setParams] = useSearchParams()
  const itemId = params.get('item') ?? ''
  return (
    <div className="space-y-4">
      <PageHeader title="Outside work" description="Which setups of an item a vendor does now, and at what price — compared with doing them in your shop"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Outside work' }]} />
      <div className="max-w-md">
        <ItemCombobox value={itemId} placeholder="Choose the item…" onChange={(id) => setParams(id ? { item: id } : {}, { replace: true })} />
      </div>
      {itemId
        ? <ItemOutsidePanel key={itemId} itemId={itemId} />
        : <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">Choose an item to see its setups.</p>}
    </div>
  )
}
