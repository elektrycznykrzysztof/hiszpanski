import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TtsConfig } from '../../config'
import type { Clock } from '../../platform/clock'
import type { Db } from '../../platform/db'
import { normalizeSpeech } from '../import/text-normalize'
import { looksLikeMp3 } from './mp3'
import { checksumOf, legacyFileKey, recordingKey, recordingSpec } from './recording-spec'

interface Candidate {
  spanish: string
  speech_text: string
}

async function readLegacyFile(directory: string, key: string): Promise<Uint8Array | null> {
  try {
    const bytes = new Uint8Array(await readFile(join(directory, `${key}.mp3`)))
    return looksLikeMp3(bytes) ? bytes : null
  } catch {
    return null
  }
}

/**
 * Imports normal-speed MP3 files of the previous (file-based) version into the database.
 * Files are only read, never deleted or changed. No synthesis happens here.
 * Returns the number of recordings imported; call linkReadyRecordings afterwards.
 */
export async function importLegacyRecordings(db: Db, tts: TtsConfig, clock: Clock): Promise<number> {
  const candidates = await db.$queryRaw<Candidate[]>`
    SELECT DISTINCT v.spanish, v.speech_text FROM vocabulary_entries v
    WHERE v.audio_asset_id IS NULL AND v.needs_review = false
      AND NOT EXISTS (SELECT 1 FROM pronunciation_assets a WHERE a.text = v.speech_text AND a.status = 'READY')`
  let imported = 0
  for (const candidate of candidates) {
    // Old files were recorded from the Spanish column; only reuse them for an unchanged speech text.
    if (normalizeSpeech(candidate.spanish) !== candidate.speech_text) continue
    const bytes = await readLegacyFile(tts.legacyAudioPath, legacyFileKey(tts, candidate.spanish))
    if (!bytes) continue
    const spec = recordingSpec(tts, candidate.speech_text)
    const now = clock.now()
    const stored = await db.$executeRaw`
      INSERT INTO pronunciation_assets
        (key, text, provider, voice, rate, format, status, audio, byte_size, checksum, ready_at, next_attempt_at, created_at, updated_at)
      VALUES (${recordingKey(spec)}, ${spec.text}, ${spec.provider}, ${spec.voice}, ${spec.rate}, ${spec.format},
              'READY', ${Buffer.from(bytes)}, ${bytes.byteLength}, ${checksumOf(bytes)}, ${now}, ${now}, ${now}, ${now})
      ON CONFLICT (key) DO UPDATE
        SET status = 'READY', audio = EXCLUDED.audio, byte_size = EXCLUDED.byte_size, checksum = EXCLUDED.checksum,
            ready_at = EXCLUDED.ready_at, last_error = NULL, locked_until = NULL, updated_at = EXCLUDED.updated_at
        WHERE pronunciation_assets.status IN ('PENDING', 'FAILED', 'UNCERTAIN')`
    imported += stored
  }
  return imported
}
