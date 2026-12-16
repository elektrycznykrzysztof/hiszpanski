<script setup lang="ts">
import type { DashboardStats, LessonSummary } from '@hiszpanski/shared'
import { onMounted, ref } from 'vue'
import { api } from '../../api/endpoints'
import ErrorMessage from '../../components/ErrorMessage.vue'
import DashboardPanel from './DashboardPanel.vue'
import LessonCreateForm from './LessonCreateForm.vue'
import LessonList from './LessonList.vue'

const stats = ref<DashboardStats | null>(null)
const lessons = ref<LessonSummary[]>([])
const error = ref<string | null>(null)

async function load(): Promise<void> {
  error.value = null
  try {
    ;[stats.value, lessons.value] = await Promise.all([api.dashboard(), api.lessons()])
  } catch (e) {
    error.value = (e as Error).message
  }
}

onMounted(load)
</script>

<template>
  <h1 class="visually-hidden">Panel nauki</h1>
  <ErrorMessage :message="error" retry-label="Odśwież" @retry="load" />
  <DashboardPanel v-if="stats" :stats="stats" />
  <LessonCreateForm @created="load" />
  <LessonList :lessons="lessons" />
</template>
