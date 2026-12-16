<script setup lang="ts">
import { SSML_PROFILES, type SsmlProfile } from '@hiszpanski/shared'
import { computed, ref, watch } from 'vue'
import { ssmlUrl } from '../../api/endpoints'

const props = defineProps<{ number: number }>()
const STORAGE_KEY = 'ssml-profile'
const stored = localStorage.getItem(STORAGE_KEY)
const profile = ref<SsmlProfile>(SSML_PROFILES.includes(stored as SsmlProfile) ? (stored as SsmlProfile) : 'azure')
watch(profile, (value) => localStorage.setItem(STORAGE_KEY, value))
const href = computed(() => ssmlUrl(props.number, profile.value))
</script>

<template>
  <section class="card" aria-labelledby="ssml-title">
    <h2 id="ssml-title">Eksport SSML</h2>
    <fieldset class="radio-group">
      <legend>Nagłówek pliku</legend>
      <label><input v-model="profile" type="radio" value="azure" /><span>Azure (standardowa przestrzeń nazw SSML)</span></label>
      <label>
        <input v-model="profile" type="radio" value="custom" />
        <span>Nagłówek własny (<code>xmlns="http://w3.org"</code>) — niestandardowy</span>
      </label>
    </fieldset>
    <p v-if="profile === 'custom'" class="alert alert-warning">
      Uwaga: skrócony adres <code>http://w3.org</code> nie jest standardową przestrzenią nazw SSML. Azure może odrzucić taki plik.
    </p>
    <a :href="href" :download="`${number}.txt`" class="btn btn-secondary">⬇ Pobierz SSML (.txt)</a>
    <p class="hint">Plik powstaje lokalnie na serwerze i nie jest wysyłany do Azure.</p>
  </section>
</template>
