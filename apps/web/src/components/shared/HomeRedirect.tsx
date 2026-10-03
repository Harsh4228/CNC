import { Navigate } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { homePathFor } from '@/hooks/usePermissions'

/** "/" → the first screen the signed-in user's role may open (the dashboard for most). */
export function HomeRedirect() {
  const { user } = useAuth()
  return <Navigate to={homePathFor(user)} replace />
}
