<script setup lang="ts">
import type { GenerateAudioResult, LessonAudioStatus } from '@hiszpanski/shared'
import { ref } from 'vue'
import { api } from '../../api/endpoints'
import AudioStatsLine from '../audio/AudioStatsLine.vue'
import GenerateAudioButton from '../audio/GenerateAudioButton.vue'
import RetryUncertainButton from '../audio/RetryUncertainButton.vue'

const props = defineProps<{ number: number; status: LessonAudioStatus }>()
const emit = defineEmits<{ changed: [] }>()
const info = ref<string | null>(null)

function done(result: GenerateAudioResult): void {
  info.value = result.queued > 0 ? `W kolejce: ${result.queued}. Nagrania powstają w tle.` : 'Brak nagrań do wygenerowania.'
  emit('changed')
}
</script>

<template>
  <section class="card" aria-labelledby="audio-title">
    <h2 id="audio-title">Nagrania wymowy</h2>
    <AudioStatsLine :stats="status" />
    <p v-if="status.reusedPairs" class="hint">Pary z tym samym tekstem korzystają z jednego nagrania: {{ status.reusedPairs }}.</p>
    <p v-if="status.pausedReason" class="alert alert-warning">{{ status.pausedReason }}</p>
    <p v-if="!status.generationAllowed" class="hint">
      Nagrania Azure powstają dla kursu Aula 0–9 i słówek dodanych przyciskiem „Dodaj słówko”. Dla par z pliku TXT działają
      gotowe nagrania, a brakujące zastępuje głos przeglądarki.
    </p>
    <p v-else-if="!status.synthesisAvailable" class="hint">
      Brak klucza lub regionu Azure: nowe nagrania nie powstaną. Gotowe nagrania działają, a brakujące zastępuje głos
      przeglądarki.
    </p>
    <template v-else>
      <p v-if="status.generation.pairs < status.pairs" class="hint">
        W tej lekcji nagrywane są tylko słówka dodane ręcznie. Pary z pliku TXT nie są wysyłane do Azure.
      </p>
      <GenerateAudioButton
        :stats="status.generation"
        :scope="`lekcja ${number}`"
        :paused="status.pausedReason !== null"
        :generate="() => api.generateLessonAudio(number)"
        @done="done"
      />
      <RetryUncertainButton :count="status.generation.uncertain" :retry="() => api.retryLessonUncertain(props.number)" @done="done" />
    </template>
    <p v-if="info" class="hint" role="status">{{ info }}</p>
  </section>
</template>
