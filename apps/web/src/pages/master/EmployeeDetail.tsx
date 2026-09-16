import { useParams, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, BookOpen, BarChart2 } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { masterApi, hrApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'

export default function EmployeeDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()

  const { data: employee } = useQuery({
    queryKey: ['employee', id],
    queryFn: () => masterApi.getEmployee(id!),
    enabled: !!id,
  })

  const { data: certsData } = useQuery({
    queryKey: ['employee-certs', id],
    queryFn: () => masterApi.getEmployeeCertifications(id!),
    enabled: !!id,
  })
  const certs: any[] = Array.isArray(certsData) ? certsData : (certsData as any)?.items ?? []

  const { data: productivityData } = useQuery({
    queryKey: ['employee-productivity', id],
    queryFn: () => masterApi.getEmployeeProductivity(id!),
    enabled: !!id,
  })
  const productivityRecords = (productivityData as any)?.jobCards ?? []
  const productivitySummary = (productivityData as any)?.summary

  const { data: trainingData } = useQuery({
    queryKey: ['employee-training', id],
    queryFn: () => hrApi.getTrainingRecords({ employeeId: id }),
    enabled: !!id,
  })
  const trainingRecords: any[] = Array.isArray(trainingData)
    ? trainingData
    : (trainingData as any)?.items ?? []

  const prodRows = (productivityRecords as any[])
  const totalGoodQty = productivitySummary?.totalGood ?? prodRows.reduce((s: number, r: any) => s + Number(r.goodQty ?? 0), 0)
  const totalRejectQty = productivitySummary?.totalReject ?? prodRows.reduce((s: number, r: any) => s + Number(r.rejectQty ?? 0), 0)
  const totalJobs = productivitySummary?.completed ?? prodRows.length
  const qualityRate = productivitySummary?.qualityRate
  const rejectionRate = qualityRate != null
    ? (100 - Number(qualityRate)).toFixed(1)
    : totalGoodQty + totalRejectQty > 0
      ? (((totalRejectQty / (totalGoodQty + totalRejectQty)) * 100).toFixed(1))
      : null

  return (
    <div className="space-y-6">
      <PageHeader
        title={employee?.name || ''}
        description={`${employee?.designation ?? ''} — ${employee?.department ?? ''}`}
        breadcrumbs={[
          { label: 'Master Data' },
          { label: 'Employees', href: '/master/employees' },
          { label: employee?.name || '' },
        ]}
        actions={
          <Button variant="outline" onClick={() => navigate('/master/employees')}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back
          </Button>
        }
      />

      <Tabs defaultValue="profile">
        <TabsList>
          <TabsTrigger value="profile">Profile</TabsTrigger>
          <TabsTrigger value="certifications">Certifications</TabsTrigger>
          <TabsTrigger value="productivity">Productivity</TabsTrigger>
          <TabsTrigger value="training">Training</TabsTrigger>
        </TabsList>

        {/* ── Profile ─────────────────────────────────────────── */}
        <TabsContent value="profile" className="mt-4">
          <div className="grid gap-4 md:grid-cols-2">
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
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b">
                          <th className="pb-2 text-left font-medium text-muted-foreground">Date</th>
                          <th className="pb-2 text-left font-medium text-muted-foreground">Job Card</th>
                          <th className="pb-2 text-right font-medium text-muted-foreground">Std. Time (min)</th>
                          <th className="pb-2 text-right font-medium text-muted-foreground">Actual Time (min)</th>
                          <th className="pb-2 text-right font-medium text-muted-foreground">Good Qty</th>
                          <th className="pb-2 text-right font-medium text-muted-foreground">Reject Qty</th>
                          <th className="pb-2 text-right font-medium text-muted-foreground">Efficiency</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {prodRows.map((row: any) => (
                          <tr key={row.id}>
                            <td className="py-2 text-muted-foreground">{formatDate(row.workDate)}</td>
                            <td className="py-2 font-mono text-xs">{row.jobCard?.jcNo ?? row.jobCardId}</td>
                            <td className="py-2 text-right">{row.standardTimeMin ?? '—'}</td>
                            <td className="py-2 text-right">{row.actualTimeMin ?? '—'}</td>
                            <td className="py-2 text-right">{row.goodQty}</td>
                            <td className="py-2 text-right text-destructive">{row.rejectQty}</td>
                            <td className="py-2 text-right font-medium">
                              {row.efficiencyPct ? `${Number(row.efficiencyPct).toFixed(1)}%` : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* ── Training ────────────────────────────────────────── */}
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
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="pb-2 text-left font-medium text-muted-foreground">Topic</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Type</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Conducted By</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Conducted On</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Valid Until</th>
                        <th className="pb-2 text-left font-medium text-muted-foreground">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {(trainingRecords as any[]).map((tr: any) => {
                        const isExpired = tr.validUntil && new Date(tr.validUntil) < new Date()
                        return (
                          <tr key={tr.id}>
                            <td className="py-2 font-medium">{tr.topic}</td>
                            <td className="py-2 text-muted-foreground">{tr.trainingType || '—'}</td>
                            <td className="py-2">{tr.conductedBy || '—'}</td>
                            <td className="py-2 text-muted-foreground">{formatDate(tr.conductedAt)}</td>
                            <td className="py-2 text-muted-foreground">{formatDate(tr.validUntil) || 'No expiry'}</td>
                            <td className="py-2">
                              {tr.validUntil ? (
                                <Badge variant={isExpired ? 'destructive' : 'outline'}>
                                  {isExpired ? 'Expired' : 'Valid'}
                                </Badge>
                              ) : (
                                <Badge variant="secondary">Permanent</Badge>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}
