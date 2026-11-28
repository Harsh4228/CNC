// Where the small "+" beside a picker leads: the page that adds that kind of record, and the permission needed to use it.
// Pure data (no React) so it can be unit-tested against the real routes.

export type AddEntity =
  | 'vendor' | 'item' | 'customer' | 'machine' | 'material' | 'employee' | 'operation' | 'tool' | 'gauge' | 'salesOrder'

export interface AddTarget {
  /** The page that adds one */
  to: string
  /** Module key of usePermissions().canEdit — the "+" is hidden without it (the page would only say "no access") */
  module: string
  /** Shown in the tooltip: "Add new vendor" */
  label: string
  /** Lists whose react-query key contains this word are reloaded when the person comes back from the add page */
  queryStem: string
}

export const ADD_TARGETS: Record<AddEntity, AddTarget> = {
  vendor: { to: '/master/vendors/new', module: 'master/vendors', label: 'vendor', queryStem: 'vendor' },
  item: { to: '/master/items/new', module: 'master/items', label: 'item', queryStem: 'item' },
  // Customers are vendors (one list): a new customer is a new vendor
  customer: { to: '/master/vendors/new', module: 'master/vendors', label: 'customer', queryStem: 'customer' },
  machine: { to: '/master/machines/new', module: 'master/machines', label: 'machine', queryStem: 'machine' },
  material: { to: '/master/materials/new', module: 'master/materials', label: 'material', queryStem: 'material' },
  employee: { to: '/hr/employees/new', module: 'hr/employees', label: 'employee', queryStem: 'employee' },
  operation: { to: '/master/operations/new', module: 'master/operations', label: 'operation', queryStem: 'operation' },
  tool: { to: '/master/tools/new', module: 'master/tools', label: 'tool', queryStem: 'tool' },
  gauge: { to: '/master/gauges/new', module: 'master/gauges', label: 'gauge', queryStem: 'gauge' },
  salesOrder: { to: '/sales/orders/new', module: 'sales', label: 'sales order', queryStem: 'order' },
}
