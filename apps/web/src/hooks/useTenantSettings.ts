import { useQuery } from '@tanstack/react-query'
import { adminApi } from '@/lib/api'

export interface TenantSettings {
  company_name?: string
  logo_url?: string
  currency?: string
  date_format?: string
  timezone?: string
  gst_number?: string
  address?: string
  city?: string
  pincode?: string
  phone?: string
  email?: string
}

export function useTenantSettings() {
  const { data } = useQuery<TenantSettings>({
    queryKey: ['tenant-settings'],
    queryFn: adminApi.getTenantSettings,
    staleTime: 5 * 60 * 1000, // cache 5 min
  })
  return data ?? {}
}
