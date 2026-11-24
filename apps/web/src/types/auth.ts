// Types: Users, sessions, roles and the API envelope.

// ─── Auth & Users ────────────────────────────────────────────────────────────

/** Roles that ship with the app */
export type SystemRole =
  | 'ADMIN'
  | 'MANAGER'
  | 'OPERATOR'
  | 'QUALITY'
  | 'STORE_KEEPER'
  | 'FINANCE'
  | 'HR'
  | 'SAFETY'
  | 'CUSTOMER'

/** A built-in role or a custom one created in Admin → Roles & Permissions */
export type UserRole = SystemRole | (string & {})

export interface User {
  id: string
  /** Employee ID used to log in (e.g. OPI323232); null for email-only accounts (customer portal, older users) */
  username?: string | null
  email: string | null
  role: UserRole
  employeeId?: string
  /** Logged in with an initial password — must set their own before using the app */
  mustChangePassword?: boolean
  name?: string | null
  /** Optional photo (upload path), set in Admin → Users */
  photoUrl?: string | null
  /** User list only: the linked employee's code and the latest sign-in */
  employeeCode?: string | null
  lastLoginAt?: string | null
  /** Operators: whether a tablet PIN is set */
  hasTabletPin?: boolean
  isActive: boolean
  createdAt: string
  /** What this user's role may do (keys like 'sales.edit') — ADMIN gets every key */
  permissions?: string[]
  /** When two-step sign-in was switched on (null = off) */
  mfaEnabledAt?: string | null
  /** The company signed in to (sent with login / refresh / me) */
  company?: CompanyInfo
}

/** The signed-in company: its modules, plan limits and period (Super admin sets them) */
export interface CompanyInfo {
  code: string
  name: string
  plan: string
  modules: string[]
  maxUsers: number | null
  maxMachines: number | null
  /** Trial / paid period end (ISO); null = open-ended */
  accessEndsAt: string | null
  /** The period has ended: everything can be seen, nothing changed */
  readOnly: boolean
  /** Features switched off inside the company's modules (e.g. "sales.orders") */
  disabledFeatures?: string[]
  /** Web paths of those features: hidden from the menu, refused when opened */
  hiddenPaths?: string[]
}

/** Admin → Roles & Permissions */
export interface PermissionGroup {
  module: string
  label: string
  permissions: { key: string; label: string }[]
}

export interface RoleInfo {
  code: string
  name: string
  idPrefix: string
  description: string | null
  isSystem: boolean
  /** Customer portal role (not staff) */
  external: boolean
  /** ADMIN: every permission, cannot be edited */
  allPermissions: boolean
  /** Can manage users / employees / roles — only an Admin may assign or edit it */
  privileged: boolean
  permissions: string[]
  userCount: number
  updatedAt: string
}

/** A signed-in browser / device of the current user (Profile → Signed-in devices) */
export interface UserSession {
  id: string
  sharedDevice: boolean
  userAgent: string | null
  ip: string | null
  createdAt: string
  lastSeenAt: string
  expiresAt: string
  /** This browser */
  current: boolean
}

// ─── API ─────────────────────────────────────────────────────────────────────

export interface ApiResponse<T> {
  success: boolean
  data: T
  message?: string
}

export interface PaginatedResponse<T> {
  items: T[]
  total: number
  page: number
  limit: number
  totalPages: number
}

export interface PaginationParams {
  page?: number
  limit?: number
  search?: string
  sort?: string
  order?: 'asc' | 'desc'
}
