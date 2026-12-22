<script setup lang="ts">
import type { CourseOverview, GenerateAudioResult } from '@hiszpanski/shared'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { api } from '../../api/endpoints'
import ErrorMessage from '../../components/ErrorMessage.vue'
import AudioStatsLine from '../audio/AudioStatsLine.vue'
import GenerateAudioButton from '../audio/GenerateAudioButton.vue'
import RetryUncertainButton from '../audio/RetryUncertainButton.vue'

const POLL_MS = 5000
const course = ref<CourseOverview | null>(null)
const error = ref<string | null>(null)
const info = ref<string | null>(null)
const importing = ref(false)
let timer: number | null = null

const canGenerate = computed(() => course.value?.imported && course.value.synthesisAvailable)

async function load(): Promise<void> {
  error.value = null
  try {
    course.value = await api.course()
  } catch (e) {
    error.value = (e as Error).message
  }
  schedulePoll()
}

/** Refreshes while recordings are being generated in the background. */
function schedulePoll(): void {
  if (timer !== null) window.clearTimeout(timer)
  timer = course.value && course.value.total.pending > 0 ? window.setTimeout(load, POLL_MS) : null
}

async function importCourse(): Promise<void> {
  if (importing.value) return
  importing.value = true
  error.value = null
  try {
    const result = await api.importCourse()
    info.value = `Zaimportowano ${result.pairs} par (nowe lekcje: ${result.lessonsCreated}, zaktualizowane: ${result.lessonsUpdated}).`
    await load()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    importing.value = false
  }
}

function queued(result: GenerateAudioResult): void {
  info.value = result.queued > 0 ? `W kolejce: ${result.queued}. Nagrania powstają w tle.` : 'Brak nagrań do wygenerowania.'
  void load()
}

onMounted(load)
onBeforeUnmount(() => timer !== null && window.clearTimeout(timer))
</script>

<template>
  <RouterLink to="/" class="back-link">← Panel</RouterLink>
  <h1>{{ course?.title ?? 'Kurs' }} — rozdziały 0–9</h1>
  <ErrorMessage :message="error" retry-label="Odśwież" @retry="load" />
  <template v-if="course">
    <section class="card" aria-labelledby="course-import">
      <h2 id="course-import">Słownictwo z podręcznika</h2>
      <p class="hint">
        Pary są zapisane w aplikacji (rozdział, strona, kolejność). Ponowny import aktualizuje te same lekcje i zachowuje
        postępy nauki. Import nigdy nie wysyła niczego do Azure.
      </p>
      <button type="button" class="btn btn-secondary" :disabled="importing" @click="importCourse">
        {{ course.imported ? 'Zaktualizuj lekcje kursu' : 'Importuj kurs (Aula 0–9)' }}
      </button>
    </section>

    <section v-if="course.imported" class="card" aria-labelledby="course-audio">
      <h2 id="course-audio">Nagrania całego kursu</h2>
      <AudioStatsLine :stats="course.total" />
      <p class="hint">
        Teksty wspólne dla kilku lekcji liczone są raz. Pary z tym samym tekstem: {{ course.total.reusedPairs }} (bez
        dodatkowego kosztu).
      </p>
      <p v-if="course.pausedReason" class="alert alert-warning">{{ course.pausedReason }}</p>
      <p v-if="!course.synthesisAvailable" class="hint">
        Brak AZURE_SPEECH_KEY lub AZURE_SPEECH_REGION na serwerze: nowe nagrania nie powstaną.
      </p>
      <template v-if="canGenerate">
        <GenerateAudioButton :stats="course.total" scope="cały kurs" :voice="course.voice" :paused="course.pausedReason !== null" :generate="api.generateCourseAudio" @done="queued" />
        <RetryUncertainButton :count="course.total.uncertain" :retry="api.retryCourseUncertain" @done="queued" />
      </template>
      <p v-if="info" class="hint" role="status">{{ info }}</p>
    </section>

    <section v-if="course.imported" class="card" aria-labelledby="course-lessons">
      <h2 id="course-lessons">Lekcje (po najwyżej 25 par)</h2>
      <div class="table-scroll">
        <table class="course-table">
          <thead>
            <tr>
              <th scope="col">Lekcja</th>
              <th scope="col">Pary</th>
              <th scope="col">Teksty</th>
              <th scope="col">Gotowe</th>
              <th scope="col">Brakujące</th>
              <th scope="col">Znaki</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="lesson in course.lessons" :key="`${lesson.unit}-${lesson.part}`">
              <th scope="row">
                <RouterLink v-if="lesson.lessonNumber" :to="`/lessons/${lesson.lessonNumber}`">{{ lesson.displayName }}</RouterLink>
                <span v-else>{{ lesson.displayName }}</span>
                <small v-if="lesson.removedSourceItems || lesson.editedItems || lesson.manualItems" class="coverage">
                  z książki {{ lesson.sourceItems }}<template v-if="lesson.removedSourceItems">
                    · usunięte {{ lesson.removedSourceItems }}</template><template v-if="lesson.editedItems">
                    · poprawione {{ lesson.editedItems }}</template><template v-if="lesson.manualItems">
                    · własne {{ lesson.manualItems }}</template>
                </small>
              </th>
              <td>{{ lesson.pairs }}</td>
              <td>{{ lesson.utterances }}</td>
              <td>{{ lesson.ready }}</td>
              <td>
                {{ lesson.missing }}
                <small v-if="lesson.pending" class="hint">(w kolejce {{ lesson.pending }})</small>
                <small v-if="lesson.uncertain" class="hint">(do sprawdzenia {{ lesson.uncertain }})</small>
              </td>
              <td>{{ lesson.missingCharacters }}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Razem (wspólne raz)</th>
              <td>{{ course.total.pairs }}</td>
              <td>{{ course.total.utterances }}</td>
              <td>{{ course.total.ready }}</td>
              <td>{{ course.total.missing }}</td>
              <td>{{ course.total.missingCharacters }}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p class="hint">Nagrania pojedynczej lekcji wygenerujesz na stronie tej lekcji.</p>
    </section>
  </template>
</template>
