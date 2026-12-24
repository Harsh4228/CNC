import { describe, expect, spyOn, test } from 'bun:test'
import type { Request, Response } from 'express'
import { AppError, errorHandler } from '../src/middleware/errorHandler'

const request = { method: 'GET', path: '/api/v1/platform/public/company' } as Request

function handle(err: Error) {
  let status = 200
  let body: unknown
  const response = {
    status(code: number) { status = code; return this },
    json(value: unknown) { body = value; return this },
  } as Response
  errorHandler(err, request, response, () => {})
  return { status, body }
}

describe('error logging', () => {
  test('logs expected application errors concisely without changing the response', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(handle(new AppError('Company code not found', 404, 'TENANT_UNKNOWN'))).toEqual({
        status: 404,
        body: { success: false, message: 'Company code not found', code: 'TENANT_UNKNOWN' },
      })
      expect(warn).toHaveBeenCalledWith('[WARN] GET /api/v1/platform/public/company: 404 TENANT_UNKNOWN')
      expect(error).not.toHaveBeenCalled()
      warn.mockClear()
      handle(new AppError('Bad request', 400))
      expect(warn).toHaveBeenCalledWith('[WARN] GET /api/v1/platform/public/company: 400')
    } finally {
      warn.mockRestore()
      error.mockRestore()
    }
  })

  test('retains details for application and unexpected server errors', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const applicationError = new AppError('Service unavailable', 503)
      const unexpectedError = new Error('Unexpected failure')
      expect(handle(applicationError).status).toBe(503)
      expect(handle(unexpectedError).status).toBe(500)
      expect(error).toHaveBeenCalledWith('[ERROR] GET /api/v1/platform/public/company:', applicationError)
      expect(error).toHaveBeenCalledWith('[ERROR] GET /api/v1/platform/public/company:', unexpectedError)
      expect(warn).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
      error.mockRestore()
    }
  })
})
