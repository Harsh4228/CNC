import { Response } from 'express'
import type { TableCapabilities } from './tableQuery'

const tableData = (res: Response, data: unknown) =>
  res.locals.tableCapabilities && data && typeof data === 'object' && !Array.isArray(data)
    ? { ...data, tableCapabilities: res.locals.tableCapabilities }
    : data

const unsupportedTableQuery = (res: Response) => res.req?.query?.tableQuery !== undefined && !res.locals.tableCapabilities

export const success = (
  res: Response,
  data: unknown,
  message?: string,
  statusCode = 200
) =>
  unsupportedTableQuery(res) ? error(res, 'tableQuery is not supported by this endpoint', 422) : res.status(statusCode).json({
    success: true,
    data: tableData(res, data),
    message,
  })

export const error = (
  res: Response,
  message: string,
  statusCode = 400,
  errors?: unknown[]
) =>
  res.status(statusCode).json({
    success: false,
    message,
    errors,
  })

export const paginated = (
  res: Response,
  items: unknown[],
  total: number,
  page: number,
  pageSize: number,
  tableCapabilities?: TableCapabilities,
) =>
  unsupportedTableQuery(res) && !tableCapabilities ? error(res, 'tableQuery is not supported by this endpoint', 422) : res.status(200).json({
    success: true,
    data: {
      items,
      total,
      page,
      pageSize,
      limit: pageSize,          // alias so frontend can read data.limit
      totalPages: Math.ceil(total / pageSize),
      ...(tableCapabilities || res.locals.tableCapabilities ? { tableCapabilities: tableCapabilities ?? res.locals.tableCapabilities } : {}),
    },
  })
