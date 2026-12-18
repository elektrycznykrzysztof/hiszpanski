-- CreateEnum
CREATE TYPE "LessonItemOrigin" AS ENUM ('SOURCE', 'MANUAL');

-- CreateEnum
CREATE TYPE "LessonItemStatus" AS ENUM ('ACTIVE', 'REMOVED');

-- AlterTable
ALTER TABLE "lesson_entries" DROP CONSTRAINT "lesson_entries_pkey",
ADD COLUMN     "edited" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "id" SERIAL NOT NULL,
ADD COLUMN     "last_request_id" TEXT,
ADD COLUMN     "origin" "LessonItemOrigin" NOT NULL DEFAULT 'MANUAL',
ADD COLUMN     "source_key" TEXT,
ADD COLUMN     "status" "LessonItemStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0,
ADD CONSTRAINT "lesson_entries_pkey" PRIMARY KEY ("id");

-- CreateIndex
CREATE UNIQUE INDEX "lesson_entries_lesson_id_entry_id_key" ON "lesson_entries"("lesson_id", "entry_id");

-- CreateIndex
CREATE UNIQUE INDEX "lesson_entries_lesson_id_source_key_key" ON "lesson_entries"("lesson_id", "source_key");


-- Existing course rows become source items with a stable key: unit|spanish key|polish key.
UPDATE "lesson_entries" le
SET "origin" = 'SOURCE',
    "source_key" = l."source_unit" || '|' || v."spanish_key" || '|' || v."polish_key"
FROM "lessons" l, "vocabulary_entries" v
WHERE l."id" = le."lesson_id" AND v."id" = le."entry_id" AND l."source_id" IS NOT NULL;
