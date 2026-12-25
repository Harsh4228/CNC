/** GET/POST /hr/attendance/me */
export interface MyAttendanceToday {
  employee: { id: string; code: string; name: string }; today: string
  state: 'none' | 'in' | 'done'; inTime: string | null; outTime: string | null; workedMin: number | null
}
// API calls: HR, attendance and salary. Import from '@/lib/api', not from this file.
import api from './client'

// ─── HR ───────────────────────────────────────────────────────────────────────

export const hrApi = {
  // Employees + logins (username = employee ID; HR sets the initial password, changed at first login)
  /** Roles for the Add Employee dropdown (static for now) */
  getRoles: () => api.get('/hr/roles').then((r) => r.data),
  getEmployees: (params?: Record<string, unknown>) =>
    api.get('/hr/employees', { params }).then((r) => r.data),
  getEmployee: (id: string) =>
    api.get(`/hr/employees/${id}`).then((r) => r.data),
  createEmployee: (data: unknown) =>
    api.post('/hr/employees', data).then((r) => r.data),
  /** Logins made in Admin → User Management that have no employee yet */
  getLoginsWithoutEmployee: () =>
    api.get('/hr/logins-without-employee').then((r) => r.data as { id: string; username: string | null; email: string | null; role: string }[]),
  /** The employee record for one of those logins (the login keeps working) */
  createEmployeeFromLogin: (data: unknown) =>
    api.post('/hr/employees/from-login', data).then((r) => r.data),
  updateEmployee: (id: string, data: unknown) =>
    api.put(`/hr/employees/${id}`, data).then((r) => r.data),
  /** Soft delete (hidden, login blocked, history kept) and restore */
  deleteEmployee: (id: string) => api.post(`/hr/employees/${id}/delete`, {}).then((r) => r.data),
  restoreEmployee: (id: string) => api.post(`/hr/employees/${id}/restore`, {}).then((r) => r.data),
  deactivateEmployee: (id: string) =>
    api.post(`/hr/employees/${id}/deactivate`).then((r) => r.data),
  /** Login for an employee added before logins were issued (username = their code) */
  createEmployeeLogin: (id: string, data: { role: string; password?: string; tabletPin?: string }) =>
    api.post(`/hr/employees/${id}/login`, data).then((r) => r.data),
  /** Forgot password: new initial password, changed at next login */
  setEmployeeTabletPin: (id: string, pin: string | null) =>
    api.post(`/hr/employees/${id}/tablet-pin`, { pin }).then((r) => r.data),
  setEmployeePassword: (id: string, password: string) =>
    api.post(`/hr/employees/${id}/set-password`, { password }).then((r) => r.data),
  getEmployeeCertifications: (id: string) =>
    api.get(`/hr/employees/${id}/certifications`).then((r) => r.data),
  addCertification: (id: string, data: unknown) =>
    api.post(`/hr/employees/${id}/certifications`, data).then((r) => r.data),
  deleteCertification: (employeeId: string, certId: string) =>
    api.delete(`/hr/employees/${employeeId}/certifications/${certId}`).then((r) => r.data),
  getEmployeeProductivity: (id: string) =>
    api.get(`/hr/employees/${id}/productivity`).then((r) => r.data),

  getProductivity: (params?: Record<string, unknown>) =>
    api.get('/hr/productivity', { params }).then((r) => r.data),

  getIncentives: (params?: Record<string, unknown>) =>
    api.get('/hr/incentives', { params }).then((r) => r.data),
  calculateIncentives: (data: unknown) =>
    api.post('/hr/incentives/calculate', data).then((r) => r.data),
  approveIncentive: (id: string) =>
    api.post(`/hr/incentives/${id}/approve`).then((r) => r.data),
  payIncentive: (id: string) =>
    api.post(`/hr/incentives/${id}/pay`).then((r) => r.data),

  getTrainingRecords: (params?: Record<string, unknown>) =>
    api.get('/hr/training', { params }).then((r) => r.data),
  getTrainingRecord: (id: string) =>
    api.get(`/hr/training/${id}`).then((r) => r.data),
  createTrainingRecord: (data: unknown) =>
    api.post('/hr/training', data).then((r) => r.data),
  updateTrainingRecord: (id: string, data: unknown) =>
    api.put(`/hr/training/${id}`, data).then((r) => r.data),
  deleteTrainingRecord: (id: string) =>
    api.delete(`/hr/training/${id}`).then((r) => r.data),
  getExpiringTraining: () =>
    api.get('/hr/training/expiring').then((r) => r.data),

  /** Attendance register of one plant day (marks + first / last tablet activity) */
  getAttendanceDay: (date: string) =>
    api.get('/hr/attendance', { params: { date } }).then((r) => r.data),
  /** Saves the changed rows of one day; status null removes a mark */
  saveAttendance: (data: { date: string; entries: AttendanceEntryInput[] }) =>
    api.put('/hr/attendance', data).then((r) => r.data),
  /** One person's marks for a month (the calendar view) */
  /** The signed-in person's day, and their own check-in / check-out (with the device location when shared) */
  getMyAttendance: (): Promise<MyAttendanceToday> => api.get('/hr/attendance/me').then((r) => r.data),
  checkInOut: (data: { kind: 'in' | 'out'; lat: number | null; lng: number | null; accuracy: number | null }): Promise<MyAttendanceToday> =>
    api.post('/hr/attendance/me', data).then((r) => r.data),
  getAttendanceEmployeeMonth: (employeeId: string, month: number, year: number) =>
    api.get('/hr/attendance/employee', { params: { employeeId, month, year } }).then((r) => r.data),
  getAttendanceSummary: (month: number, year: number) =>
    api.get('/hr/attendance/summary', { params: { month, year } }).then((r) => r.data),
  // Salary (pay data: hr.pii)
  getPaySettings: () => api.get('/hr/salary/pay').then((r) => r.data),
  savePay: (employeeId: string, data: unknown) => api.put(`/hr/salary/pay/${employeeId}`, data).then((r) => r.data),
  getSalaryRuns: () => api.get('/hr/salary/runs').then((r) => r.data),
  getSalaryRun: (id: string) => api.get(`/hr/salary/runs/${id}`).then((r) => r.data),
  calculateSalary: (month: number, year: number) => api.post('/hr/salary/runs', { month, year }).then((r) => r.data),
  updateSalaryLine: (runId: string, lineId: string, data: unknown) => api.put(`/hr/salary/runs/${runId}/lines/${lineId}`, data).then((r) => r.data),
  finalizeSalary: (runId: string) => api.post(`/hr/salary/runs/${runId}/finalize`, {}).then((r) => r.data),
  /** Attendance-machine export: preview (commit false) or save (commit true) */
  importAttendance: (file: File, opts: { commit: boolean; overwrite: boolean }) => {
    const form = new FormData()
    form.append('file', file)
    return api.post('/hr/attendance/import', form, { params: { commit: opts.commit, overwrite: opts.overwrite } }).then((r) => r.data)
  },
}

export type AttendanceStatus = 'PRESENT' | 'HALF_DAY' | 'ABSENT' | 'LEAVE' | 'WEEK_OFF' | 'HOLIDAY'
export interface AttendanceEntryInput {
  employeeId: string
  status: AttendanceStatus | null
  inTime?: string | null
  outTime?: string | null
  overtimeMin?: number
  notes?: string | null
  source?: 'MANUAL' | 'TABLET'
}
