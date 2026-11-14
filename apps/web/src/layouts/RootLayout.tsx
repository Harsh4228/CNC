import { Outlet } from 'react-router-dom'
import { Toaster } from '@/components/ui/toaster'
import { SessionManager } from '@/components/shared/SessionManager'
import { BrandSync } from '@/components/shared/BrandSync'

export function RootLayout() {
  return (
    <>
      <BrandSync />
      <SessionManager>
        <Outlet />
      </SessionManager>
      <Toaster />
    </>
  )
}
