import { TabletPinButton } from '@/components/shared/TabletPinButton'
import { DataTable } from '@/components/shared/DataTable'
import { useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { BookOpen, BarChart2, Edit, KeyRound, UserX, UserPlus } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { hrApi } from '@/lib/api'
import { EmployeePayCard } from '@/components/hr/EmployeePayCard'
import { AttendanceCalendar } from '@/components/hr/AttendanceCalendar'
import { formatDate } from '@/lib/utils'
import { useAuth } from '@/hooks/useAuth'
import { usePermissions } from '@/hooks/usePermissions'
import type { Employee } from '@/types'
import { CredentialsModal, useRoleOptions, usesPin, type Credentials } from './EmployeeForm'
import { apiMessage } from '@/lib/errors'

const errMsg = (e: unknown) => apiMessage(e)

export default function EmployeeDetail() {
  const { id = '' } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { user } = useAuth()
  const { canEdit } = usePermissions()
  const roles = useRoleOptions()
  // Admin, and roles that can manage users / employees / roles: only an Admin gives them or edits their accounts
  const isPrivilegedRole = (role?: string | null) => role === 'ADMIN' || !!roles.find((r) => r.role === role)?.privileged

  const { data: employee, isLoading } = useQuery<Employee>({
    queryKey: ['hr-employee', id],
    queryFn: () => hrApi.getEmployee(id),
    enabled: !!id,
  })

  // ── Login management (username = employee ID; HR sets initial passwords) ──
  const login = employee?.login ?? null
  const isAdmin = user?.role === 'ADMIN'
  // Only an Admin manages Admin / HR accounts (the API enforces the same)
  const mayManageLogin = canEdit('hr/employees') && (isAdmin || !login || !isPrivilegedRole(login.role))
  const isSelf = !!login && login.userId === user?.id
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [loginRole, setLoginRole] = useState('')
  const [confirmDeactivate, setConfirmDeactivate] = useState(false)
  const [credentials, setCredentials] = useState<Credentials | null>(null)
  // Operators sign in on the tablet with a PIN (never a password); a blocked login gets neither until activated
  const isOperator = login?.role === 'OPERATOR'
  const loginBlocked = !!login && !login.isActive
  const newIsOperator = usesPin(loginRole)

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['hr-employee', id] })
    qc.invalidateQueries({ queryKey: ['hr-employees'] })
    qc.invalidateQueries({ queryKey: ['employees'] })
  }

  // Forgot password → new initial password; or a first login for an employee that has none
  const passwordMutation = useMutation({
    mutationFn: () => login
      ? hrApi.setEmployeePassword(id, newPassword)
      : hrApi.createEmployeeLogin(id, newIsOperator ? { role: loginRole, tabletPin: newPassword } : { role: loginRole, password: newPassword }),
    onSuccess: (res: any) => {
      refresh()
      setPasswordOpen(false)
      setCredentials({
        name: employee?.name ?? '',
        username: login?.username ?? res?.login?.username ?? employee?.code ?? '',
        password: newPassword,
        pin: !login && newIsOperator,
      })
    },
    onError: (e: any) => toast({ title: 'Error', description: errMsg(e), variant: 'destructive' }),
  })

  const deactivateMutation = useMutation({
    mutationFn: () => hrApi.deactivateEmployee(id),
    onSuccess: () => { refresh(); setConfirmDeactivate(false); toast({ title: 'Employee deactivated', description: 'Their login is blocked.' }) },
    onError: (e: any) => { setConfirmDeactivate(false); toast({ title: 'Error', description: errMsg(e), variant: 'destructive' }) },
  })

  const openPassword = () => { setNewPassword(''); setLoginRole(''); setPasswordOpen(true) }
  const passwordValid = (!login && newIsOperator ? /^\d{4,6}$/.test(newPassword) : newPassword.length >= 8) && (!!login || !!loginRole)

  const { data: certsData } = useQuery({
    queryKey: ['employee-certs', id],
    queryFn: () => hrApi.getEmployeeCertifications(id),
    enabled: !!id,
  })
  const certs: any[] = Array.isArray(certsData) ? certsData : (certsData as any)?.items ?? []

  const { data: productivityData , error: tableReadError0, refetch: retryReadTable0 } = useQuery({
    queryKey: ['employee-productivity', id],
    queryFn: () => hrApi.getEmployeeProductivity(id),
    enabled: !!id,
  })
  const productivityRecords = (productivityData as any)?.jobCards ?? []
  const productivitySummary = (productivityData as any)?.summary

  const { data: trainingData , error: tableReadError1, refetch: retryReadTable1 } = useQuery({
    queryKey: ['employee-training', id],
    queryFn: () => hrApi.getTrainingRecords({ employeeId: id }),
    enabled: !!id,
  })
  const trainingRecords: any[] = Array.isArray(trainingData)
    ? trainingData
    : (trainingData as any)?.items ?? []

  const prodRows = (productivityRecords as any[])
  // Totals and rates are computed by the API
  const totalGoodQty = Number(productivitySummary?.totalGood ?? 0)
  const totalJobs = productivitySummary?.completed ?? 0
  const qualityRate = productivitySummary?.qualityRate ?? null
  const rejectionRate = productivitySummary?.rejectionRate ?? null

  if (isLoading) return <MachineLoader label="Loading employee..." />

  return (
    <div className="space-y-6">
      <Tabs defaultValue="profile">
      <PageHeader
        title={employee?.name || ''}
        description={[employee?.designation, employee?.department].filter(Boolean).join(' — ') || undefined}
        tabs={
          <TabsList>
            <TabsTrigger value="profile">Profile</TabsTrigger>
            <TabsTrigger value="certifications">Certifications</TabsTrigger>
            <TabsTrigger value="productivity">Productivity</TabsTrigger>
            <TabsTrigger value="training">Training</TabsTrigger>
            <TabsTrigger value="attendance">Attendance</TabsTrigger>
            <TabsTrigger value="salary">Salary</TabsTrigger>
          </TabsList>
        }
        breadcrumbs={[
          { label: 'HR' },
          { label: 'Employees', href: '/hr/employees' },
          { label: employee?.name || '' },
        ]}
        backHref="/hr/employees"
        actions={
          <div className="flex flex-wrap gap-2">
            {canEdit('hr/employees') && (
              <Button variant="outline" onClick={() => navigate(`/hr/employees/${id}/edit`)}>
                <Edit className="mr-2 h-4 w-4" />Edit
              </Button>
            )}
            {mayManageLogin && employee?.isActive && !loginBlocked && (
              <>
              {isOperator && <TabletPinButton what={(employee as { name?: string })?.name ?? 'operator'} save={(pin) => hrApi.setEmployeeTabletPin(id, pin)} onSaved={refresh} />}
              {!login
                ? <Button onClick={openPassword}><UserPlus className="mr-2 h-4 w-4" />Create Login</Button>
                : !isOperator && <Button onClick={openPassword}><KeyRound className="mr-2 h-4 w-4" />Set New Password</Button>}
              </>
            )}
            {mayManageLogin && employee?.isActive && !isSelf && (
              <Button variant="destructive" onClick={() => setConfirmDeactivate(true)}>
                <UserX className="mr-2 h-4 w-4" />Deactivate
              </Button>
            )}
          </div>
        }
      />


        {/* ── Profile ─────────────────────────────────────────── */}
        <TabsContent value="profile" className="mt-4">
          <div className="grid gap-4 md:grid-cols-2">
            <Card className="md:col-span-2">
              <CardHeader>
                <CardTitle>Login</CardTitle>
              </CardHeader>
              <CardContent>
                {login ? (
                  <div className="grid gap-3 text-sm sm:grid-cols-4">
                    <div>
                      <p className="text-muted-foreground">Username</p>
                      <p className="mt-1 font-mono text-base font-semibold">{login.username ?? '-'}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Role</p>
                      <p className="mt-1">{roles.find(r => r.role === login.role)?.label ?? login.role}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Login status</p>
                      <div className="mt-1">
                        {loginBlocked
                          ? <Badge variant="outline">Blocked</Badge>
                          : isOperator
                            ? (login.hasTabletPin ? <Badge variant="success">Active · PIN set</Badge> : <Badge variant="warning">No tablet PIN: cannot sign in</Badge>)
                            : login.mustChangePassword
                              ? <Badge variant="warning">Initial password — not changed yet</Badge>
                              : <Badge variant="success">Active</Badge>}
                      </div>
                    </div>
                    <div className="text-xs text-muted-foreground sm:self-end">
                      {loginBlocked
                        ? 'This login is blocked, so no password or PIN can be set. Activate it first: Admin → User Management → ⋯ → Activate.'
                        : isOperator
                          ? 'Operators never use a password: they sign in on the tablet with the machine PIN and their own PIN. Forgot the PIN? Use "Tablet PIN".'
                          : 'Forgot password? Use "Set New Password": the employee must change it at next login.'}
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    No login yet.{mayManageLogin ? ' Use "Create Login" — the username will be this employee ID.' : ''}
                  </p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Personal Information</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Code</span>
                  <span className="font-mono">{employee?.code}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Department</span>
                  <span>{employee?.department || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Designation</span>
                  <span>{employee?.designation || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Shift</span>
                  <span>{employee?.shift?.name || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Date of Joining</span>
                  <span>{formatDate(employee?.dateOfJoining)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Status</span>
                  <StatusBadge status={employee?.isActive ? 'ACTIVE' : 'INACTIVE'} />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Contact</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Phone</span>
                  <span>{employee?.phone || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Email</span>
                  <span>{employee?.email || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Aadhaar No.</span>
                  <span className="font-mono">{employee?.aadharNo ? '••••' + employee.aadharNo.slice(-4) : '-'}</span>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* ── Certifications ──────────────────────────────────── */}
        <TabsContent value="certifications" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Machine &amp; Operation Certifications</CardTitle>
            </CardHeader>
            <CardContent>
              {(certs as any[]).length === 0 ? (
                <p className="py-4 text-sm text-muted-foreground">No certifications on record for this employee.</p>
              ) : (
                <div className="space-y-2">
                  {(certs as any[]).map((cert: any) => {
                    const isExpired = cert.expiryDate && new Date(cert.expiryDate) < new Date()
                    return (
                      <div key={cert.id} className="flex items-center justify-between rounded-md border p-3">
                        <div>
                          <p className="font-medium">{cert.machine?.name ?? cert.operation?.name ?? 'General'}</p>
                          <p className="text-xs text-muted-foreground">
                            Certified: {formatDate(cert.certifiedAt)}
                          </p>
                          {cert.expiryDate && (
                            <p className="text-xs text-muted-foreground">
                              Expiry: {formatDate(cert.expiryDate)}
                            </p>
                          )}
                          {cert.notes && (
                            <p className="mt-1 text-xs text-muted-foreground">{cert.notes}</p>
                          )}
                        </div>
                        {cert.expiryDate ? (
                          <Badge variant={isExpired ? 'destructive' : 'outline'}>
                            {isExpired ? 'Expired' : 'Valid'}
                          </Badge>
                        ) : (
                          <Badge variant="secondary">No Expiry</Badge>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── Productivity ────────────────────────────────────── */}
        <TabsContent value="productivity" className="mt-4">
          <div className="space-y-4">
            {/* Summary stats */}
            {(prodRows.length > 0 || productivitySummary) && (
              <div className="grid gap-4 sm:grid-cols-4">
                <Card>
                  <CardContent className="pt-6">
                    <p className="text-sm text-muted-foreground">Jobs Completed</p>
                    <p className="mt-1 text-2xl font-bold">{totalJobs}</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-6">
                    <p className="text-sm text-muted-foreground">Good Pieces</p>
                    <p className="mt-1 text-2xl font-bold">{Number(totalGoodQty).toLocaleString()}</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-6">
                    <p className="text-sm text-muted-foreground">Quality Rate</p>
                    <p className="mt-1 text-2xl font-bold">
                      {qualityRate != null ? `${Number(qualityRate).toFixed(1)}%` : '—'}
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-6">
                    <p className="text-sm text-muted-foreground">Rejection Rate</p>
                    <p className={`mt-1 text-2xl font-bold ${Number(rejectionRate) > 5 ? 'text-destructive' : ''}`}>
                      {rejectionRate !== null ? `${rejectionRate}%` : '—'}
                    </p>
                  </CardContent>
                </Card>
              </div>
            )}

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <BarChart2 className="h-5 w-5" />
                  Productivity Log
                </CardTitle>
              </CardHeader>
              <CardContent>
                {prodRows.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
                    <BarChart2 className="mb-2 h-8 w-8 opacity-40" />
                    <p className="text-sm">No productivity records found for this employee.</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <DataTable<NonNullable<typeof prodRows>[number], unknown> error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-hr-employee-detail-detail-1" data={prodRows ?? []} columns={[
                        {
                            id: 'workDate', header: "Date", accessorFn: (row) => row?.workDate, meta: { filterType: 'date' }, cell: ({ row: tableRow }) => {
                                const row = tableRow.original;
                                return <div className="py-2 text-muted-foreground">{formatDate(row.workDate)}</div>;
                            }
                        },
                        {
                            id: 'jcNo', header: "Job Card", accessorFn: (row) => row?.jcNo, cell: ({ row: tableRow }) => {
                                const row = tableRow.original;
                                return <div className="py-2 font-mono text-xs">{row.jcNo}</div>;
                            }
                        },
                        {
                            id: 'standardTimeMin', header: "Std. Time (min)", accessorFn: (row) => row?.standardTimeMin, meta: { filterType: 'number' }, cell: ({ row: tableRow }) => {
                                const row = tableRow.original;
                                return <div className="py-2 text-right">{row.standardTimeMin ?? '—'}</div>;
                            }
                        },
                        {
                            id: 'actualTimeMin', header: "Actual Time (min)", accessorFn: (row) => row?.actualTimeMin, meta: { filterType: 'number' }, cell: ({ row: tableRow }) => {
                                const row = tableRow.original;
                                return <div className="py-2 text-right">{row.actualTimeMin ?? '—'}</div>;
                            }
                        },
                        {
                            id: 'goodQty', header: "Good Qty", accessorFn: (row) => row?.goodQty, meta: { filterType: 'number' }, cell: ({ row: tableRow }) => {
                                const row = tableRow.original;
                                return <div className="py-2 text-right">{row.goodQty}</div>;
                            }
                        },
                        {
                            id: 'rejectQty', header: "Reject Qty", accessorFn: (row) => row?.rejectQty, meta: { filterType: 'number' }, cell: ({ row: tableRow }) => {
                                const row = tableRow.original;
                                return <div className="py-2 text-right text-destructive">{row.rejectQty}</div>;
                            }
                        },
                        {
                            id: 'efficiencyPct', header: "Efficiency", accessorFn: (row) => `${Number(row?.efficiencyPct)?.toFixed(1)}%`, cell: ({ row: tableRow }) => {
                                const row = tableRow.original;
                                return <div className="py-2 text-right font-medium">{row.efficiencyPct ? `${Number(row.efficiencyPct).toFixed(1)}%` : '—'}</div>;
                            }
                        }
                    ]} />
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* ── Training ────────────────────────────────────────── */}
        <TabsContent value="attendance" className="mt-4">
          <AttendanceCalendar employeeId={id} fixed />
        </TabsContent>

        <TabsContent value="salary" className="mt-4">
          <EmployeePayCard employeeId={id} editable={canEdit('hr/employees')} />
        </TabsContent>

        <TabsContent value="training" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BookOpen className="h-5 w-5" />
                Training Records
              </CardTitle>
            </CardHeader>
            <CardContent>
              {(trainingRecords as any[]).length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
                  <BookOpen className="mb-2 h-8 w-8 opacity-40" />
                  <p className="text-sm">No training records found for this employee.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <DataTable<NonNullable<any[]>[number], unknown> error={tableReadError1 ? String(tableReadError1) : undefined} onRetry={() => { void retryReadTable1() }} tableId="pages-hr-employee-detail-detail-2" data={(trainingRecords as any[]) ?? []} columns={[
                      {
                          id: 'topic', header: "Topic", accessorFn: (tr) => tr?.topic, cell: ({ row }) => {
                              const tr = row.original;
                              return <div className="py-2 font-medium">{tr.topic}</div>;
                          }
                      },
                      {
                          id: 'trainingType', header: "Type", accessorFn: (tr) => tr?.trainingType, cell: ({ row }) => {
                              const tr = row.original;
                              return <div className="py-2 text-muted-foreground">{tr.trainingType || '—'}</div>;
                          }
                      },
                      {
                          id: 'conductedBy', header: "Conducted By", accessorFn: (tr) => tr?.conductedBy, cell: ({ row }) => {
                              const tr = row.original;
                              return <div className="py-2">{tr.conductedBy || '—'}</div>;
                          }
                      },
                      {
                          id: 'conductedAt', header: "Conducted On", accessorFn: (tr) => tr?.conductedAt, cell: ({ row }) => {
                              const tr = row.original;
                              return <div className="py-2 text-muted-foreground">{formatDate(tr.conductedAt)}</div>;
                          }
                      },
                      {
                          id: 'validUntil', header: "Valid Until", accessorFn: (tr) => tr?.validUntil, cell: ({ row }) => {
                              const tr = row.original;
                              return <div className="py-2 text-muted-foreground">{formatDate(tr.validUntil) || 'No expiry'}</div>;
                          }
                      },
                      {
                          id: 'validUntil5', header: "Status", accessorFn: (tr) => { const isExpired = tr?.validUntil && new Date(tr?.validUntil) < new Date(); return isExpired ? 'Expired' : 'Valid'; }, cell: ({ row }) => {
                              const tr = row.original;
                              const isExpired = tr.validUntil && new Date(tr.validUntil) < new Date();
                              return <div className="py-2">{tr.validUntil ? (<Badge variant={isExpired ? 'destructive' : 'outline'}>
                                                    {isExpired ? 'Expired' : 'Valid'}
                                                  </Badge>) : (<Badge variant="secondary">Permanent</Badge>)}</div>;
                          }
                      }
                  ]} />
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Forgot password (new initial password) / first login for an employee without one */}
      <Modal open={passwordOpen} onOpenChange={setPasswordOpen} size="sm"
        title={login ? 'Set New Password' : 'Create Login'}
        description={login
          ? `A new initial password for ${login.username ?? employee?.name}. They must change it at next login; their other sessions end now.`
          : `Username will be ${employee?.code}. The employee must change the password at first login.`}
        footer={<>
          <Button variant="outline" onClick={() => setPasswordOpen(false)}>Cancel</Button>
          <Button disabled={!passwordValid || passwordMutation.isPending} onClick={() => passwordMutation.mutate()}>
            {passwordMutation.isPending ? 'Saving…' : login ? 'Set Password' : 'Create Login'}
          </Button>
        </>}>
        <div className="space-y-4">
          {!login && (
            <FormField label="Role" required>
              <Select value={loginRole} onValueChange={setLoginRole}>
                <SelectTrigger><SelectValue placeholder="Select role…" /></SelectTrigger>
                <SelectContent>
                  {roles.filter(r => isAdmin || !r.privileged).map(r => <SelectItem key={r.role} value={r.role}>{r.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
          )}
          {!login && newIsOperator ? (
            <FormField label="Tablet PIN" required hint="Operators sign in on the tablet with this PIN; they never use a password."
              error={newPassword && !/^\d{4,6}$/.test(newPassword) ? '4 to 6 digits' : undefined}>
              <Input type="text" inputMode="numeric" maxLength={6} autoComplete="off" value={newPassword} onChange={e => setNewPassword(e.target.value.replace(/\D/g, ''))} placeholder="e.g. 4821" />
            </FormField>
          ) : (
            <FormField label={login ? 'New initial password' : 'Initial password'} required
              error={newPassword && newPassword.length < 8 ? 'At least 8 characters' : undefined}>
              <Input type="text" autoComplete="off" value={newPassword} onChange={e => setNewPassword(e.target.value)} placeholder="Min 8 characters" />
            </FormField>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmDeactivate}
        onOpenChange={setConfirmDeactivate}
        title="Deactivate Employee"
        description="The employee is marked inactive and their login is blocked (signed out everywhere). History stays."
        onConfirm={() => deactivateMutation.mutate()}
        isLoading={deactivateMutation.isPending}
        confirmLabel="Deactivate"
      />

      <CredentialsModal credentials={credentials} onClose={() => setCredentials(null)} />
    </div>
  )
}
