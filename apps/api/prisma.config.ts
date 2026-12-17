import { defineConfig } from 'prisma/config'

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // `prisma generate` (Docker build) runs without a database; migrate commands require DATABASE_URL.
  datasource: { url: process.env.DATABASE_URL ?? '' },
})
