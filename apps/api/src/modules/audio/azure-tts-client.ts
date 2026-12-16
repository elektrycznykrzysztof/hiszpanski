import { looksLikeMp3 } from './mp3'

export interface SpeechSynthesizer {
  synthesize(ssml: string): Promise<Uint8Array>
}

export class SynthesisAuthError extends Error {}

export class SynthesisRetryableError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs: number | null,
  ) {
    super(message)
  }
}

/** Request rejected for a reason a retry cannot fix (bad SSML, invalid audio). */
export class SynthesisPermanentError extends Error {}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>

export interface AzureClientOptions {
  key: string
  region: string
  endpoint: string | null
  timeoutMs: number
  format: string
  fetch?: FetchLike
}

export const USER_AGENT = 'hiszpanski-learning-app/1.0'

export function azureEndpoint(region: string): string {
  return `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`
}

export function parseRetryAfter(value: string | null, now: number = Date.now()): number | null {
  if (!value) return null
  const seconds = Number(value)
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000)
  const date = Date.parse(value)
  return Number.isNaN(date) ? null : Math.max(0, date - now)
}

export function createAzureSynthesizer(options: AzureClientOptions): SpeechSynthesizer {
  const fetchFn = options.fetch ?? ((input, init) => fetch(input, init))
  const url = options.endpoint ?? azureEndpoint(options.region)
  return {
    async synthesize(ssml) {
      const response = await send(fetchFn, url, ssml, options)
      return readAudio(response)
    },
  }
}

async function send(fetchFn: FetchLike, url: string, ssml: string, options: AzureClientOptions): Promise<Response> {
  try {
    return await fetchFn(url, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': options.key,
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': options.format,
        'User-Agent': USER_AGENT,
      },
      body: ssml,
      signal: AbortSignal.timeout(options.timeoutMs),
    })
  } catch (error) {
    const reason = error instanceof Error ? error.name : 'unknown'
    throw new SynthesisRetryableError(`network error (${reason})`, null)
  }
}

async function readAudio(response: Response): Promise<Uint8Array> {
  if (response.status === 401 || response.status === 403) {
    throw new SynthesisAuthError(`Azure rejected credentials (HTTP ${response.status})`)
  }
  if (response.status === 429 || response.status >= 500) {
    throw new SynthesisRetryableError(`HTTP ${response.status}`, parseRetryAfter(response.headers.get('retry-after')))
  }
  if (!response.ok) throw new SynthesisPermanentError(`HTTP ${response.status}`)
  const bytes = await readBody(response)
  const type = response.headers.get('content-type') ?? ''
  if (!type.startsWith('audio/mpeg') || !looksLikeMp3(bytes)) {
    throw new SynthesisPermanentError('response is not valid MP3 audio')
  }
  return bytes
}

async function readBody(response: Response): Promise<Uint8Array> {
  try {
    return new Uint8Array(await response.arrayBuffer())
  } catch {
    throw new SynthesisRetryableError('incomplete response body', null)
  }
}
