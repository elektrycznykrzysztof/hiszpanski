import type {
  AddLessonItemRequest,
  AudioConfig,
  CheckRequest,
  DashboardStats,
  DataSummary,
  DeleteLessonsRequest,
  DeleteLessonsResult,
  CourseImportResult,
  CourseOverview,
  GenerateAudioResult,
  GradeRequest,
  ImportCommitResult,
  ImportPairInput,
  ImportPreview,
  LessonDetail,
  LessonItemResult,
  LessonSummary,
  OverrideRequest,
  PushSubscriptionInput,
  ReminderSettings,
  SessionState,
  SsmlProfile,
  StartReviewResult,
  UpdateLessonItemRequest,
  UpdateReminderSettings,
} from '@hiszpanski/shared'
import { createClient } from './client'

const client = createClient()

export const api = {
  dashboard: () => client.get<DashboardStats>('/dashboard'),
  lessons: () => client.get<LessonSummary[]>('/lessons'),
  createLesson: (title: string | null) => client.post<LessonSummary>('/lessons', { title }),
  lesson: (number: number) => client.get<LessonDetail>(`/lessons/${number}`),
  addItem: (number: number, body: AddLessonItemRequest) => client.post<LessonItemResult>(`/lessons/${number}/items`, body),
  updateItem: (number: number, itemId: number, body: UpdateLessonItemRequest) =>
    client.put<LessonItemResult>(`/lessons/${number}/items/${itemId}`, body),
  removeItem: (number: number, itemId: number) => client.delete<LessonItemResult>(`/lessons/${number}/items/${itemId}`, {}),
  restoreItem: (number: number, itemId: number) => client.post<LessonItemResult>(`/lessons/${number}/items/${itemId}/restore`),
  previewImport: (number: number, file: ArrayBuffer) => client.upload<ImportPreview>(`/lessons/${number}/import/preview`, file),
  commitImport: (number: number, pairs: ImportPairInput[]) => client.post<ImportCommitResult>(`/lessons/${number}/import`, { pairs }),
  generateLessonAudio: (number: number) =>
    client.post<GenerateAudioResult>(`/lessons/${number}/audio/generate`, { confirmCost: true }),
  retryLessonUncertain: (number: number) =>
    client.post<GenerateAudioResult>(`/lessons/${number}/audio/retry-uncertain`, { acceptRepeatCost: true }),
  course: () => client.get<CourseOverview>('/courses/aula'),
  importCourse: () => client.post<CourseImportResult>('/courses/aula/import'),
  generateCourseAudio: () => client.post<GenerateAudioResult>('/courses/aula/audio/generate', { confirmCost: true }),
  retryCourseUncertain: () => client.post<GenerateAudioResult>('/courses/aula/audio/retry-uncertain', { acceptRepeatCost: true }),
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
  dataSummary: () => client.get<DataSummary>('/data'),
  clearProgress: () => client.delete<DataSummary>('/data/progress', { confirm: true }),
  clearWords: () => client.delete<DataSummary>('/data/words', { confirm: true }),
  deleteLessons: (numbers: number[]) =>
    client.delete<DeleteLessonsResult>('/data/lessons', { confirm: true, numbers } satisfies DeleteLessonsRequest),
  unsubscribePush: (endpoint: string) => client.delete<ReminderSettings>('/reminders/push', { endpoint }),
}

export function ssmlUrl(number: number, profile: SsmlProfile): string {
  return `/api/lessons/${number}/ssml${profile === 'custom' ? '?profile=custom' : ''}`
}

/** One stored MP3 per entry; "Wolniej" and "Powtórz" reuse it in the browser. */
export function audioUrl(entryId: number): string {
  return `/api/audio/entries/${entryId}`
}
