<script setup lang="ts">
import { onMounted } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import ErrorMessage from '../../components/ErrorMessage.vue'
import FlashCard from './FlashCard.vue'
import SessionSummary from './SessionSummary.vue'
import { useStudySession } from './useStudySession'

const props = defineProps<{ id: number }>()
const router = useRouter()
const study = useStudySession(props.id)
const { session, error, notice } = study

onMounted(study.load)

function pause(): void {
  study.saveDraft()
  void router.push('/')
}
</script>

<template>
  <ErrorMessage :message="error" retry-label="Ponów zapis" @retry="study.retry" />
  <p v-if="notice" class="alert alert-warning" role="status">{{ notice }}</p>
  <template v-if="session">
    <FlashCard v-if="session.status === 'ACTIVE' && session.current" :study="study" @pause="pause" />
    <SessionSummary v-else-if="session.status === 'COMPLETED'" :session="session" />
    <section v-else class="card">
      <p>Ta sesja została zakończona albo zastąpiona nowszą.</p>
      <RouterLink to="/" class="btn btn-primary">Wróć na stronę główną</RouterLink>
    </section>
  </template>
</template>
