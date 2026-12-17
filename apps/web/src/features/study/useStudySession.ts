import type { Quality, SessionState } from '@hiszpanski/shared'
import { computed, ref } from 'vue'
import { ApiError } from '../../api/client'
import { api } from '../../api/endpoints'

type Action = () => Promise<SessionState>

function draftKey(itemId: number): string {
  return `answer-draft:${itemId}`
}

/**
 * Client side of a study session. The server owns all state; this keeps the typed answer
 * across network failures and guards against double submission.
 */
export function useStudySession(sessionId: number) {
  const session = ref<SessionState | null>(null)
  const answer = ref('')
  const quality = ref<Quality>(4)
  const busy = ref(false)
  const error = ref<string | null>(null)
  const notice = ref<string | null>(null)
  let failedAction: Action | null = null

  const current = computed(() => session.value?.current ?? null)
  const checked = computed(() => current.value?.checked ?? null)

  function apply(next: SessionState): void {
    const previousItem = current.value?.itemId
    session.value = next
    const item = next.current
    if (item?.itemId !== previousItem) answer.value = item ? (sessionStorage.getItem(draftKey(item.itemId)) ?? '') : ''
    if (item?.checked) {
      answer.value = item.checked.answer
      quality.value = item.checked.suggestedQuality
    }
  }

  async function run(action: Action): Promise<void> {
    if (busy.value) return
    busy.value = true
    error.value = null
    notice.value = null
    try {
      apply(await action())
      failedAction = null
    } catch (e) {
      handleError(e, action)
    } finally {
      busy.value = false
    }
  }

  function handleError(e: unknown, action: Action): void {
    if (e instanceof ApiError && e.status === 409 && e.details && typeof e.details === 'object' && 'id' in e.details) {
      apply(e.details as SessionState)
      notice.value = e.message
      return
    }
    error.value = (e as Error).message
    failedAction = e instanceof ApiError && (e.isNetwork || e.status >= 500) ? action : null
  }

  function saveDraft(): void {
    if (current.value && !checked.value) sessionStorage.setItem(draftKey(current.value.itemId), answer.value)
  }

  const load = () => run(() => api.session(sessionId))

  function check(giveUp: boolean): Promise<void> {
    const item = current.value
    const state = session.value
    if (!item || !state || item.checked) return Promise.resolve()
    const text = giveUp ? '' : answer.value
    if (!giveUp && text.trim() === '') {
      error.value = 'Wpisz odpowiedź albo wybierz „Nie wiem”.'
      return Promise.resolve()
    }
    return run(() => api.check(state.id, item.itemId, { expectedVersion: state.version, answer: text, giveUp }))
  }

  function override(): Promise<void> {
    const item = current.value
    const state = session.value
    if (!item || !state) return Promise.resolve()
    return run(() => api.override(state.id, item.itemId, { expectedVersion: state.version }))
  }

  function grade(): Promise<void> {
    const item = current.value
    const state = session.value
    if (!item || !state || !item.checked) return Promise.resolve()
    sessionStorage.removeItem(draftKey(item.itemId))
    const body = { expectedVersion: state.version, quality: quality.value }
    return run(() => api.grade(state.id, item.itemId, body))
  }

  /** Re-sends the last failed request; the server makes this safe (idempotent grading). */
  function retry(): Promise<void> {
    return failedAction ? run(failedAction) : load()
  }

  return { session, current, checked, answer, quality, busy, error, notice, load, check, override, grade, retry, saveDraft }
}
