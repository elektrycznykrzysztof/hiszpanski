<script setup lang="ts">
import type { LessonAudioStatus } from '@hiszpanski/shared'
import { ref } from 'vue'
import { api } from '../../api/endpoints'
import ErrorMessage from '../../components/ErrorMessage.vue'

const props = defineProps<{ number: number; status: LessonAudioStatus }>()
const emit = defineEmits<{ changed: [] }>()
const busy = ref(false)
const error = ref<string | null>(null)
const info = ref<string | null>(null)

async function fill(): Promise<void> {
  if (busy.value) return
  busy.value = true
  error.value = null
  try {
    const result = await api.fillAudio(props.number)
    info.value = result.queued > 0 ? `Dodano do kolejki: ${result.queued}. Nagrania powstają w tle.` : 'Wszystkie nagrania są gotowe.'
    emit('changed')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="card" aria-labelledby="audio-title">
    <h2 id="audio-title">Nagrania wymowy</h2>
    <p v-if="status.mode === 'browser'" class="hint">
      Tryb przeglądarki: wymowa korzysta z głosu urządzenia, nagrania Azure są wyłączone.
    </p>
    <template v-else>
      <p>
        Gotowe: <strong>{{ status.ready }}</strong> · Brakujące: <strong>{{ status.missing }}</strong>
        <template v-if="status.queued"> (w kolejce: {{ status.queued }})</template>
        <template v-if="status.failed"> · Błędy: {{ status.failed }}</template>
      </p>
      <p v-if="status.pausedReason" class="alert alert-warning">{{ status.pausedReason }}</p>
      <p v-if="!status.synthesisAvailable" class="hint">
        Brak klucza lub regionu Azure — nowe nagrania nie powstaną, a wymowę zapewni głos przeglądarki.
      </p>
      <template v-else-if="status.missing > 0">
        <p class="hint">Utworzenie nagrań wysyła hiszpańskie teksty do Azure Speech i może generować koszt.</p>
        <button type="button" class="btn btn-secondary" :disabled="busy" @click="fill">Uzupełnij brakujące nagrania</button>
      </template>
      <p v-if="info" class="hint" role="status">{{ info }}</p>
      <ErrorMessage :message="error" />
    </template>
  </section>
</template>
