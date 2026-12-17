<script setup lang="ts">
import type { GenerateAudioResult } from '@hiszpanski/shared'
import { ref } from 'vue'
import ErrorMessage from '../../components/ErrorMessage.vue'

/** Recordings "do sprawdzenia" may already be billed; a retry needs an explicit second consent. */
const props = defineProps<{ count: number; retry: () => Promise<GenerateAudioResult> }>()
const emit = defineEmits<{ done: [GenerateAudioResult] }>()
const confirming = ref(false)
const busy = ref(false)
const error = ref<string | null>(null)

async function confirm(): Promise<void> {
  busy.value = true
  error.value = null
  try {
    emit('done', await props.retry())
    confirming.value = false
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div v-if="count > 0">
    <button v-if="!confirming" type="button" class="btn btn-secondary" @click="confirming = true">
      Ponów nagrania do sprawdzenia ({{ count }})
    </button>
    <div v-else class="alert alert-warning" role="alertdialog">
      <p>
        Dla {{ count }} tekstów nie wiadomo, czy Azure wykonał syntezę (np. przerwane połączenie). Ponowienie może
        naliczyć koszt drugi raz.
      </p>
      <div class="actions">
        <button type="button" class="btn btn-primary" :disabled="busy" @click="confirm">Ponów mimo możliwego kosztu</button>
        <button type="button" class="btn btn-secondary" :disabled="busy" @click="confirming = false">Anuluj</button>
      </div>
    </div>
    <ErrorMessage :message="error" />
  </div>
</template>
