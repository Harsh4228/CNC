import { useNavigate } from 'react-router-dom'
import { ShieldX, ArrowLeft, Home } from 'lucide-react'
import { Button } from '@/components/ui/button'

export default function Forbidden() {
  const navigate = useNavigate()

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background p-6 text-center">
      <div className="space-y-6 max-w-md">
        <div className="flex justify-center">
          <div className="rounded-full bg-destructive/10 p-6">
            <ShieldX className="h-12 w-12 text-destructive" />
          </div>
        </div>
        <div>
          <h1 className="text-8xl font-extrabold text-destructive">403</h1>
          <h2 className="mt-2 text-2xl font-semibold">Access Denied</h2>
          <p className="mt-3 text-muted-foreground">
            You don't have permission to access this page. Contact your administrator
            if you believe this is a mistake.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row justify-center gap-3">
          <Button variant="outline" onClick={() => navigate(-1)}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            Go back
          </Button>
          <Button onClick={() => navigate('/')}>
            <Home className="mr-2 h-4 w-4" />
            Dashboard
          </Button>
        </div>
      </div>
    </div>
  )
}
