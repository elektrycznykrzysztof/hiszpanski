import { IMPORT_LIMITS, type ImportCommitResult, type ImportLineError, type ImportPairInput } from '@hiszpanski/shared'
import type { Clock } from '../../platform/clock'
import { inTransaction, type Db, type Tx } from '../../platform/db'
import { HttpError } from '../../platform/http-errors'
import { enqueueRecordings } from '../audio/audio-jobs'
import type { AudioService } from '../audio/audio-service'
import { cleanText, normalizeForKey, pairKey } from './text-normalize'
import { validatePair } from './txt-parser'

interface CleanPair {
  lineNumber: number
  spanish: string
  polish: string
}

export interface CommitDeps {
  db: Db
  audio: AudioService
  clock: Clock
}

/** Server-side re-validation: the client preview is never trusted. */
export function validateSubmittedPairs(pairs: ImportPairInput[]): CleanPair[] {
  if (pairs.length === 0) throw new HttpError(422, 'import_invalid', 'Brak par do zapisania')
  if (pairs.length > IMPORT_LIMITS.maxPairs) {
    throw new HttpError(413, 'payload_too_large', `Import może zawierać najwyżej ${IMPORT_LIMITS.maxPairs} par`)
  }
  const cleaned = pairs.map((p) => ({ lineNumber: p.lineNumber, spanish: cleanText(p.spanish), polish: cleanText(p.polish) }))
  const errors: ImportLineError[] = cleaned
    .map((p) => ({ lineNumber: p.lineNumber, reason: validatePair(p.spanish, p.polish) }))
    .filter((e): e is ImportLineError => e.reason !== null)
  if (errors.length > 0) throw new HttpError(422, 'import_invalid', 'Import zawiera błędne wiersze', errors)
  return cleaned
}

function uniquePairs(pairs: CleanPair[]): CleanPair[] {
  const seen = new Set<string>()
  return pairs.filter((p) => {
    const key = pairKey(p.spanish, p.polish)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

async function lockLesson(tx: Tx, lessonId: number): Promise<void> {
  await tx.$queryRaw`SELECT id FROM lessons WHERE id = ${lessonId} FOR UPDATE`
}

async function upsertEntries(tx: Tx, pairs: CleanPair[]): Promise<Map<string, number>> {
  await tx.vocabularyEntry.createMany({
    data: pairs.map((p) => ({
      spanish: p.spanish,
      polish: p.polish,
      spanishKey: normalizeForKey(p.spanish),
      polishKey: normalizeForKey(p.polish),
    })),
    skipDuplicates: true,
  })
  const rows = await tx.vocabularyEntry.findMany({
    where: { spanishKey: { in: pairs.map((p) => normalizeForKey(p.spanish)) } },
    select: { id: true, spanishKey: true, polishKey: true },
  })
  return new Map(rows.map((row) => [pairKey(row.spanishKey, row.polishKey), row.id]))
}

async function linkEntries(tx: Tx, lessonId: number, entryIds: number[]): Promise<number[]> {
  const linked = await tx.lessonEntry.findMany({ where: { lessonId, entryId: { in: entryIds } }, select: { entryId: true } })
  const already = new Set(linked.map((l) => l.entryId))
  const fresh = entryIds.filter((id) => !already.has(id))
  const last = await tx.lessonEntry.aggregate({ where: { lessonId }, _max: { position: true } })
  const start = (last._max.position ?? 0) + 1
  await tx.lessonEntry.createMany({ data: fresh.map((entryId, i) => ({ lessonId, entryId, position: start + i })) })
  return fresh
}

async function ensureCards(tx: Tx, entryIds: number[]): Promise<void> {
  await tx.card.createMany({
    data: entryIds.flatMap((entryId) => [
      { entryId, direction: 'ES_PL' as const },
      { entryId, direction: 'PL_ES' as const },
    ]),
    skipDuplicates: true,
  })
  const cards = await tx.card.findMany({ where: { entryId: { in: entryIds } }, select: { id: true } })
  await tx.reviewState.createMany({ data: cards.map((c) => ({ cardId: c.id })), skipDuplicates: true })
}

async function countSharedEntries(tx: Tx, lessonId: number, entryIds: number[]): Promise<number> {
  const shared = await tx.lessonEntry.findMany({
    where: { entryId: { in: entryIds }, lessonId: { not: lessonId } },
    distinct: ['entryId'],
    select: { entryId: true },
  })
  return shared.length
}

/** Appends pairs to a lesson in one transaction; identical pairs are linked, never duplicated. */
export async function commitImport(deps: CommitDeps, lessonId: number, input: ImportPairInput[]): Promise<ImportCommitResult> {
  const pairs = uniquePairs(validateSubmittedPairs(input))
  const result = await inTransaction(deps.db, async (tx) => {
    await lockLesson(tx, lessonId)
    const ids = await upsertEntries(tx, pairs)
    const entryIds = pairs.map((p) => ids.get(pairKey(p.spanish, p.polish))).filter((id): id is number => id !== undefined)
    const fresh = await linkEntries(tx, lessonId, entryIds)
    await ensureCards(tx, fresh)
    const queued = deps.audio.synthesisEnabled
      ? await enqueueRecordings(tx, deps.audio.plan(pairs.map((p) => p.spanish)), deps.clock.now())
      : 0
    return {
      added: fresh.length,
      skippedDuplicates: input.length - fresh.length,
      linkedFromOtherLessons: await countSharedEntries(tx, lessonId, fresh),
      audioJobsQueued: queued,
    }
  })
  if (result.audioJobsQueued > 0) deps.audio.wakeWorker()
  return result
}
