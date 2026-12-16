import type {
  AudioConfig,
  CheckRequest,
  DashboardStats,
  FillMissingResult,
  GradeRequest,
  ImportCommitResult,
  ImportPairInput,
  ImportPreview,
  LessonDetail,
  LessonSummary,
  OverrideRequest,
  PushSubscriptionInput,
  ReminderSettings,
  SessionState,
  SsmlProfile,
  StartReviewResult,
  UpdateReminderSettings,
} from '@hiszpanski/shared'
import { createClient } from './client'

const client = createClient()

export const api = {
  dashboard: () => client.get<DashboardStats>('/dashboard'),
  lessons: () => client.get<LessonSummary[]>('/lessons'),
  createLesson: (title: string | null) => client.post<LessonSummary>('/lessons', { title }),
  lesson: (number: number) => client.get<LessonDetail>(`/lessons/${number}`),
  previewImport: (number: number, file: ArrayBuffer) => client.upload<ImportPreview>(`/lessons/${number}/import/preview`, file),
  commitImport: (number: number, pairs: ImportPairInput[]) => client.post<ImportCommitResult>(`/lessons/${number}/import`, { pairs }),
  fillAudio: (number: number) => client.post<FillMissingResult>(`/lessons/${number}/audio/fill`),
  audioConfig: () => client.get<AudioConfig>('/audio/config'),
  startLearning: (number: number) => client.post<SessionState>(`/lessons/${number}/learn`),
  startReview: () => client.post<StartReviewResult>('/sessions/review'),
  startPractice: () => client.post<{ session: SessionState | null }>('/sessions/practice'),
  session: (id: number) => client.get<SessionState>(`/sessions/${id}`),
  activeSession: () => client.get<{ session: SessionState | null }>('/sessions/active'),
  check: (id: number, itemId: number, body: CheckRequest) => client.post<SessionState>(`/sessions/${id}/items/${itemId}/check`, body),
  override: (id: number, itemId: number, body: OverrideRequest) =>
    client.post<SessionState>(`/sessions/${id}/items/${itemId}/override`, body),
  grade: (id: number, itemId: number, body: GradeRequest) => client.post<SessionState>(`/sessions/${id}/items/${itemId}/grade`, body),
  reminders: () => client.get<ReminderSettings>('/reminders'),
  saveReminders: (body: UpdateReminderSettings) => client.put<ReminderSettings>('/reminders', body),
  subscribePush: (body: PushSubscriptionInput) => client.post<ReminderSettings>('/reminders/push', body),
  unsubscribePush: (endpoint: string) => client.delete<ReminderSettings>('/reminders/push', { endpoint }),
}

export function ssmlUrl(number: number, profile: SsmlProfile): string {
  return `/api/lessons/${number}/ssml${profile === 'custom' ? '?profile=custom' : ''}`
}

export function audioUrl(entryId: number, variant: 'normal' | 'slow'): string {
  return `/api/audio/entries/${entryId}/${variant}`
}
