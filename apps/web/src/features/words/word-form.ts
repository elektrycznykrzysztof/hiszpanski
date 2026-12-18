import { LESSON_ITEM_MAX_LENGTH, type RecordingState } from '@hiszpanski/shared'

export interface WordDraft {
  spanish: string
  polish: string
}

/** Same rules as the server (which checks again): both sides required, length limit. */
export function draftError(draft: WordDraft): string | null {
  const spanish = draft.spanish.trim()
  const polish = draft.polish.trim()
  if (!spanish && !polish) return 'Wpisz słowo po hiszpańsku i tłumaczenie po polsku.'
  if (!spanish) return 'Wpisz słowo lub zwrot po hiszpańsku.'
  if (!polish) return 'Wpisz tłumaczenie po polsku.'
  if (spanish.length > LESSON_ITEM_MAX_LENGTH || polish.length > LESSON_ITEM_MAX_LENGTH) {
    return `Każda strona może mieć najwyżej ${LESSON_ITEM_MAX_LENGTH} znaków.`
  }
  return null
}

export function sameDraft(a: WordDraft, b: WordDraft): boolean {
  const clean = (text: string) => text.trim().replace(/\s+/g, ' ')
  return clean(a.spanish) === clean(b.spanish) && clean(a.polish) === clean(b.polish)
}

export const AUDIO_LABELS: Record<RecordingState, string | null> = {
  ready: null,
  missing: 'Brak nagrania',
  pending: 'Nagranie w przygotowaniu',
  uncertain: 'Nagranie niepewne',
  failed: 'Nagranie nieudane',
  review: 'Nagranie do sprawdzenia',
}
