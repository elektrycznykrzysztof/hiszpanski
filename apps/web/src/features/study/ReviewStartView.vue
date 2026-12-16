<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { api } from '../../api/endpoints'
import ErrorMessage from '../../components/ErrorMessage.vue'
import { formatDay } from '../../components/format'

const router = useRouter()
const nextDue = ref<string | null>(null)
const empty = ref(false)
const error = ref<string | null>(null)

async function start(): Promise<void> {
  error.value = null
  try {
    const result = await api.startReview()
    if (result.session) return void (await router.replace(`/study/${result.session.id}`))
    nextDue.value = result.nextDueDay
    empty.value = true
  } catch (e) {
    error.value = (e as Error).message
  }
}

async function practice(): Promise<void> {
  const { session } = await api.startPractice()
  if (session) await router.replace(`/study/${session.id}`)
  else error.value = 'Brak wprowadzonych kart. Najpierw przejdź etapy 1 i 2 w lekcji.'
}

onMounted(start)
</script>

<template>
  <ErrorMessage :message="error" retry-label="Spróbuj ponownie" @retry="start" />
  <section v-if="empty" class="card">
    <h1>Brak kart do powtórki</h1>
    <p>Następny termin: <strong>{{ formatDay(nextDue) }}</strong></p>
    <p class="hint">Trening mieszany jest dobrowolny i nie zmienia terminów powtórek.</p>
    <div class="actions">
      <button type="button" class="btn btn-primary" @click="practice">Trening mieszany</button>
      <RouterLink to="/" class="btn btn-secondary">Strona główna</RouterLink>
    </div>
  </section>
  <p v-else-if="!error" role="status">Przygotowuję powtórkę…</p>
</template>
