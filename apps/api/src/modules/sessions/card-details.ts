import type { Direction } from '@hiszpanski/shared'
import type { Db, Tx } from '../../platform/db'

export interface CardDetails {
  cardId: number
  entryId: number
  direction: Direction
  spanish: string
  polish: string
  spanishKey: string
  polishKey: string
  lessonNumbers: number[]
}

export async function loadCardDetails(db: Db | Tx, cardIds: number[]): Promise<Map<number, CardDetails>> {
  const cards = await db.card.findMany({
    where: { id: { in: cardIds } },
    include: { entry: { include: { lessons: { where: { status: 'ACTIVE' }, include: { lesson: { select: { number: true } } } } } } },
  })
  return new Map(
    cards.map((card) => [
      card.id,
      {
        cardId: card.id,
        entryId: card.entryId,
        direction: card.direction,
        spanish: card.entry.spanish,
        polish: card.entry.polish,
        spanishKey: card.entry.spanishKey,
        polishKey: card.entry.polishKey,
        lessonNumbers: card.entry.lessons.map((l) => l.lesson.number).sort((a, b) => a - b),
      },
    ]),
  )
}

export function promptOf(card: CardDetails): string {
  return card.direction === 'ES_PL' ? card.spanish : card.polish
}

export function expectedAnswerOf(card: CardDetails): string {
  return card.direction === 'ES_PL' ? card.polish : card.spanish
}

/** Other answers stored for an identical question (same prompt text in the same direction). */
export async function acceptedVariants(db: Db | Tx, card: CardDetails): Promise<string[]> {
  if (card.direction === 'ES_PL') {
    const rows = await db.vocabularyEntry.findMany({ where: { spanishKey: card.spanishKey }, select: { polish: true } })
    return rows.map((r) => r.polish)
  }
  const rows = await db.vocabularyEntry.findMany({ where: { polishKey: card.polishKey }, select: { spanish: true } })
  return rows.map((r) => r.spanish)
}
