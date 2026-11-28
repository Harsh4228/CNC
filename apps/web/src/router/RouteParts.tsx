// Small route components: page loader, per-page error boundary, old-address redirects.
import { Navigate, useLocation } from 'react-router-dom'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { ErrorBoundary } from '@/components/shared/ErrorBoundary'

export function PageLoader() {
  return (
    <MachineLoader label="Loading…" className="min-h-[calc(100dvh-10rem)]" />
  )
}

/**
 * The page's error boundary, cleared when the path changes: React keeps the same boundary instance when one
 * route's page replaces another's, so without this an error on one tab would stay on every other tab.
 */
export function PageBoundary({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation()
  return <ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary>
}

/** /stores/lots?materialId=… → Stock, Material lots tab, same filter */
export function LotsRedirect() {
  const { search } = useLocation()
  const materialId = new URLSearchParams(search).get('materialId')
  return <Navigate to={`/stores/stock?tab=lots${materialId ? `&materialId=${encodeURIComponent(materialId)}` : ''}`} replace />
}

/** Old customer addresses: customers and vendors are one list — /master/customers/<id> → /master/vendors/<id> */
export function CustomerRedirect() {
  const { pathname, search } = useLocation()
  return <Navigate to={`${pathname.replace(/^\/master\/customers/, '/master/vendors')}${search}`} replace />
}

/** Procurement → Vendors was a second list of the same vendors: its old addresses open Master → Vendors */
export function ProcurementVendorRedirect() {
  const { pathname } = useLocation()
  const m = pathname.match(/^\/procurement\/vendors\/([^/]+)\/edit/)
  const to = m ? `/master/vendors/${m[1]}?mode=edit` : pathname.endsWith('/new') ? '/master/vendors/new' : '/master/vendors'
  return <Navigate to={to} replace />
}
