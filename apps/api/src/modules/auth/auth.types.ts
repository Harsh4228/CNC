import type { EmployeeDetails } from '@/modules/hr/employeeAccounts'
import type { Role } from '@/db/schema'

export interface LoginInput {
  /** Username (employee ID) or email */
  login: string
  password: string
  /** Shop-floor PC / tablet several people use: short idle timeout */
  sharedDevice?: boolean
}

/** A login for an existing employee (Admin → User Management → New user) */
export interface CreateUserInput {
  employeeId?: string
  newEmployee?: EmployeeDetails
  /** The employee ID the new-user form showed (new person only) */
  employeeCode?: string
  role: Role
  email?: string
  /** Everyone but operators: initial password, changed at first sign-in */
  password?: string
  /** Operators: tablet PIN */
  tabletPin?: string
}

export interface UpdateUserInput {
  role?: Role
  employeeId?: string | null
  isActive?: boolean
  employee?: Partial<EmployeeDetails>
}

export interface ListUsersParams {
  page?: number
  pageSize?: number
  search?: string
  role?: Role
  isActive?: boolean
}
