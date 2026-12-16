<script setup lang="ts">
import { DIRECTION_LABELS } from '@hiszpanski/shared'
import { computed, nextTick, ref, watch } from 'vue'
import PronunciationControls from '../audio/PronunciationControls.vue'
import AnswerFeedback from './AnswerFeedback.vue'
import RatingPicker from './RatingPicker.vue'
import type { useStudySession } from './useStudySession'

const props = defineProps<{ study: ReturnType<typeof useStudySession> }>()
defineEmits<{ pause: [] }>()

const { session, current, checked, answer, quality, busy } = props.study
const input = ref<HTMLInputElement | null>(null)

const card = computed(() => current.value!)
const toSpanish = computed(() => card.value.direction === 'PL_ES')
const spanishText = computed(() => (toSpanish.value ? (checked.value?.expected ?? '') : card.value.prompt))
const audioEnabled = computed(() => !toSpanish.value || checked.value !== null)
const total = computed(() => (session.value ? session.value.progress.answered + session.value.progress.remaining : 0))
const percent = computed(() => (total.value ? Math.round((100 * (session.value?.progress.answered ?? 0)) / total.value) : 0))

const stageLabel = computed(() => {
  if (session.value?.kind === 'PRACTICE') return 'Trening mieszany — nie zmienia terminów powtórek'
  const base = { 1: 'Etap 1', 2: 'Etap 2', 3: 'Etap 3 — powtórka' }[card.value.stage]
  if (card.value.kind === 'CORRECTION') return `${base} · poprawka`
  if (card.value.kind === 'ENCORE') return `${base} · dogrywka`
  return base
})

function submit(): void {
  if (busy.value) return
  void (checked.value ? props.study.grade() : props.study.check(false))
}

function focusInput(): void {
  input.value?.focus({ preventScroll: true })
  input.value?.scrollIntoView({ block: 'center', behavior: 'smooth' })
}

watch(
  () => card.value.itemId,
  () => nextTick(focusInput),
  { immediate: true },
)
</script>

<template>
  <article class="card flashcard" aria-labelledby="prompt">
    <header class="flashcard-meta">
      <span class="badge">{{ DIRECTION_LABELS[card.direction] }}</span>
      <span>Lekcja {{ card.lessonNumbers.join(', ') }}</span>
      <span>{{ stageLabel }}</span>
    </header>
    <div class="progress" role="progressbar" :aria-valuenow="percent" aria-valuemin="0" aria-valuemax="100" :aria-label="`Postęp: ${percent}%`">
      <div class="progress-bar" :style="{ width: `${percent}%` }"></div>
    </div>
    <p class="hint">Odpowiedzi: {{ session?.progress.answered }} · Pozostało: {{ session?.progress.remaining }}</p>

    <p id="prompt" class="prompt" :lang="toSpanish ? 'pl' : 'es'">{{ card.prompt }}</p>

    <PronunciationControls :entry-id="card.entryId" :text="spanishText" :enabled="audioEnabled" />

    <form class="stack" @submit.prevent="submit">
      <label class="field">
        <span>{{ toSpanish ? 'Twoje tłumaczenie po hiszpańsku' : 'Twoje tłumaczenie po polsku' }}</span>
        <input
          ref="input"
          v-model="answer"
          type="text"
          class="answer-input"
          :lang="toSpanish ? 'es' : 'pl'"
          :readonly="checked !== null"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          enterkeyhint="done"
          @focus="focusInput"
        />
      </label>

      <template v-if="!checked">
        <div class="actions">
          <button type="submit" class="btn btn-primary" :disabled="busy">Sprawdź</button>
          <button type="button" class="btn btn-secondary" :disabled="busy" @click="study.check(true)">Nie wiem</button>
        </div>
      </template>
      <template v-else>
        <AnswerFeedback :result="checked" :spanish="toSpanish" />
        <button v-if="checked.verdict === 'incorrect'" type="button" class="btn btn-secondary" :disabled="busy" @click="study.override()">
          Uznaj moją odpowiedź (równoważne tłumaczenie)
        </button>
        <RatingPicker v-model="quality" :suggested="checked.suggestedQuality" />
        <button type="submit" class="btn btn-primary btn-block" :disabled="busy">Dalej ⏎</button>
      </template>
    </form>
    <button type="button" class="btn btn-link" @click="$emit('pause')">Przerwij i zapisz</button>
  </article>
</template>
