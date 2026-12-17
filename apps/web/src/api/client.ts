import type { ApiErrorBody, ApiErrorCode } from '@hiszpanski/shared'

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: ApiErrorCode | 'network',
    readonly details?: unknown,
  ) {
    super(message)
  }

  get isNetwork(): boolean {
    return this.code === 'network'
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

async function toApiError(response: Response): Promise<ApiError> {
  try {
    const body = (await response.json()) as ApiErrorBody
    return new ApiError(body.error.message, response.status, body.error.code, body.error.details)
  } catch {
    return new ApiError(`Błąd serwera (${response.status})`, response.status, 'internal')
  }
}

export function createClient(fetchFn: FetchLike = (input, init) => fetch(input, init)) {
  async function send<T>(method: string, path: string, body?: unknown, raw?: BodyInit): Promise<T> {
    let response: Response
    try {
      response = await fetchFn(`/api${path}`, {
        method,
        headers: raw ? { 'Content-Type': 'application/octet-stream' } : body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
      })
    } catch {
      throw new ApiError('Brak połączenia z serwerem. Sprawdź sieć i spróbuj ponownie.', 0, 'network')
    }
    if (!response.ok) throw await toApiError(response)
    return (await response.json()) as T
  }

  return {
    get: <T>(path: string) => send<T>('GET', path),
    post: <T>(path: string, body?: unknown) => send<T>('POST', path, body ?? {}),
    put: <T>(path: string, body: unknown) => send<T>('PUT', path, body),
    delete: <T>(path: string, body: unknown) => send<T>('DELETE', path, body),
    upload: <T>(path: string, data: ArrayBuffer) => send<T>('POST', path, undefined, data),
  }
}

export type ApiClient = ReturnType<typeof createClient>
