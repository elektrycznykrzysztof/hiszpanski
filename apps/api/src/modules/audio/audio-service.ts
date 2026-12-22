import type { AudioStats, GenerateAudioResult, LessonAudioStatus, RecordingState } from '@hiszpanski/shared'
import type { AssetStatus } from '../../generated/prisma/enums'
import type { TtsConfig } from '../../config'
import type { Clock } from '../../platform/clock'
import type { Db, Tx } from '../../platform/db'
import { enqueueRecordings, linkReadyRecordings, queuePausedReason, resumeQueue, type PlannedRecording } from './audio-repository'
import { computeStats, type UtteranceRow } from './audio-stats'
import { importLegacyRecordings } from './legacy-audio'
import { describeAudioConfig, isSynthesisConfigured, recordingKey, recordingSpec } from './recording-spec'

export interface AudioServiceDeps {
  db: Db
  tts: TtsConfig
  clock: Clock
  /** Wakes the worker after the user approved generation. */
  onJobsQueued: () => void
}

/**
 * Which items of a lesson may be sent to Azure: every one (course lessons) or only words the
 * user typed in the „Słówka” form (own lessons; TXT imports are never synthesised).
 */
export type RecordingScope = 'all' | 'typed'

interface LinkRow {
  lesson_id: number
  speech_text: string
  needs_review: boolean
  linked_status: AssetStatus | null
}

export interface StoredRecording {
  audio: Uint8Array
  checksum: string
}

const STATE_BY_STATUS: Record<AssetStatus, RecordingState> = {
  PENDING: 'pending',
  PROCESSING: 'pending',
  READY: 'ready',
  FAILED: 'failed',
  UNCERTAIN: 'uncertain',
}

export class AudioService {
  constructor(private readonly deps: AudioServiceDeps) {}

  get synthesisEnabled(): boolean {
    return isSynthesisConfigured(this.deps.tts)
  }

  get config() {
    return describeAudioConfig(this.deps.tts)
  }

  pausedReason(): Promise<string | null> {
    return queuePausedReason(this.deps.db)
  }

  /** Pre-synthesis summary for each lesson and for all of them together (shared texts once). */
  async stats(
    lessonIds: number[],
    scope: RecordingScope = 'all',
  ): Promise<{ perLesson: Map<number, AudioStats>; total: AudioStats }> {
    const rows = await this.utteranceRows(lessonIds, scope)
    const perLesson = new Map<number, AudioStats>()
    for (const id of lessonIds) perLesson.set(id, computeStats(rows.filter((r) => r.lessonId === id)))
    return { perLesson, total: computeStats(rows) }
  }

  async lessonStatus(lessonId: number, scope: RecordingScope): Promise<LessonAudioStatus> {
    const { total } = await this.stats([lessonId])
    const generation = scope === 'all' ? total : (await this.stats([lessonId], scope)).total
    return {
      ...total,
      generation,
      mode: this.deps.tts.provider,
      synthesisAvailable: this.synthesisEnabled,
      generationAllowed: scope === 'all' || generation.pairs > 0,
      pausedReason: await this.pausedReason(),
    }
  }

  /** Recordings already ready for these texts (used by the TXT import preview). */
  async countReadyTexts(speechTexts: string[]): Promise<number> {
    const texts = [...new Set(speechTexts)]
    if (texts.length === 0) return 0
    const rows = await this.deps.db.pronunciationAsset.findMany({
      where: { text: { in: texts }, status: 'READY' },
      distinct: ['text'],
      select: { text: true },
    })
    return rows.length
  }

  /**
   * Queues the recording of a word the user has just typed, inside the transaction that saves
   * it. Saving the word is the approval. An existing recording or job in any state is left
   * alone, a paused queue stays paused, and without an Azure key nothing is queued.
   */
  async queueTypedWord(tx: Tx, entryId: number): Promise<void> {
    if (!this.synthesisEnabled) return
    const entry = await tx.vocabularyEntry.findUniqueOrThrow({
      where: { id: entryId },
      select: { speechText: true, needsReview: true, audioAssetId: true },
    })
    if (entry.audioAssetId !== null || entry.needsReview) return
    await enqueueRecordings(tx, this.plan([entry.speechText]), this.deps.clock.now())
  }

  /** Starts queued work right after the transaction that queued it was committed. */
  wakeWorker(): void {
    this.deps.onJobsQueued()
  }

  /**
   * The user approved the cost: reuse whatever already exists (database, old MP3 files), then
   * queue each missing text once. READY and in-progress recordings are never queued again;
   * UNCERTAIN ones need retryUncertain.
   */
  async generateMissing(lessonIds: number[], scope: RecordingScope = 'all'): Promise<GenerateAudioResult> {
    const { db, tts, clock } = this.deps
    await resumeQueue(db)
    const reused = (await importLegacyRecordings(db, tts, clock)) + (await linkReadyRecordings(db))
    const planned = this.plan(await this.missingTexts(lessonIds, scope))
    const keys = planned.map((p) => p.key)
    const now = clock.now()
    await db.pronunciationAsset.updateMany({
      where: { key: { in: keys }, status: 'FAILED' },
      data: { status: 'PENDING', attempts: 0, nextAttemptAt: now, lastError: null, requestSentAt: null },
    })
    await enqueueRecordings(db, planned, now)
    this.deps.onJobsQueued()
    const queued = await db.pronunciationAsset.count({ where: { key: { in: keys }, status: { in: ['PENDING', 'PROCESSING'] } } })
    return { queued, reused }
  }

