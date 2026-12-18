/**
 * Id that makes a save safe to repeat (double click, retry after a network error).
 * crypto.randomUUID needs a secure context, which a home server on plain HTTP is not.
 */
export function newRequestId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
