import { Outlet } from 'react-router-dom'
import { Toaster } from '@/components/ui/toaster'
import { SessionManager } from '@/components/shared/SessionManager'

export function RootLayout() {
  return (
    <>
      <SessionManager>
        <Outlet />
      </SessionManager>
      <Toaster />
    </>
  )
}
