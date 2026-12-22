<script setup lang="ts">
import type { LessonDetail } from '@hiszpanski/shared'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { api } from '../../api/endpoints'
import ErrorMessage from '../../components/ErrorMessage.vue'
import AudioStatusPanel from './AudioStatusPanel.vue'
import SsmlDownload from './SsmlDownload.vue'
import WordsSection from '../words/WordsSection.vue'

const props = defineProps<{ number: number }>()
const router = useRouter()
const lesson = ref<LessonDetail | null>(null)
const error = ref<string | null>(null)
const starting = ref(false)
const POLL_MS = 3000
const MAX_POLL_MS = 30_000
let pollTimer: number | undefined
let pollDelay = POLL_MS
let unmounted = false

async function load(): Promise<void> {
  error.value = null
  try {
    lesson.value = await api.lesson(props.number)
  } catch (e) {
    error.value = (e as Error).message
  }
  pollDelay = POLL_MS
  schedulePoll()
}

/** While a recording is being made, refreshes its state, less and less often. */
function schedulePoll(): void {
  window.clearTimeout(pollTimer)
  const audio = lesson.value?.audio
  if (unmounted || !audio?.pending || !audio.synthesisAvailable || audio.pausedReason) return
  pollTimer = window.setTimeout(poll, pollDelay)
  pollDelay = Math.min(pollDelay * 1.5, MAX_POLL_MS)
}

async function poll(): Promise<void> {
  const before = lesson.value
  const fresh = await api.lesson(props.number).catch(() => null)
  if (lesson.value !== before) return // reloaded meanwhile (or another lesson): that load polls on
  if (fresh) lesson.value = fresh
  schedulePoll()
}

async function learn(): Promise<void> {
  if (starting.value) return
  starting.value = true
  try {
    const session = await api.startLearning(props.number)
    await router.push(`/study/${session.id}`)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    starting.value = false
  }
}

onMounted(load)
watch(() => props.number, load)
onBeforeUnmount(() => {
  unmounted = true
  window.clearTimeout(pollTimer)
})
</script>

<template>
  <RouterLink to="/" class="back-link">← Wszystkie lekcje</RouterLink>
  <ErrorMessage :message="error" retry-label="Spróbuj ponownie" @retry="load" />
  <template v-if="lesson">
    <h1>{{ lesson.displayName }}</h1>
    <div class="actions">
      <button v-if="lesson.pairCount > 0" type="button" class="btn btn-primary" :disabled="starting" @click="learn">
        ▶ {{ lesson.newCardCount > 0 ? 'Ucz się nowych par' : 'Ucz się i powtórz' }}
      </button>
      <RouterLink :to="`/lessons/${lesson.number}/import`" class="btn btn-secondary">⇪ Importuj TXT</RouterLink>
    </div>
    <WordsSection :lesson="lesson" @changed="load" />
    <SsmlDownload v-if="lesson.pairCount > 0" :number="lesson.number" />
    <AudioStatusPanel v-if="lesson.pairCount > 0" :number="lesson.number" :status="lesson.audio" @changed="load" />
  </template>
</template>
