<script setup lang="ts">
import type { AudioStats, GenerateAudioResult } from '@hiszpanski/shared'
import { computed, ref } from 'vue'
import ErrorMessage from '../../components/ErrorMessage.vue'

/**
 * "Wygeneruj brakujące nagrania" with a cost warning: nothing is sent to Azure until the user
 * confirms the summary shown here. One confirmation covers the whole scope (lesson or course).
 */
const props = defineProps<{
  stats: AudioStats
  scope: string
  voice?: string
  /** The queue is paused (e.g. rejected key): waiting jobs need a new approval to resume. */
  paused?: boolean
  generate: () => Promise<GenerateAudioResult>
}>()
const emit = defineEmits<{ done: [GenerateAudioResult] }>()
const confirming = ref(false)
const busy = ref(false)
const missing = computed(() => props.stats.missing - props.stats.pending - props.stats.uncertain)
const resumable = computed(() => (props.paused ? props.stats.pending : 0))
const error = ref<string | null>(null)

async function confirm(): Promise<void> {
  if (busy.value) return
  busy.value = true
  error.value = null
  try {
    emit('done', await props.generate())
    confirming.value = false
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="generate-audio">
    <button
      v-if="!confirming"
      type="button"
      class="btn btn-secondary"
      :disabled="missing + resumable <= 0"
      @click="confirming = true"
    >
      Wygeneruj brakujące nagrania
    </button>
    <div v-else class="alert alert-warning" role="alertdialog" aria-labelledby="cost-title">
      <p id="cost-title"><strong>Synteza w Azure Speech ({{ scope }}) może generować koszt.</strong></p>
      <ul>
        <li>Brakujące nagrania: {{ missing }} (unikalne teksty)</li>
        <li v-if="resumable">Wstrzymane nagrania do wznowienia: {{ resumable }}</li>
        <li>Znaki do wysłania: około {{ stats.missingCharacters }}</li>
        <li v-if="stats.reusedPairs">Pary korzystające z już istniejących nagrań: {{ stats.reusedPairs }} (bez kosztu)</li>
        <li v-if="stats.needsReview">Pozycje do weryfikacji, pomijane: {{ stats.needsReview }}</li>
        <li v-if="voice">Głos: {{ voice }}, tempo 1.0, MP3 24 kHz</li>
      </ul>
      <p class="hint">Wysyłane są wyłącznie hiszpańskie wypowiedzi. Gotowe nagrania nigdy nie są tworzone ponownie.</p>
      <div class="actions">
        <button type="button" class="btn btn-primary" :disabled="busy" @click="confirm">Tak, wygeneruj</button>
        <button type="button" class="btn btn-secondary" :disabled="busy" @click="confirming = false">Anuluj</button>
      </div>
    </div>
    <ErrorMessage :message="error" />
  </div>
</template>
