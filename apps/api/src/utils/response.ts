import { Response } from 'express'

export const success = (
  res: Response,
  data: unknown,
  message?: string,
  statusCode = 200
) => {
  return res.status(statusCode).json({
    success: true,
    data,
    message,
  })
}

export const error = (
  res: Response,
  message: string,
  statusCode = 400,
  errors?: unknown[]
) => {
  return res.status(statusCode).json({
    success: false,
    message,
    errors,
  })
}

export const paginated = (
  res: Response,
  items: unknown[],
  total: number,
  page: number,
  pageSize: number
) => {
  return res.status(200).json({
    success: true,
    data: {
      items,
      total,
      page,
      pageSize,
      limit: pageSize,          // alias so frontend can read data.limit
      totalPages: Math.ceil(total / pageSize),
    },
  })
}
