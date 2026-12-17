import { createRouter, createWebHistory } from 'vue-router'
import HomeView from './features/home/HomeView.vue'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'home', component: HomeView, meta: { title: 'Hiszpański' } },
    { path: '/lessons/:number', name: 'lesson', component: () => import('./features/lessons/LessonView.vue'), props: (r) => ({ number: Number(r.params.number) }) },
    { path: '/lessons/:number/import', name: 'import', component: () => import('./features/import/ImportView.vue'), props: (r) => ({ number: Number(r.params.number) }) },
    { path: '/study/:id', name: 'study', component: () => import('./features/study/StudyView.vue'), props: (r) => ({ id: Number(r.params.id) }) },
    { path: '/course', name: 'course', component: () => import('./features/course/CourseView.vue'), meta: { title: 'Kurs Aula' } },
    { path: '/review', name: 'review', component: () => import('./features/study/ReviewStartView.vue') },
    { path: '/settings', name: 'settings', component: () => import('./features/settings/SettingsView.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  scrollBehavior: () => ({ top: 0 }),
})
