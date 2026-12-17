import { AULA_SOURCE_ID, type CourseUnitInfo } from '@hiszpanski/shared'
import { join } from 'node:path'

export interface CourseDefinition {
  sourceId: string
  title: string
  units: CourseUnitInfo[]
  /** Verified vocabulary bundled with the app; the PDF is never needed at runtime. */
  dataFile: string
}

/** Units 0–9 with printed page ranges. "Más ejercicios" and "Más gramática" are excluded. */
export const AULA_COURSE: CourseDefinition = {
  sourceId: AULA_SOURCE_ID,
  title: 'Aula Internacional Plus 1',
  units: [
    { unit: 0, title: 'En el aula', firstPage: 10, lastPage: 13 },
    { unit: 1, title: 'Nosotros y nosotras', firstPage: 14, lastPage: 27 },
    { unit: 2, title: 'Quiero aprender español', firstPage: 28, lastPage: 41 },
    { unit: 3, title: '¿Dónde está Santiago?', firstPage: 42, lastPage: 55 },
    { unit: 4, title: '¿Cuál prefieres?', firstPage: 56, lastPage: 69 },
    { unit: 5, title: 'Tus amigos son mis amigos', firstPage: 70, lastPage: 83 },
    { unit: 6, title: 'Día a día', firstPage: 84, lastPage: 97 },
    { unit: 7, title: '¡A comer!', firstPage: 98, lastPage: 111 },
    { unit: 8, title: 'El barrio ideal', firstPage: 112, lastPage: 125 },
    { unit: 9, title: '¿Sabes conducir?', firstPage: 126, lastPage: 139 },
  ],
  dataFile: join(import.meta.dir, '../../../prisma/course/aula-internacional-plus-1.txt'),
}
