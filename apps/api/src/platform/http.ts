import { HttpError } from './http-errors'

export function parseId(value: string, label = 'identyfikator'): number {
  const id = Number(value)
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'validation', `Nieprawidłowy ${label}`)
  return id
}

export function jsonError(error: HttpError): Response {
  return Response.json(error.toBody(), { status: error.status })
}
