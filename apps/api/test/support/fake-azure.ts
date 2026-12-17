import type { FetchLike } from '../../src/modules/audio/azure-tts-client'

/** Minimal byte sequence accepted as MP3 (ID3 header + padding). Never a real Azure call. */
export function fakeMp3(seed = 0): Uint8Array {
  const bytes = new Uint8Array(512)
  bytes.set([0x49, 0x44, 0x33, 0x04, 0x00])
  bytes[100] = seed % 256
  return bytes
}

export interface FakeAzureCall {
  url: string
  headers: Record<string, string>
  body: string
}

export type FakeReply = (init: RequestInit) => Response | Promise<Response>

export class FakeAzure {
  readonly calls: FakeAzureCall[] = []
  private replies: FakeReply[] = []

  /** Queue one-off replies; once empty, every call succeeds with a valid MP3. */
  enqueue(...replies: FakeReply[]): void {
    this.replies.push(...replies)
  }

  readonly fetch: FetchLike = async (url, init) => {
    const headers = Object.fromEntries(new Headers(init.headers).entries())
    this.calls.push({ url, headers, body: String(init.body) })
    const reply = this.replies.shift()
    if (reply) return reply(init)
    return new Response(fakeMp3(this.calls.length), { status: 200, headers: { 'Content-Type': 'audio/mpeg' } })
  }
}

/** Reply that never answers: the client's timeout aborts it (outcome unknown to the app). */
export const hangUntilAborted: FakeReply = (init) =>
  new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('timeout', 'TimeoutError'))))

/** Reply whose connection is refused before anything was sent. */
export const connectionRefused: FakeReply = () => {
  throw Object.assign(new Error('Unable to connect'), { code: 'ConnectionRefused' })
}

export const mp3Reply = (seed = 7): FakeReply => () =>
  new Response(fakeMp3(seed), { status: 200, headers: { 'Content-Type': 'audio/mpeg' } })
