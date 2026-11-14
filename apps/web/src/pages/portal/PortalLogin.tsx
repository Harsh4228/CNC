import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { LogIn } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Alert, AlertDescription } from '@/components/ui/alert'
import api from '@/lib/api'
import { startPortalSession } from '@/lib/session'
import { BrandLogo } from '@/components/shared/BrandLogo'
import { CompanyGate } from '@/components/shared/CompanyGate'
import { PasswordInput } from '@/components/auth/PasswordInput'

const schema = z.object({
  customerCode: z.string().min(1, 'Customer code is required'),
  accessToken: z.string().min(6, 'Access token is required'),
})
type FormData = z.infer<typeof schema>

export default function PortalLogin() {
  return (
    <CompanyGate subject="the customer portal">
      {() => <PortalSignIn />}
    </CompanyGate>
  )
}

function PortalSignIn() {
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const { register, handleSubmit, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
  })

  const onSubmit = async (data: FormData) => {
    setLoading(true)
    setError('')
    try {
      const res = await api.post('/portal/auth', data)
      const { token, customer, user } = res.data
      // The portal token is a CUSTOMER access token bound to this customer server-side (valid for the visit);
      // the API client sends it as the Bearer token
      startPortalSession(token, user, customer)
      navigate('/portal/orders')
    } catch (err: any) {
      setError(err.response?.data?.message || 'Invalid credentials. Please check your customer code and access token.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-100 to-slate-200 flex flex-col items-center justify-center p-4">
      <div className="mb-8 text-center">
        <BrandLogo className="mx-auto mb-4 h-16 max-w-[240px]" />
        <h1 className="mb-1 text-2xl font-bold text-slate-800">Customer Portal</h1>
        <p className="text-slate-500 text-sm">Track your orders in real-time</p>
      </div>

      <Card className="w-full max-w-sm shadow-lg">
        <CardHeader>
          <CardTitle className="text-lg">Sign In</CardTitle>
          <CardDescription>Enter your customer code and the access token provided by our team</CardDescription>
        </CardHeader>
        <form onSubmit={handleSubmit(onSubmit)}>
          <CardContent className="space-y-4">
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <div className="space-y-2">
              <Label htmlFor="customerCode">Customer Code</Label>
              <Input
                id="customerCode"
                placeholder="e.g., CUST001"
                autoComplete="username"
                spellCheck={false}
                aria-invalid={!!errors.customerCode}
                {...register('customerCode')}
                className="uppercase"
              />
              {errors.customerCode && <p className="text-xs text-destructive">{errors.customerCode.message}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="accessToken">Access Token</Label>
              <PasswordInput
                id="accessToken"
                noun="access token"
                autoComplete="current-password"
                placeholder="Enter your access token"
                aria-invalid={!!errors.accessToken}
                {...register('accessToken')}
              />
              {errors.accessToken && <p className="text-xs text-destructive">{errors.accessToken.message}</p>}
            </div>
          </CardContent>
          <CardFooter>
            <Button type="submit" className="w-full" disabled={loading}>
              <LogIn className="mr-2 h-4 w-4" />
              {loading ? 'Signing in...' : 'Sign In'}
            </Button>
          </CardFooter>
        </form>
      </Card>

      <p className="mt-6 text-xs text-slate-400 text-center">
        Lost your access token or never got one? Ask your account manager at the company that sent you this portal — they can issue a new one.<br />
        This portal shows read-only order status and delivery information.
      </p>
    </div>
  )
}
