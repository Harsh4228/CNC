import { PageHeader } from '@/components/shared/PageHeader'
import { RejectedStockTab } from '@/pages/stores/RejectedStockTab'

/**
 * Dispatch → Rejects & Returns. Everything rejected that is still with us, and where it goes: rejected at goods receipt
 * (back to the supplier, or kept as our scrap), the customer's own material (back to the customer on a return challan),
 * pieces of their material we spoilt (pay the customer back), and our own machining rejects (our scrap, booked by weight
 * when the batch completes). The same list is shown read-only in Stores → Stock → Rejected.
 */
export default function RejectsReturns() {
  return (
    <div className="space-y-4">
      <PageHeader
        title="Rejects & Returns"
        description="Rejected goods still with us: send back to the supplier or the customer, keep as our scrap, or pay the customer back"
        breadcrumbs={[{ label: 'Dispatch' }, { label: 'Rejects & Returns' }]}
      />
      <RejectedStockTab />
    </div>
  )
}
