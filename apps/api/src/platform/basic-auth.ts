import { timingSafeEqual } from 'node:crypto'

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** Optional HTTP Basic auth guard (enable with AUTH_USERNAME/AUTH_PASSWORD; use only over HTTPS). */
export function isAuthorized(header: string | null, expected: { username: string; password: string }): boolean {
  if (!header?.startsWith('Basic ')) return false
  const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8')
  const separator = decoded.indexOf(':')
  if (separator < 0) return false
  return safeEqual(decoded.slice(0, separator), expected.username) && safeEqual(decoded.slice(separator + 1), expected.password)
}

export function unauthorized(): Response {
  return new Response('Wymagane logowanie', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="Hiszpanski", charset="UTF-8"' } })
}
