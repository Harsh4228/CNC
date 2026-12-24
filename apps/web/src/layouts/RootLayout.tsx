import { Outlet } from 'react-router-dom'
import { Toaster } from '@/components/ui/toaster'
import { SessionManager } from '@/components/shared/SessionManager'
import { BrandSync } from '@/components/shared/BrandSync'
import { LoginTakeoverListener } from '@/components/shared/LoginTakeoverPrompt'
import { NewVersionBanner } from '@/components/shared/NewVersionBanner'
import { ConfirmHost } from '@/components/shared/ConfirmHost'

export function RootLayout() {
  return (
    <>
      <BrandSync />
      <SessionManager>
        <Outlet />
      </SessionManager>
      {/* Signed in as the same operator on another tablet: Allow / Deny here */}
      <LoginTakeoverListener />
      {/* After a deploy: open tabs / tablets are told to refresh */}
      <NewVersionBanner />
      {/* "Are you sure?" questions asked with confirmAction() */}
      <ConfirmHost />
      <Toaster />
    </>
  )
}
