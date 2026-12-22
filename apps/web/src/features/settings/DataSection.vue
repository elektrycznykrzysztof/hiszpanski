<script setup lang="ts">
import type { DataSummary, LessonSummary } from '@hiszpanski/shared'
import { computed, nextTick, onMounted, ref } from 'vue'
import { api } from '../../api/endpoints'
import ErrorMessage from '../../components/ErrorMessage.vue'
import { plural } from '../../components/format'
import ConfirmAction from './ConfirmAction.vue'
import LessonPicker from './LessonPicker.vue'

const summary = ref<DataSummary | null>(null)
const lessons = ref<LessonSummary[]>([])
const selected = ref<number[]>([])
const busy = ref(false)
const error = ref<string | null>(null)
const done = ref<string | null>(null)
const messages = ref<HTMLElement | null>(null)

const wordsText = (count: number) => plural(count, 'para słówek', 'pary słówek', 'par słówek')
const lessonsText = (count: number) => plural(count, 'lekcja', 'lekcje', 'lekcji')
const hasProgress = computed(() => summary.value !== null && summary.value.startedCards + summary.value.answers > 0)
const selectedNames = computed(() => lessons.value.filter((l) => selected.value.includes(l.number)).map((l) => l.displayName))

async function load(): Promise<void> {
  error.value = null
  try {
    ;[summary.value, lessons.value] = await Promise.all([api.dataSummary(), api.lessons()])
    selected.value = selected.value.filter((number) => lessons.value.some((l) => l.number === number))
  } catch (e) {
    error.value = (e as Error).message
  }
}

async function run(work: () => Promise<string>): Promise<void> {
  busy.value = true
  done.value = null
  try {
    const message = await work()
    await load()
    done.value = message
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
    // The buttons can be a screen below the message, mostly on a phone.
    await nextTick()
    messages.value?.scrollIntoView({ block: 'center' })
  }
}

const clearProgress = () =>
  run(async () => {
    await api.clearProgress()
    return 'Wyczyszczono postępy nauki. Wszystkie karty są znowu nowe.'
  })

const clearWords = () =>
  run(async () => {
    await api.clearWords()
    return 'Wyczyszczono bazę słówek. Lekcje są puste.'
  })

const deleteLessons = () =>
  run(async () => {
    const result = await api.deleteLessons(selected.value)
    return `Usunięto: ${lessonsText(result.lessons)}, ${wordsText(result.words)}.`
  })

onMounted(load)
</script>

<template>
  <section class="card stack data-section" aria-labelledby="data-title">
    <h2 id="data-title">Dane aplikacji</h2>
    <div ref="messages">
      <ErrorMessage :message="error" retry-label="Odśwież" @retry="load" />
      <p v-if="done" class="alert alert-ok" role="status">{{ done }}</p>
    </div>
    <template v-if="summary">
      <h3>Postępy nauki</h3>
      <p class="hint">
        Karty z postępem: {{ summary.startedCards }}, zapisane odpowiedzi: {{ summary.answers }}. Lekcje, słówka i nagrania
        zostają.
      </p>
      <ConfirmAction
        label="Wyczyść postępy nauki"
        question="Wyczyścić wszystkie postępy nauki?"
        confirm-label="Tak, wyczyść postępy"
        :disabled="busy || !hasProgress"
        :run="clearProgress"
      >
        <p>Znikną terminy powtórek, historia odpowiedzi i rozpoczęte sesje.</p>
      </ConfirmAction>

      <h3>Baza słówek</h3>
      <p class="hint">W bazie: {{ wordsText(summary.words) }}. Lekcje zostają, ale puste. Nagrania zostają.</p>
      <ConfirmAction
        label="Wyczyść bazę słówek"
        question="Usunąć wszystkie słówka?"
        confirm-label="Tak, usuń słówka"
        :disabled="busy || summary.words === 0"
        :run="clearWords"
      >
        <p>
          Znikną słówka ze wszystkich lekcji, także dodane i poprawione ręcznie, oraz ich postępy nauki. Słówka kursu Aula
          możesz potem zaimportować ponownie na stronie kursu.
        </p>
      </ConfirmAction>

      <h3>Usuwanie lekcji</h3>
      <p v-if="lessons.length === 0" class="hint">Nie masz żadnych lekcji.</p>
      <template v-else>
        <p class="hint">
          Lekcja znika razem ze słówkami i ich postępami. Słówka, które są też w innej lekcji, zostają w niej z postępami.
        </p>
        <LessonPicker v-model="selected" :lessons="lessons" :disabled="busy" />
        <ConfirmAction
          :label="`Usuń zaznaczone lekcje (${selected.length})`"
          :question="`Usunąć na stałe: ${lessonsText(selected.length)}?`"
          confirm-label="Tak, usuń lekcje"
          :disabled="busy || selected.length === 0"
          :run="deleteLessons"
        >
          <p>{{ selectedNames.slice(0, 5).join(', ') }}{{ selectedNames.length > 5 ? ` i ${selectedNames.length - 5} więcej` : '' }}</p>
          <p>Lekcje kursu Aula wrócą, jeśli ponownie zaimportujesz lub zaktualizujesz kurs.</p>
        </ConfirmAction>
      </template>
    </template>
  </section>
</template>
