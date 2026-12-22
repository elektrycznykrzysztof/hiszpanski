import type { AddLessonItemRequest, UpdateLessonItemRequest } from '@hiszpanski/shared'
import { inTransaction, type Tx } from '../../platform/db'
import { HttpError } from '../../platform/http-errors'
import { cancelUnusedJobs, linkReadyRecordings } from '../audio/audio-repository'
import { ensureCards } from '../import/import-commit'
import { normalizeForKey, normalizeSpeech } from '../import/text-normalize'
import { validatePair } from '../import/txt-parser'
import { dropEntryFromSessions, swapEntryInSessions } from '../sessions/session-sync'
import type { SessionDeps } from '../sessions/session-flow'
import { findLessonItem, type StoredLessonPair } from './lesson-repository'

/** Word saves also queue the word's recording; the worker talks to Azure later. */
export interface ItemDeps extends SessionDeps {
  recordings: {
    queueTypedWord(tx: Tx, entryId: number): Promise<void>
    wakeWorker(): void
  }
}

export interface ItemChange {
  item: StoredLessonPair
  restored: boolean
}

interface CleanPair {
  spanish: string
  polish: string
  spanishKey: string
  polishKey: string
}

/** Server-side validation: both sides required, extra spaces removed, accents and punctuation kept. */
export function cleanPair(spanish: string, polish: string): CleanPair {
  const s = normalizeForKey(spanish)
  const p = normalizeForKey(polish)
  const error = validatePair(s, p)
  if (error) throw new HttpError(422, 'validation', error)
  return { spanish: s, polish: p, spanishKey: s, polishKey: p }
}

const duplicate = (itemId: number) =>
  new HttpError(409, 'duplicate', 'Ta para jest już w tej lekcji', { itemId })

async function lockLesson(tx: Tx, lessonId: number): Promise<void> {
  await tx.$queryRaw`SELECT id FROM lessons WHERE id = ${lessonId} FOR UPDATE`
}

async function loadRow(tx: Tx, lessonId: number, itemId: number) {
  const row = await tx.lessonEntry.findUnique({ where: { id: itemId }, include: { entry: true } })
  // The item must belong to the lesson in the URL; anything else is treated as not found.
  if (!row || row.lessonId !== lessonId) throw new HttpError(404, 'not_found', 'Nie znaleziono tego słówka w lekcji')
  return row
}

async function reload(tx: Tx, itemId: number): Promise<StoredLessonPair> {
  return (await findLessonItem(tx, itemId)) as StoredLessonPair
}

async function findEntry(tx: Tx, pair: CleanPair) {
  return tx.vocabularyEntry.findUnique({ where: { spanishKey_polishKey: { spanishKey: pair.spanishKey, polishKey: pair.polishKey } } })
}

async function createEntry(tx: Tx, pair: CleanPair) {
  const entry = await tx.vocabularyEntry.create({
    data: { ...pair, speechText: normalizeSpeech(pair.spanish) },
  })
  await ensureCards(tx, [entry.id])
  return entry
}

async function hasActiveLink(tx: Tx, entryId: number): Promise<boolean> {
  return (await tx.lessonEntry.count({ where: { entryId, status: 'ACTIVE' } })) > 0
}

/**
 * „Dodaj słówko”: appends the pair to the lesson as a manual item. A pair known from another
 * lesson is linked with its history; a pair removed from this lesson earlier comes back with
 * its progress and recording. A word without a recording is queued for synthesis in the same
 * transaction, so saving never waits for Azure.
 */
export async function addLessonItem(deps: ItemDeps, lessonId: number, input: AddLessonItemRequest): Promise<ItemChange> {
  const change = await saveNewItem(deps, lessonId, input)
  deps.recordings.wakeWorker()
  return change
}

async function saveNewItem(deps: ItemDeps, lessonId: number, input: AddLessonItemRequest): Promise<ItemChange> {
  const pair = cleanPair(input.spanish, input.polish)
  return inTransaction(deps.db, async (tx) => {
    await lockLesson(tx, lessonId)
    const existing = await findEntry(tx, pair)
    const row = existing ? await tx.lessonEntry.findUnique({ where: { lessonId_entryId: { lessonId, entryId: existing.id } } }) : null
    if (row?.status === 'ACTIVE') {
      if (row.lastRequestId === input.requestId) return { item: await reload(tx, row.id), restored: false }
      throw duplicate(row.id)
    }
    if (row) {
      await tx.lessonEntry.update({
        where: { id: row.id },
        data: { status: 'ACTIVE', version: { increment: 1 }, lastRequestId: input.requestId },
      })
      await linkReadyRecordings(tx)
      await deps.recordings.queueTypedWord(tx, row.entryId)
      return { item: await reload(tx, row.id), restored: true }
    }
    const entry = existing ?? (await createEntry(tx, pair))
    await ensureCards(tx, [entry.id])
    const last = await tx.lessonEntry.aggregate({ where: { lessonId }, _max: { position: true } })
    const created = await tx.lessonEntry.create({
      data: { lessonId, entryId: entry.id, position: (last._max.position ?? 0) + 1, origin: 'MANUAL', lastRequestId: input.requestId },
    })
    await linkReadyRecordings(tx)
    await deps.recordings.queueTypedWord(tx, entry.id)
    return { item: await reload(tx, created.id), restored: false }
  })
}

/** Copies both directions' schedule so a corrected pair keeps the progress of the original. */
async function copyProgress(tx: Tx, fromEntryId: number, toEntryId: number): Promise<void> {
  const [from, to] = await Promise.all([
    tx.card.findMany({ where: { entryId: fromEntryId }, include: { reviewState: true } }),
    tx.card.findMany({ where: { entryId: toEntryId } }),
  ])
  for (const card of to) {
    const state = from.find((c) => c.direction === card.direction)?.reviewState
    if (!state) continue
    const { cardId: _ignored, ...progress } = state
    await tx.reviewState.update({ where: { cardId: card.id }, data: progress })
  }
}

