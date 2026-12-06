import { Outlet } from 'react-router-dom'
import { Toaster } from '@/components/ui/toaster'
import { SessionManager } from '@/components/shared/SessionManager'
import { BrandSync } from '@/components/shared/BrandSync'
import { LoginTakeoverListener } from '@/components/shared/LoginTakeoverPrompt'

export function RootLayout() {
  return (
    <>
      <BrandSync />
      <SessionManager>
        <Outlet />
      </SessionManager>
      {/* Signed in as the same operator on another tablet: Allow / Deny here */}
      <LoginTakeoverListener />
      <Toaster />
    </>
  )
}
