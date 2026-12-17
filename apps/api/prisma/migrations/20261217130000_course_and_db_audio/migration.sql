-- AlterEnum
ALTER TYPE "AssetStatus" ADD VALUE 'UNCERTAIN';

-- AlterTable
ALTER TABLE "lesson_entries" ADD COLUMN     "source_page" INTEGER;

-- AlterTable
ALTER TABLE "lessons" ADD COLUMN     "source_id" TEXT,
ADD COLUMN     "source_unit" INTEGER;

-- Old file-based assets (two variants per text) are dropped; the MP3 files stay on disk
-- and are imported into the database by the legacy importer without new synthesis.
DELETE FROM "pronunciation_assets";

-- AlterTable
ALTER TABLE "pronunciation_assets" DROP COLUMN "variant",
ADD COLUMN     "audio" BYTEA,
ADD COLUMN     "checksum" TEXT,
ADD COLUMN     "ready_at" TIMESTAMPTZ(3),
ADD COLUMN     "request_sent_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "settings" ADD COLUMN     "audio_paused_reason" TEXT;

-- AlterTable
ALTER TABLE "vocabulary_entries" ADD COLUMN     "audio_asset_id" INTEGER,
ADD COLUMN     "needs_review" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "speech_text" TEXT;

UPDATE "vocabulary_entries" SET "speech_text" = regexp_replace(btrim("spanish"), '\s+', ' ', 'g');
ALTER TABLE "vocabulary_entries" ALTER COLUMN "speech_text" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "lessons_source_id_source_unit_key" ON "lessons"("source_id", "source_unit");

-- AddForeignKey
ALTER TABLE "vocabulary_entries" ADD CONSTRAINT "vocabulary_entries_audio_asset_id_fkey" FOREIGN KEY ("audio_asset_id") REFERENCES "pronunciation_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

