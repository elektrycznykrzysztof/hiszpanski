<script setup lang="ts">
import type { CheckResult } from '@hiszpanski/shared'
import { computed } from 'vue'

const props = defineProps<{ result: CheckResult; spanish: boolean }>()

const headline = computed(
  () =>
    ({
      correct: props.result.overridden ? '✔ Uznano jako poprawną' : '✔ Dobrze',
      accent: '✔ Zaliczone — zwróć uwagę na pisownię',
      incorrect: '✖ Niepoprawnie',
      unknown: '？ Nie wiem',
    })[props.result.verdict],
)

const passed = computed(() => props.result.verdict === 'correct' || props.result.verdict === 'accent')
const correctForm = computed(() => props.result.matched ?? props.result.expected)

/** Splits the correct form so accented letters can be highlighted. */
const segments = computed(() =>
  [...correctForm.value].map((char) => ({ char, accent: props.spanish && /[áéíóúüñÁÉÍÓÚÜÑ]/u.test(char) })),
)
const others = computed(() => props.result.acceptedVariants.filter((v) => v !== correctForm.value))
</script>

<template>
  <div class="feedback" :class="passed ? 'feedback-ok' : 'feedback-bad'" role="status" aria-live="polite">
    <p class="feedback-title">{{ headline }}</p>
    <p v-if="result.verdict !== 'unknown'">Twoja odpowiedź: <span class="user-answer">{{ result.answer }}</span></p>
    <p>
      Poprawnie:
      <strong :lang="spanish ? 'es' : 'pl'">
        <template v-for="(segment, index) in segments" :key="index">
          <mark v-if="result.verdict === 'accent' && segment.accent">{{ segment.char }}</mark>
          <template v-else>{{ segment.char }}</template>
        </template>
      </strong>
    </p>
    <p v-if="result.verdict === 'accent'" class="hint">Brak znaku diakrytycznego nie obniża oceny. Wyróżniono poprawny zapis.</p>
    <p v-if="others.length" class="hint">Inne akceptowane odpowiedzi: {{ others.join(' · ') }}</p>
  </div>
</template>
