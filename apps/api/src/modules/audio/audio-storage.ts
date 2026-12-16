import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const KEY_PATTERN = /^[0-9a-f]{64}$/

/** MP3 files named <sha256>.mp3. Paths are derived from keys only, never from client input. */
export class AudioStorage {
  constructor(readonly directory: string) {}

  async init(): Promise<void> {
    await mkdir(this.directory, { recursive: true })
  }

  pathFor(key: string): string {
    if (!KEY_PATTERN.test(key)) throw new Error('Invalid recording key')
    return join(this.directory, `${key}.mp3`)
  }

  async size(key: string): Promise<number | null> {
    try {
      const info = await stat(this.pathFor(key))
      return info.isFile() && info.size > 0 ? info.size : null
    } catch {
      return null
    }
  }

  async exists(key: string): Promise<boolean> {
    return (await this.size(key)) !== null
  }

  /** Writes to a temporary file first so a crash never leaves a truncated <key>.mp3. */
  async write(key: string, bytes: Uint8Array): Promise<void> {
    const target = this.pathFor(key)
    const temporary = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`
    try {
      await writeFile(temporary, bytes)
      await rename(temporary, target)
    } catch (error) {
      await rm(temporary, { force: true })
      throw error
    }
  }

  async remove(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true })
  }
}
