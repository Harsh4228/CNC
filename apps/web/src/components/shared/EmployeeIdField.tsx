import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'

interface Api {
  next: (role: string) => Promise<{ code: string }>
  check: (code: string) => Promise<{ available: boolean; message: string | null }>
}

/**
 * Employee ID / username for a new person: filled in from the role, but it can be typed over by hand. The ID is
 * checked while typing (3–20 letters, digits, - or _; used by no employee and no login). `onChange` gets the ID and
 * whether it is usable, so the form can hold back saving.
 */
export function EmployeeIdField({ role, api, onChange }: { role: string; api: Api; onChange: (code: string, ok: boolean) => void }) {
  const [code, setCode] = useState('')
  const [fresh, setFresh] = useState(0)
  const [debounced, setDebounced] = useState('')

  // A suggestion from the role (again with "New ID", or when the role changes)
  const suggestion = useQuery({
    queryKey: ['employee-id-suggestion', role, fresh], queryFn: () => api.next(role),
    enabled: !!role, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false, retry: false,
  })
  useEffect(() => { if (suggestion.data?.code) setCode(suggestion.data.code) }, [suggestion.data])

  useEffect(() => {
    const t = setTimeout(() => setDebounced(code), 350)
    return () => clearTimeout(t)
  }, [code])
  const check = useQuery({
    queryKey: ['employee-id-check', debounced], queryFn: () => api.check(debounced),
    enabled: debounced.length > 0, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false, retry: false,
  })
  const settled = debounced === code && !check.isFetching && !!check.data
  const ok = settled && check.data!.available
  useEffect(() => { onChange(code, ok) }, [code, ok]) // eslint-disable-line react-hooks/exhaustive-deps

  const error = settled && !check.data!.available ? check.data!.message ?? 'Not usable' : code.length === 0 && !suggestion.isFetching ? 'Enter an employee ID' : undefined
  return (
    <FormField label="Employee ID / username" required error={error}
      hint={ok ? 'Free — also the sign-in name' : 'Made from the role; type your own if you want. It is also the sign-in name and must be unique.'}>
      <div className="flex gap-2">
        <Input aria-label="Employee ID / username" className="font-mono uppercase" maxLength={20} value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))} />
        <Button type="button" variant="outline" onClick={() => setFresh((n) => n + 1)} disabled={suggestion.isFetching}>New ID</Button>
      </div>
    </FormField>
  )
}
