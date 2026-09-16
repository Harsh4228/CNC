export interface ApiResponse<T = unknown> {
  success: boolean
  data?: T
  message?: string
  errors?: unknown[]
}

export interface PaginatedResponse<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}

export interface SelectOption {
  value: string
  label: string
}
