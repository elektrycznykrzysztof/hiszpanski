<script setup lang="ts">
import { LESSON_TITLE_MAX_LENGTH } from '@hiszpanski/shared'
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../../api/endpoints'
import ErrorMessage from '../../components/ErrorMessage.vue'

const emit = defineEmits<{ created: [] }>()
const router = useRouter()
const open = ref(false)
const title = ref('')
const busy = ref(false)
const error = ref<string | null>(null)

async function submit(): Promise<void> {
  if (busy.value) return
  busy.value = true
  error.value = null
  try {
    const lesson = await api.createLesson(title.value.trim() || null)
    emit('created')
    await router.push(`/lessons/${lesson.number}`)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="card">
    <button v-if="!open" type="button" class="btn btn-primary btn-block" @click="open = true">＋ Dodaj lekcję</button>
    <form v-else class="stack" @submit.prevent="submit">
      <h2>Nowa lekcja</h2>
      <label class="field">
        <span>Nazwa (opcjonalnie)</span>
        <input v-model="title" type="text" :maxlength="LESSON_TITLE_MAX_LENGTH" placeholder="np. Powitania" autofocus />
      </label>
      <p class="hint">Numer lekcji nada serwer automatycznie.</p>
      <ErrorMessage :message="error" />
      <div class="actions">
        <button type="submit" class="btn btn-primary" :disabled="busy">Utwórz lekcję</button>
        <button type="button" class="btn btn-secondary" @click="open = false">Anuluj</button>
      </div>
    </form>
  </section>
</template>
