-- Course units are split into lessons of at most 25 pairs; existing course lessons become part 1.
ALTER TABLE "lessons" ADD COLUMN "source_part" INTEGER;

UPDATE "lessons" SET "source_part" = 1 WHERE "source_id" IS NOT NULL;

DROP INDEX "lessons_source_id_source_unit_key";

CREATE UNIQUE INDEX "lessons_source_id_source_unit_source_part_key" ON "lessons"("source_id", "source_unit", "source_part");
