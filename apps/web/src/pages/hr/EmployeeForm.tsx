import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { Copy } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { hrApi } from '@/lib/api'
import type { RoleOption } from '@/types'

/** Only an Admin may create / change Admin and HR accounts (the API enforces the same). */

const mobile = z.string().trim().min(1, 'Mobile number is required')
  .refine(v => /^(\+91|0)?[6-9]\d{9}$/.test(v.replace(/[\s-]/g, '')), 'Enter a valid 10-digit mobile number')

export const baseSchema = z.object({
  name: z.string().trim().min(1, 'Name is required'),
  phone: mobile,
  role: z.string().min(1, 'Pick a role'),
  password: z.string(),
  department: z.string().optional(),
  designation: z.string().optional(),
  shiftId: z.string().optional(),
  dateOfJoining: z.string().optional(),
  email: z.string().trim().email('Invalid email').or(z.literal('')).optional(),
  aadharNo: z.string().trim().regex(/^(\d{4} ?\d{4} ?\d{4})?$/, 'Aadhaar must be 12 digits').optional(),
  bankAccount: z.string().optional(),
  ifsc: z.string().trim().toUpperCase().regex(/^([A-Z]{4}0[A-Z0-9]{6})?$/, 'Invalid IFSC').optional(),
})
// New employee: the initial password is required; editing never touches the password (use "Set new password")
export const createSchema = baseSchema.refine(d => d.password.length >= 8, { message: 'At least 8 characters', path: ['password'] })

export type EmployeeFormData = z.infer<typeof baseSchema>

export const blankEmployee: EmployeeFormData = {
  name: '', phone: '', role: '', password: '', department: '', designation: '', shiftId: '',
  dateOfJoining: '', email: '', aadharNo: '', bankAccount: '', ifsc: '',
}

/** Roles for the dropdown — static list from the API for now (GET /hr/roles). */
export function useRoleOptions() {
  const { data = [] } = useQuery<RoleOption[]>({ queryKey: ['hr-roles'], queryFn: hrApi.getRoles, staleTime: Infinity })
  return data
}

/** Shown once after creating an employee / login or setting a new password, so HR can hand the details over. */
export function CredentialsModal({ credentials, onClose }: {
  credentials: { name: string; username: string; password: string } | null
  onClose: () => void
}) {
  const copy = () => {
    if (!credentials) return
    navigator.clipboard?.writeText(`Username: ${credentials.username}\nPassword: ${credentials.password}`)
      .then(() => toast({ title: 'Copied' }))
      .catch(() => toast({ title: 'Copy failed — note the details down', variant: 'destructive' }))
  }
  return (
    <Modal open={!!credentials} onOpenChange={(v) => { if (!v) onClose() }} title="Login details" size="sm"
      description="Give these to the employee. They must set their own password at first login. The password is not shown again."
      footer={<>
        <Button variant="outline" onClick={copy}><Copy className="mr-2 h-4 w-4" />Copy</Button>
        <Button onClick={onClose}>Done</Button>
      </>}>
      {credentials && (
        <div className="space-y-3 rounded-md border bg-muted/40 p-4 text-sm">
          <div className="flex justify-between"><span className="text-muted-foreground">Employee</span><span className="font-medium">{credentials.name}</span></div>
          <div className="flex justify-between"><span className="text-muted-foreground">Username</span><span className="font-mono text-base font-bold">{credentials.username}</span></div>
          <div className="flex justify-between"><span className="text-muted-foreground">Initial password</span><span className="font-mono text-base">{credentials.password}</span></div>
        </div>
      )}
    </Modal>
  )
}

/** Blank strings → omitted, so optional fields are left empty (the API validates the rest). */
export const cleanEmployeePayload = (d: EmployeeFormData, { withPassword }: { withPassword: boolean }) => {
  const { password, role, ...fields } = d
  const payload: Record<string, unknown> = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v === '' ? null : v]))
  if (role) payload.role = role
  if (withPassword) payload.password = password
  return payload
}
