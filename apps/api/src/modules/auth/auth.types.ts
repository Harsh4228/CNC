import type { Role } from '@/db/schema'

export interface LoginInput {
  /** Username (employee ID) or email */
  login: string
  password: string
  /** Shop-floor PC / tablet several people use: short idle timeout */
  sharedDevice?: boolean
}

export interface CreateUserInput {
  email: string
  password: string
  role: Role
  employeeId?: string | null
}

export interface UpdateUserInput {
  role?: Role
  employeeId?: string | null
  isActive?: boolean
}

export interface ListUsersParams {
  page?: number
  pageSize?: number
  search?: string
  role?: Role
  isActive?: boolean
}
