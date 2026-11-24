// A route element that loads its page on demand, inside the page's error boundary and loader.
import { Suspense, lazy } from 'react'
import { PageBoundary, PageLoader } from './RouteParts'

export function lp(factory: () => Promise<{ default: React.ComponentType }>) {
  const LazyComp = lazy(factory) as React.ComponentType
  return (
    <PageBoundary>
      <Suspense fallback={<PageLoader />}>
        <LazyComp />
      </Suspense>
    </PageBoundary>
  )
}
