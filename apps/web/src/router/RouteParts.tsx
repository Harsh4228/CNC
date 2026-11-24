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
