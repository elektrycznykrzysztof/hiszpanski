import type { ApiErrorBody, ApiErrorCode } from '@hiszpanski/shared'

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message)
  }

  toBody(): ApiErrorBody {
    return { error: { code: this.code, message: this.message, ...(this.details === undefined ? {} : { details: this.details }) } }
  }
}

export const notFound = (message: string) => new HttpError(404, 'not_found', message)
export const conflict = (message: string, details?: unknown) => new HttpError(409, 'conflict', message, details)
export const badRequest = (message: string, details?: unknown) => new HttpError(400, 'validation', message, details)
