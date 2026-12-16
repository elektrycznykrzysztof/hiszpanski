<script setup lang="ts">
import { RouterLink, RouterView } from 'vue-router'
</script>

<template>
  <a class="skip-link" href="#main">Przejdź do treści</a>
  <header class="app-header">
    <RouterLink to="/" class="brand">Hiszpański <span aria-hidden="true">ñ</span></RouterLink>
    <nav aria-label="Główna nawigacja">
      <RouterLink to="/settings" class="nav-link">Ustawienia</RouterLink>
    </nav>
  </header>
  <main id="main" class="container" tabindex="-1">
    <RouterView />
  </main>
</template>
