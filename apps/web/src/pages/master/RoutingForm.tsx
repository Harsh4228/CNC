import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { ItemCombobox } from '@/components/shared/ItemCombobox'

/**
 * New routing. Each item has one routing: pick the item and its Routing tab opens
 * (the routing is created there on first open).
 */
export default function RoutingForm() {
  const navigate = useNavigate()
  const [pickedItemId, setPickedItemId] = useState('')

  return (
    <FormPage
      title="New Routing"
      description="Pick the item. Its routing opens in the item's Routing tab, where you add the operations."
      breadcrumbs={[{ label: 'Master Data' }, { label: 'Routings', href: '/master/routings' }, { label: 'New' }]}
      backTo="/master/routings"
      onSubmit={(e) => { e.preventDefault(); if (pickedItemId) navigate(`/master/items/${pickedItemId}?tab=routing`) }}
      submitLabel="Open Routing"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Item" required>
          <ItemCombobox value={pickedItemId} onChange={setPickedItemId} placeholder="Search item..." addNew />
        </FormField>
      </div>
    </FormPage>
  )
}
