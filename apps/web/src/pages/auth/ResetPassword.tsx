import { useSearchParams } from 'react-router-dom'
import { ResetPasswordForm } from '@/components/auth/ResetPasswordForm'
import { authApi } from '@/lib/api'

/** Staff "Set a new password" from the e-mailed link (?token=…, and ?company=… unless on the company's subdomain). */
export default function ResetPassword() {
  const [params] = useSearchParams()
  return (
    <div className="flex min-h-screen w-full items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-xl border bg-card p-6 shadow-sm">
        <ResetPasswordForm
          token={params.get('token') ?? ''}
          checkToken={authApi.resetLinkValid}
          submit={authApi.resetPassword}
          signInPath="/login"
          forgotPath="/forgot-password"
        />
      </div>
    </div>
  )
}
