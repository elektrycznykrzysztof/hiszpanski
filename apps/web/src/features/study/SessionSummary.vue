<script setup lang="ts">
import { DIRECTION_LABELS, type SessionState } from '@hiszpanski/shared'
import { ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { api } from '../../api/endpoints'
import { formatDay, plural } from '../../components/format'

const props = defineProps<{ session: SessionState }>()
const router = useRouter()
const message = ref<string | null>(null)

async function practice(): Promise<void> {
  const { session } = await api.startPractice()
  if (session) await router.push(`/study/${session.id}`)
  else message.value = 'Brak wprowadzonych kart do treningu.'
}

async function review(): Promise<void> {
  const result = await api.startReview()
  if (result.session) await router.push(`/study/${result.session.id}`)
  else message.value = 'Nie ma więcej kart do powtórki na dziś.'
}
</script>

<template>
  <section class="card" aria-labelledby="summary-title">
    <h1 id="summary-title">Sesja zakończona</h1>
    <template v-if="session.summary && session.summary.firstAttempt.total > 0">
      <dl class="stats">
        <div class="stat">
          <dt>Pierwsze próby</dt>
          <dd>{{ session.summary.firstAttempt.correct }} / {{ session.summary.firstAttempt.total }}</dd>
        </div>
        <div class="stat"><dt>Poprawki</dt><dd>{{ session.summary.corrections }}</dd></div>
        <div class="stat">
          <dt>Po poprawkach</dt>
          <dd>{{ session.summary.afterCorrections.passed }} / {{ session.summary.afterCorrections.total }}</dd>
        </div>
      </dl>
      <template v-if="session.summary.hardest.length">
        <h2>Najtrudniejsze hasła</h2>
        <ul>
          <li v-for="item in session.summary.hardest" :key="`${item.spanish}-${item.direction}`">
            <span lang="es">{{ item.spanish }}</span> - <span lang="pl">{{ item.polish }}</span>
            <small class="hint">({{ DIRECTION_LABELS[item.direction] }}, błędy: {{ item.errors }})</small>
          </li>
        </ul>
      </template>
      <template v-if="session.summary.upcoming.length">
        <h2>Kolejne terminy</h2>
        <ul>
          <li v-for="item in session.summary.upcoming" :key="item.day">
            {{ formatDay(item.day) }}: {{ plural(item.count, 'karta', 'karty', 'kart') }}
          </li>
        </ul>
      </template>
    </template>
    <p v-else>Nie było kart do powtórki w tej sesji.</p>
    <p v-if="session.dueRemaining > 0" class="alert alert-reminder">
      Do powtórki zostało jeszcze {{ plural(session.dueRemaining, 'karta', 'karty', 'kart') }}.
    </p>
    <p v-else>Najbliższa powtórka: <strong>{{ formatDay(session.nextDueDay) }}</strong></p>
    <p v-if="message" role="status">{{ message }}</p>
    <div class="actions">
      <button v-if="session.dueRemaining > 0" type="button" class="btn btn-primary" @click="review">Kolejna powtórka</button>
      <button type="button" class="btn btn-secondary" @click="practice">Trening mieszany (dobrowolny)</button>
      <RouterLink to="/" class="btn btn-secondary">Strona główna</RouterLink>
    </div>
  </section>
</template>
