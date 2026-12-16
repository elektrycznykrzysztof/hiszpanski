<script setup lang="ts">
import type { DashboardStats } from '@hiszpanski/shared'
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { formatDay } from '../../components/format'

const props = defineProps<{ stats: DashboardStats }>()
const due = computed(() => props.stats.overdue + props.stats.dueToday)
const stageNames = { 1: 'etap 1 (ES → PL)', 2: 'etap 2 (PL → ES)', 3: 'powtórka' } as const
</script>

<template>
  <section class="card" aria-labelledby="dashboard-title">
    <h2 id="dashboard-title">Twoje powtórki</h2>
    <div v-if="stats.reminder.show" class="alert alert-reminder" role="status">⏰ {{ stats.reminder.message }}</div>
    <dl class="stats">
      <div class="stat"><dt>Zaległe</dt><dd>{{ stats.overdue }}</dd></div>
      <div class="stat"><dt>Na dziś</dt><dd>{{ stats.dueToday }}</dd></div>
      <div class="stat"><dt>Najbliższy termin</dt><dd class="stat-day">{{ due > 0 ? 'dzisiaj' : formatDay(stats.nextDueDay) }}</dd></div>
    </dl>
    <div class="actions">
      <RouterLink v-if="stats.activeSession" :to="`/study/${stats.activeSession.id}`" class="btn btn-primary">
        ▶ Wznów naukę
        <small>
          {{ stats.activeSession.lessonNumber ? `Lekcja ${stats.activeSession.lessonNumber}, ` : '' }}{{ stageNames[stats.activeSession.stage] }}
        </small>
      </RouterLink>
      <RouterLink to="/review" class="btn" :class="stats.activeSession ? 'btn-secondary' : 'btn-primary'">↻ Powtórz teraz</RouterLink>
    </div>
  </section>
</template>
