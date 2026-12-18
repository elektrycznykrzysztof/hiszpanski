export type ApiErrorCode =
  | 'not_found'
  | 'validation'
  | 'conflict'
  | 'duplicate'
  | 'payload_too_large'
  | 'invalid_encoding'
  | 'import_invalid'
  | 'audio_unavailable'
  | 'internal'

export interface ApiErrorBody {
  error: {
    code: ApiErrorCode
    message: string
    details?: unknown
  }
}
