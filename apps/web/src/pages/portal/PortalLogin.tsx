import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Factory, LogIn } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Alert, AlertDescription } from '@/components/ui/alert'
import api from '@/lib/api'
import { useAuthStore } from '@/stores/auth.store'

const schema = z.object({
  customerCode: z.string().min(1, 'Customer code is required'),
  accessToken: z.string().min(6, 'Access token is required'),
})
type FormData = z.infer<typeof schema>

export default function PortalLogin() {
  const navigate = useNavigate()
  const login = useAuthStore((s) => s.login)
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
      // The portal token is a CUSTOMER access token bound to this customer server-side;
      // storing it in the auth store lets the API client send it as the Bearer token.
      login(token, '', user)
      sessionStorage.setItem('portal-customer', JSON.stringify(customer))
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
        <div className="flex items-center justify-center gap-2 mb-2">
          <Factory className="h-8 w-8 text-blue-600" />
          <h1 className="text-2xl font-bold text-slate-800">Customer Portal</h1>
        </div>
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
                {...register('customerCode')}
                className="uppercase"
              />
              {errors.customerCode && <p className="text-xs text-destructive">{errors.customerCode.message}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="accessToken">Access Token</Label>
              <Input
                id="accessToken"
                type="password"
                placeholder="Enter your access token"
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
        Don't have access? Contact your account manager.<br />
        This portal shows read-only order status and delivery information.
      </p>
    </div>
  )
}