  /** Explicit retry of "do sprawdzenia" recordings after the user accepted a possible repeat cost. */
  async retryUncertain(lessonIds: number[], scope: RecordingScope = 'all'): Promise<GenerateAudioResult> {
    const { db, clock } = this.deps
    await resumeQueue(db)
    const keys = this.plan(await this.missingTexts(lessonIds, scope)).map((p) => p.key)
    const result = await db.pronunciationAsset.updateMany({
      where: { key: { in: keys }, status: 'UNCERTAIN' },
      data: { status: 'PENDING', attempts: 0, nextAttemptAt: clock.now(), lastError: null, requestSentAt: null },
    })
    this.deps.onJobsQueued()
    return { queued: result.count, reused: 0 }
  }

  /** Stored MP3 of an entry, or its state. Never synthesizes and never needs Azure. */
  async entryRecording(entryId: number): Promise<StoredRecording | RecordingState | null> {
    const entry = await this.deps.db.vocabularyEntry.findUnique({
      where: { id: entryId },
      select: { speechText: true, needsReview: true, audioAsset: { select: { status: true, audio: true, checksum: true } } },
    })
    if (!entry) return null
    const asset = entry.audioAsset
    if (asset?.status === 'READY' && asset.audio && asset.checksum) return { audio: asset.audio, checksum: asset.checksum }
    if (entry.needsReview) return 'review'
    const key = recordingKey(recordingSpec(this.deps.tts, entry.speechText))
    const job = await this.deps.db.pronunciationAsset.findUnique({ where: { key }, select: { status: true } })
    return job ? STATE_BY_STATUS[job.status] : 'missing'
  }

  /** Recording state of each entry ("Brak nagrania" = missing). Never synthesizes. */
  async recordingStates(entryIds: number[]): Promise<Map<number, RecordingState>> {
    const entries = await this.deps.db.vocabularyEntry.findMany({
      where: { id: { in: entryIds } },
      select: { id: true, speechText: true, needsReview: true, audioAsset: { select: { status: true } } },
    })
    const keyOf = (text: string) => recordingKey(recordingSpec(this.deps.tts, text))
    const unready = entries.filter((e) => e.audioAsset?.status !== 'READY' && !e.needsReview)
    const jobs = await this.deps.db.pronunciationAsset.findMany({
      where: { key: { in: unready.map((e) => keyOf(e.speechText)) } },
      select: { key: true, status: true },
    })
    const jobState = new Map(jobs.map((j) => [j.key, STATE_BY_STATUS[j.status]]))
    return new Map(
      entries.map((e): [number, RecordingState] => {
        if (e.audioAsset?.status === 'READY') return [e.id, 'ready']
        if (e.needsReview) return [e.id, 'review']
        return [e.id, jobState.get(keyOf(e.speechText)) ?? 'missing']
      }),
    )
  }

  private plan(texts: string[]): PlannedRecording[] {
    return [...new Set(texts)].map((text) => {
      const spec = recordingSpec(this.deps.tts, text)
      return { key: recordingKey(spec), spec }
    })
  }

  private async missingTexts(lessonIds: number[], scope: RecordingScope): Promise<string[]> {
    const rows = await this.linkRows(lessonIds, scope)
    return rows.filter((r) => !r.needs_review && r.linked_status !== 'READY').map((r) => r.speech_text)
  }

  private linkRows(lessonIds: number[], scope: RecordingScope): Promise<LinkRow[]> {
    if (lessonIds.length === 0) return Promise.resolve([])
    return this.deps.db.$queryRaw<LinkRow[]>`
      SELECT le.lesson_id, v.speech_text, v.needs_review, a.status AS linked_status
      FROM lesson_entries le
      JOIN vocabulary_entries v ON v.id = le.entry_id
      LEFT JOIN pronunciation_assets a ON a.id = v.audio_asset_id
      WHERE le.lesson_id = ANY(${lessonIds}::int[]) AND le.status = 'ACTIVE'
        -- Only saves from the „Słówka” form carry a request id; file imports do not.
        AND (${scope === 'all'}::boolean OR le.last_request_id IS NOT NULL)`
  }

  private async utteranceRows(lessonIds: number[], scope: RecordingScope): Promise<UtteranceRow[]> {
    const rows = await this.linkRows(lessonIds, scope)
    const unready = rows.filter((r) => !r.needs_review && r.linked_status !== 'READY')
    const planned = this.plan(unready.map((r) => r.speech_text))
    const jobs = await this.deps.db.pronunciationAsset.findMany({
      where: { key: { in: planned.map((p) => p.key) } },
      select: { text: true, status: true },
    })
    const jobState = new Map(jobs.map((j) => [j.text, STATE_BY_STATUS[j.status]]))
    return rows.map((r) => ({
      lessonId: r.lesson_id,
      speechText: r.speech_text,
      needsReview: r.needs_review,
      state: r.linked_status === 'READY' ? 'ready' : (jobState.get(r.speech_text) ?? 'missing'),
    }))
  }
}
