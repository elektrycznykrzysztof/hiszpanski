<script setup lang="ts">
import type { ReminderSettings } from '@hiszpanski/shared'
import { onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { api } from '../../api/endpoints'
import ErrorMessage from '../../components/ErrorMessage.vue'
import DataSection from './DataSection.vue'
import { currentSubscription, isPushSupported, subscribe, unsubscribe } from './push'

const settings = ref<ReminderSettings | null>(null)
const enabled = ref(true)
const time = ref('19:00')
const timeZone = ref('Europe/Warsaw')
const subscribed = ref(false)
const error = ref<string | null>(null)
const saved = ref<string | null>(null)
const busy = ref(false)
const pushSupported = isPushSupported()

function apply(next: ReminderSettings): void {
  settings.value = next
  enabled.value = next.enabled
  time.value = next.time
  timeZone.value = next.timeZone
}

async function load(): Promise<void> {
  try {
    apply(await api.reminders())
    subscribed.value = (await currentSubscription()) !== null
  } catch (e) {
    error.value = (e as Error).message
  }
}

async function guarded(work: () => Promise<void>, success: string): Promise<void> {
  if (busy.value) return
  busy.value = true
  error.value = null
  saved.value = null
  try {
    await work()
    saved.value = success
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

const save = () =>
  guarded(async () => apply(await api.saveReminders({ enabled: enabled.value, time: time.value, timeZone: timeZone.value })), 'Zapisano ustawienia.')

const enablePush = () =>
  guarded(async () => {
    apply(await api.subscribePush(await subscribe(settings.value?.vapidPublicKey ?? '')))
    subscribed.value = true
  }, 'Powiadomienia push włączone na tym urządzeniu.')

const disablePush = () =>
  guarded(async () => {
    const endpoint = await unsubscribe()
    if (endpoint) apply(await api.unsubscribePush(endpoint))
    subscribed.value = false
  }, 'Powiadomienia push wyłączone na tym urządzeniu.')

onMounted(load)
</script>

<template>
  <RouterLink to="/" class="back-link">← Strona główna</RouterLink>
  <h1>Ustawienia</h1>
  <ErrorMessage :message="error" />
  <p v-if="saved" class="alert alert-ok" role="status">{{ saved }}</p>

  <form class="card stack" @submit.prevent="save">
    <h2>Codzienne przypomnienie</h2>
    <label class="checkbox"><input v-model="enabled" type="checkbox" /> Przypominaj o powtórkach</label>
    <label class="field">
      <span>Godzina (czas lokalny)</span>
      <input v-model="time" type="time" required />
    </label>
    <label class="field">
      <span>Strefa czasowa</span>
      <input v-model="timeZone" type="text" required autocomplete="off" />
    </label>
    <p class="hint">Przypomnienie w aplikacji pojawia się na stronie głównej, gdy są zaległe lub dzisiejsze karty.</p>
    <button type="submit" class="btn btn-primary" :disabled="busy">Zapisz</button>
  </form>

  <section class="card stack" aria-labelledby="push-title">
    <h2 id="push-title">Powiadomienia push (opcjonalne)</h2>
    <p v-if="!settings?.pushAvailable" class="hint">Serwer nie ma skonfigurowanych kluczy VAPID — działają tylko przypomnienia w aplikacji.</p>
    <p v-else-if="!pushSupported" class="hint">
      Ta przeglądarka nie obsługuje Web Push albo strona nie jest otwarta przez HTTPS. Przypomnienia w aplikacji działają dalej.
    </p>
    <template v-else>
      <p>Na tym urządzeniu: <strong>{{ subscribed ? 'włączone' : 'wyłączone' }}</strong>. Urządzeń z powiadomieniami: {{ settings.pushSubscriptions }}.</p>
      <button v-if="!subscribed" type="button" class="btn btn-secondary" :disabled="busy" @click="enablePush">Włącz powiadomienia</button>
      <button v-else type="button" class="btn btn-secondary" :disabled="busy" @click="disablePush">Wyłącz powiadomienia</button>
    </template>
  </section>

  <DataSection />
</template>
