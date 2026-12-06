// API calls: Sign-in, sessions, MFA, roles & permissions. Import from '@/lib/api', not from this file.
import type { SessionResponse } from '@/lib/session'
import api, { type MfaChallenge, type MfaStatus, type MfaEnrolment } from './client'
import type { UserSession, PermissionGroup, RoleInfo } from '@/types'

// ─── Auth ─────────────────────────────────────────────────────────────────────

export const authApi = {
  /**
   * Username = employee ID (e.g. OPI323232); an email also works (customer portal / older accounts).
   * Starts a session (HttpOnly cookie) — hand the result to startSession() (lib/session.ts).
   */
  /** A session — or, when two-step sign-in is on, { mfaRequired, mfaToken } for loginMfa */
  login: (username: string, password: string, sharedDevice = false): Promise<SessionResponse | MfaChallenge> =>
    api.post('/auth/login', { username, password, sharedDevice }).then((r) => r.data),
  /** Second step: the code from the authenticator app (or a recovery code) */
  loginMfa: (mfaToken: string, code: string): Promise<SessionResponse> =>
    api.post('/auth/login/mfa', { mfaToken, code }, { 'axios-retry': { retries: 0 } } as object).then((r) => r.data),
  /** The user's own e-mail for password resets (empty = remove); needs the current password */
  setOwnEmail: (email: string, password: string): Promise<{ email: string | null }> =>
    api.post('/auth/me/email', { email, password }).then((r) => r.data),
  mfaStatus: (): Promise<MfaStatus> => api.get('/auth/mfa').then((r) => r.data),
  mfaSetup: (): Promise<MfaEnrolment> => api.post('/auth/mfa/setup', {}).then((r) => r.data),
  mfaEnable: (code: string): Promise<{ recoveryCodes: string[] }> => api.post('/auth/mfa/enable', { code }).then((r) => r.data),
  mfaDisable: (password: string): Promise<void> => api.post('/auth/mfa/disable', { password }).then(() => undefined),
  mfaRecoveryCodes: (password: string): Promise<{ recoveryCodes: string[] }> => api.post('/auth/mfa/recovery-codes', { password }).then((r) => r.data),
  me: () => api.get('/auth/me').then((r) => r.data),
  /** Signed-in devices of the current user (Profile) */
  sessions: (): Promise<UserSession[]> => api.get('/auth/sessions').then((r) => r.data),
  revokeSession: (id: string) => api.delete(`/auth/sessions/${id}`).then((r) => r.data),
  /** Keep only this device */
  revokeOtherSessions: () => api.post('/auth/sessions/revoke-others', {}).then((r) => r.data),
  /** Returns a fresh { accessToken, accessExpiresIn } for this session — other devices were signed out */
  changePassword: (currentPassword: string, newPassword: string) =>
    api.post('/auth/change-password', { currentPassword, newPassword }).then((r) => r.data),
  /** First login / after an HR reset: only the new password; returns a fresh { accessToken, accessExpiresIn } */
  setInitialPassword: (newPassword: string) =>
    api.post('/auth/set-initial-password', { newPassword }).then((r) => r.data),
  /** Forgot password: always answers the same (it never tells whether the login exists) */
  forgotPassword: (login: string): Promise<void> =>
    api.post('/auth/forgot-password', { login }).then(() => undefined),
  resetLinkValid: (token: string): Promise<boolean> =>
    api.get('/auth/reset-password', { params: { token } }).then((r) => !!(r.data as { valid: boolean }).valid),
  resetPassword: (token: string, newPassword: string) =>
    api.post('/auth/reset-password', { token, newPassword }).then((r) => r.data),
  tabletMachines: (): Promise<{ id: string; code: string; name: string; machineType: string; currentStatus: string }[]> =>
    api.get('/auth/tablet/machines').then((r) => r.data),
  tabletOperators: (): Promise<{ id: string; code: string; name: string; designation?: string }[]> =>
    api.get('/auth/tablet/operators').then((r) => r.data),
  tabletLogin: (machineId: string, machinePin: string, employeeId: string, operatorPin: string, takeoverId?: string): Promise<any> =>
    api.post('/auth/tablet/login', { machineId, machinePin, employeeId, operatorPin, takeoverId: takeoverId ?? null }).then((r) => r.data),
  /** Signed in on another screen: what that screen answered (PENDING · ALLOWED · DENIED · TIMED_OUT · EXPIRED) */
  takeoverStatus: (id: string): Promise<{ status: string }> => api.get(`/auth/tablet/takeover/${id}`).then((r) => r.data),
  /** The signed-in screen answers a sign-in elsewhere (allow signs this screen out) */
  answerTakeover: (id: string, allow: boolean): Promise<{ status: string }> => api.post(`/auth/takeover/${id}`, { allow }).then((r) => r.data),
}

// ─── Roles & Permissions (Admin → Roles & Permissions) ──────────────────────

export const accessApi = {
  /** Every permission, grouped by module */
  catalog: (): Promise<PermissionGroup[]> => api.get('/access/catalog').then((r) => r.data),
  roles: (): Promise<RoleInfo[]> => api.get('/access/roles').then((r) => r.data),
  createRole: (data: { code: string; name: string; idPrefix: string; description?: string | null; copyFrom?: string | null }): Promise<RoleInfo> =>
    api.post('/access/roles', data).then((r) => r.data),
  updateRole: (code: string, data: { name?: string; description?: string | null }): Promise<RoleInfo> =>
    api.put(`/access/roles/${code}`, data).then((r) => r.data),
  deleteRole: (code: string) => api.delete(`/access/roles/${code}`).then((r) => r.data),
  setPermissions: (code: string, permissions: string[]): Promise<RoleInfo> =>
    api.put(`/access/roles/${code}/permissions`, { permissions }).then((r) => r.data),
}