/**
 * Picks the entry the edited item should use. The original stays untouched when other
 * lessons use it; an entry used only here is corrected in place, keeping its history.
 */
async function targetEntry(tx: Tx, row: { id: number; entryId: number; lessonId: number }, pair: CleanPair) {
  const existing = await findEntry(tx, pair)
  if (existing) return existing
  const usedElsewhere = await tx.lessonEntry.count({ where: { entryId: row.entryId, id: { not: row.id } } })
  if (usedElsewhere === 0) {
    const old = await tx.vocabularyEntry.findUniqueOrThrow({ where: { id: row.entryId } })
    const speechText = normalizeSpeech(pair.spanish)
    // A new speech text drops the old recording link; the old MP3 itself is kept.
    const audio = speechText === old.speechText ? {} : { audioAssetId: null }
    return tx.vocabularyEntry.update({ where: { id: row.entryId }, data: { ...pair, speechText, ...audio } })
  }
  const created = await createEntry(tx, pair)
  await copyProgress(tx, row.entryId, created.id)
  return created
}

/**
 * „Zapisz zmiany”: changes the pair only in this lesson. A new Spanish text of the user's own
 * word is recorded automatically; corrected book items wait for „Wygeneruj brakujące nagrania”.
 */
export async function updateLessonItem(
  deps: ItemDeps,
  lessonId: number,
  itemId: number,
  input: UpdateLessonItemRequest,
): Promise<ItemChange> {
  const change = await saveItemChange(deps, lessonId, itemId, input)
  deps.recordings.wakeWorker()
  return change
}

async function saveItemChange(
  deps: ItemDeps,
  lessonId: number,
  itemId: number,
  input: UpdateLessonItemRequest,
): Promise<ItemChange> {
  const pair = cleanPair(input.spanish, input.polish)
  return inTransaction(deps.db, async (tx) => {
    await lockLesson(tx, lessonId)
    const row = await loadRow(tx, lessonId, itemId)
    if (row.lastRequestId === input.requestId && row.version === input.expectedVersion + 1) {
      return { item: await reload(tx, row.id), restored: false }
    }
    if (row.status !== 'ACTIVE') throw new HttpError(404, 'not_found', 'To słówko zostało usunięte z lekcji')
    if (row.version !== input.expectedVersion) {
      throw new HttpError(409, 'conflict', 'Ktoś zapisał nowszą wersję tego słówka', { current: await reload(tx, row.id) })
    }
    const unchanged = row.entry.spanish === pair.spanish && row.entry.polish === pair.polish
    if (unchanged) return { item: await reload(tx, row.id), restored: false }
    const sameKeys = row.entry.spanishKey === pair.spanishKey && row.entry.polishKey === pair.polishKey
    const target = sameKeys ? row.entry : await targetEntry(tx, row, pair)
    if (target.id !== row.entryId) {
      const clash = await tx.lessonEntry.findUnique({ where: { lessonId_entryId: { lessonId, entryId: target.id } } })
      if (clash?.status === 'ACTIVE') throw duplicate(clash.id)
      if (clash) await tx.lessonEntry.delete({ where: { id: clash.id } }) // a removed copy merges into this item
    }
    await tx.lessonEntry.update({
      where: { id: row.id },
      data: { entryId: target.id, edited: true, version: { increment: 1 }, lastRequestId: input.requestId },
    })
    const inPlace = target.id === row.entryId
    if (!inPlace) await ensureCards(tx, [target.id])
    // Open questions show the corrected card as unanswered; an entry corrected in place is
    // used only here, so every session that asks about it gets the correction.
    const everywhere = inPlace || !(await hasActiveLink(tx, row.entryId))
    await swapEntryInSessions(tx, lessonId, row.entryId, target.id, everywhere)
    await linkReadyRecordings(tx)
    if (row.origin === 'MANUAL' && target.speechText !== row.entry.speechText) {
      await cancelUnusedJobs(tx) // a corrected typo that is still waiting is not worth paying for
      await deps.recordings.queueTypedWord(tx, target.id)
    }
    return { item: await reload(tx, row.id), restored: false }
  })
}

/** „Usuń z lekcji”: deactivates only this lesson's link; history, schedule and MP3 are kept. */
export async function removeLessonItem(deps: SessionDeps, lessonId: number, itemId: number): Promise<ItemChange> {
  return inTransaction(deps.db, async (tx) => {
    await lockLesson(tx, lessonId)
    const row = await loadRow(tx, lessonId, itemId)
    if (row.status === 'REMOVED') return { item: await reload(tx, row.id), restored: false }
    await tx.lessonEntry.update({ where: { id: row.id }, data: { status: 'REMOVED', version: { increment: 1 } } })
    const orphaned = !(await hasActiveLink(tx, row.entryId))
    await dropEntryFromSessions(tx, deps, lessonId, row.entryId, orphaned)
    return { item: await reload(tx, row.id), restored: false }
  })
}

/** „Cofnij”: brings a removed item back at its old position. */
export async function restoreLessonItem(deps: SessionDeps, lessonId: number, itemId: number): Promise<ItemChange> {
  return inTransaction(deps.db, async (tx) => {
    await lockLesson(tx, lessonId)
    const row = await loadRow(tx, lessonId, itemId)
    if (row.status === 'ACTIVE') return { item: await reload(tx, row.id), restored: false }
    await tx.lessonEntry.update({ where: { id: row.id }, data: { status: 'ACTIVE', version: { increment: 1 } } })
    return { item: await reload(tx, row.id), restored: true }
  })
}
