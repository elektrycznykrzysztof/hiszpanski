export interface TtsConfig {
  provider: 'azure' | 'browser'
  azureKey: string | null
  azureRegion: string | null
  /** Override of the Azure endpoint; used only to point tests at a local mock. */
  azureEndpoint: string | null
  voice: string
  normalRate: string
  slowRate: string
  cacheEnabled: boolean
  storagePath: string
  browserFallback: boolean
  concurrency: number
  timeoutMs: number
  maxAttempts: number
}

export interface PushConfig {
  publicKey: string
  privateKey: string
  subject: string
}

export interface AppConfig {
  databaseUrl: string
  host: string
  port: number
  webDistPath: string | null
  basicAuth: { username: string; password: string } | null
  tts: TtsConfig
  push: PushConfig | null
}

type Env = Record<string, string | undefined>

function text(env: Env, name: string, fallback: string): string {
  const value = env[name]?.trim()
  return value ? value : fallback
}

function optional(env: Env, name: string): string | null {
  const value = env[name]?.trim()
  return value ? value : null
}

function integer(env: Env, name: string, fallback: number): number {
  const value = Number.parseInt(env[name] ?? '', 10)
  return Number.isFinite(value) && value > 0 ? value : fallback
}

function flag(env: Env, name: string, fallback: boolean): boolean {
  const value = env[name]?.trim().toLowerCase()
  if (value === undefined || value === '') return fallback
  return value === 'true' || value === '1' || value === 'yes'
}

function rate(env: Env, name: string, fallback: string): string {
  const value = text(env, name, fallback)
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 3) throw new Error(`${name} must be a positive number`)
  return value
}

export function loadTtsConfig(env: Env): TtsConfig {
  return {
    provider: text(env, 'TTS_PROVIDER', 'azure') === 'browser' ? 'browser' : 'azure',
    azureKey: optional(env, 'AZURE_SPEECH_KEY'),
    azureRegion: optional(env, 'AZURE_SPEECH_REGION'),
    azureEndpoint: optional(env, 'AZURE_TTS_ENDPOINT'),
    voice: text(env, 'TTS_SPANISH_VOICE', 'es-ES-AlvaroNeural'),
    normalRate: rate(env, 'TTS_NORMAL_RATE', '1.0'),
    slowRate: rate(env, 'TTS_SLOW_RATE', '0.85'),
    cacheEnabled: flag(env, 'TTS_CACHE_ENABLED', true),
    storagePath: text(env, 'TTS_STORAGE_PATH', '/data/audio'),
    browserFallback: text(env, 'TTS_FALLBACK', 'browser') === 'browser',
    concurrency: integer(env, 'TTS_CONCURRENCY', 2),
    timeoutMs: integer(env, 'TTS_TIMEOUT_MS', 15_000),
    maxAttempts: integer(env, 'TTS_MAX_ATTEMPTS', 5),
  }
}

function loadPushConfig(env: Env): PushConfig | null {
  const publicKey = optional(env, 'VAPID_PUBLIC_KEY')
  const privateKey = optional(env, 'VAPID_PRIVATE_KEY')
  if (!publicKey || !privateKey) return null
  return { publicKey, privateKey, subject: text(env, 'VAPID_SUBJECT', 'mailto:admin@localhost') }
}

function loadBasicAuth(env: Env): AppConfig['basicAuth'] {
  const username = optional(env, 'AUTH_USERNAME')
  const password = optional(env, 'AUTH_PASSWORD')
  return username && password ? { username, password } : null
}

export function loadConfig(env: Env = process.env): AppConfig {
  const databaseUrl = optional(env, 'DATABASE_URL')
  if (!databaseUrl) throw new Error('DATABASE_URL is required')
  return {
    databaseUrl,
    host: text(env, 'HOST', '0.0.0.0'),
    port: integer(env, 'PORT', 3000),
    webDistPath: optional(env, 'WEB_DIST_PATH'),
    basicAuth: loadBasicAuth(env),
    tts: loadTtsConfig(env),
    push: loadPushConfig(env),
  }
}
