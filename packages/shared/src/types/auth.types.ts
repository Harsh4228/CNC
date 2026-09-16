export enum Role {
  ADMIN = 'ADMIN',
  MANAGER = 'MANAGER',
  OPERATOR = 'OPERATOR',
  QUALITY = 'QUALITY',
  STORE_KEEPER = 'STORE_KEEPER',
  FINANCE = 'FINANCE',
  HR = 'HR',
  SAFETY = 'SAFETY',
  CUSTOMER = 'CUSTOMER',
}

export interface User {
  id: string
  email: string
  role: Role
  employeeId?: string
  isActive: boolean
}

export interface AuthPayload {
  userId: string
  email: string
  role: Role
}

export interface LoginRequest {
  email: string
  password: string
}

export interface LoginResponse {
  user: User
  accessToken: string
  refreshToken: string
}

export interface RefreshTokenRequest {
  refreshToken: string
}
