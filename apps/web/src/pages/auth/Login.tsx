import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useNavigate } from 'react-router-dom'
import { Cpu, Eye, EyeOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { FormField } from '@/components/shared/FormField'
import { useAuthStore } from '@/stores/auth.store'
import { authApi } from '@/lib/api'
import { toast } from '@/components/ui/use-toast'

const schema = z.object({
  // Employee ID (e.g. OPI323232) — an email also works for older / office accounts
  username: z.string().trim().min(1, 'Username is required'),
  password: z.string().min(1, 'Password is required'),
})

type FormData = z.infer<typeof schema>

export default function Login() {
  const navigate = useNavigate()
  const { login } = useAuthStore()
  const [isLoading, setIsLoading] = useState(false)
  const [showPassword, setShowPassword] = useState(false)

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FormData>({ resolver: zodResolver(schema) })

  const onSubmit = async (data: FormData) => {
    setIsLoading(true)
    try {
      const response = await authApi.login(data.username, data.password)
      login(response.accessToken, response.refreshToken, response.user)

      // First login / after a reset by HR: the initial password must be replaced before anything else
      if (response.user.mustChangePassword) {
        navigate('/change-password')
        return
      }

      // Redirect based on role
      switch (response.user.role) {
        case 'OPERATOR':
          navigate('/shopfloor')
          break
        case 'CUSTOMER':
          navigate('/portal/orders')
          break
        default:
          navigate('/dashboard')
      }
    } catch (error: any) {
      toast({
        title: 'Login failed',
        description: error?.response?.data?.message || 'Invalid username or password.',
        variant: 'destructive',
      })
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <Card className="w-full max-w-md shadow-xl">
      <CardHeader className="text-center">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
          <Cpu className="h-8 w-8" />
        </div>
        <CardTitle className="text-2xl">CNC MES</CardTitle>
        <CardDescription>Manufacturing Execution System</CardDescription>
        <CardDescription className="mt-1">Sign in to your account</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <FormField label="Username" required error={errors.username?.message}>
            <Input
              placeholder="e.g. OPI323232"
              autoComplete="username"
              autoCapitalize="characters"
              {...register('username')}
            />
          </FormField>

          <FormField label="Password" required error={errors.password?.message}>
            <div className="relative">
              <Input
                type={showPassword ? 'text' : 'password'}
                placeholder="Enter password"
                autoComplete="current-password"
                className="pr-10"
                {...register('password')}
              />
              <button
                type="button"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                onClick={() => setShowPassword(!showPassword)}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </FormField>

          <Button type="submit" className="w-full" disabled={isLoading} size="lg">
            {isLoading ? 'Signing in...' : 'Sign In'}
          </Button>
        </form>

        <p className="mt-4 text-center text-xs text-muted-foreground">
          Your username and first password come from HR. Forgot your password? Ask HR to set a new one.
        </p>
      </CardContent>
    </Card>
  )
}
