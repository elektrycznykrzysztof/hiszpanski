-- CreateEnum
CREATE TYPE "Direction" AS ENUM ('ES_PL', 'PL_ES');

-- CreateEnum
CREATE TYPE "SessionKind" AS ENUM ('LEARN', 'REVIEW', 'PRACTICE');

-- CreateEnum
CREATE TYPE "SessionStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'ABANDONED');

-- CreateEnum
CREATE TYPE "SessionItemKind" AS ENUM ('PRIMARY', 'CORRECTION', 'ENCORE');

-- CreateEnum
CREATE TYPE "SessionItemStatus" AS ENUM ('PENDING', 'CHECKED', 'GRADED');

-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('PENDING', 'PROCESSING', 'READY', 'FAILED');

-- CreateTable
CREATE TABLE "counters" (
    "name" TEXT NOT NULL,
    "value" INTEGER NOT NULL,

    CONSTRAINT "counters_pkey" PRIMARY KEY ("name")
);

-- CreateTable
CREATE TABLE "lessons" (
    "id" SERIAL NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lessons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vocabulary_entries" (
    "id" SERIAL NOT NULL,
    "spanish" TEXT NOT NULL,
    "polish" TEXT NOT NULL,
    "spanish_key" TEXT NOT NULL,
    "polish_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vocabulary_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lesson_entries" (
    "lesson_id" INTEGER NOT NULL,
    "entry_id" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "added_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lesson_entries_pkey" PRIMARY KEY ("lesson_id","entry_id")
);

-- CreateTable
CREATE TABLE "cards" (
    "id" SERIAL NOT NULL,
    "entry_id" INTEGER NOT NULL,
    "direction" "Direction" NOT NULL,

    CONSTRAINT "cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_states" (
    "card_id" INTEGER NOT NULL,
    "introduced_at" TIMESTAMPTZ(3),
    "repetitions" INTEGER NOT NULL DEFAULT 0,
    "interval_days" INTEGER NOT NULL DEFAULT 0,
    "ease_factor" DOUBLE PRECISION NOT NULL DEFAULT 2.5,
    "due_day" DATE,
    "last_reviewed_at" TIMESTAMPTZ(3),
    "error_count" INTEGER NOT NULL DEFAULT 0,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "review_states_pkey" PRIMARY KEY ("card_id")
);

-- CreateTable
CREATE TABLE "review_events" (
    "id" SERIAL NOT NULL,
    "card_id" INTEGER NOT NULL,
    "session_id" INTEGER,
    "session_item_id" INTEGER,
    "quality" INTEGER NOT NULL,
    "answer" TEXT NOT NULL,
    "verdict" TEXT NOT NULL,
    "overridden" BOOLEAN NOT NULL DEFAULT false,
    "affects_schedule" BOOLEAN NOT NULL,
    "previous_interval" INTEGER,
    "next_interval" INTEGER,
    "previous_ease" DOUBLE PRECISION,
    "next_ease" DOUBLE PRECISION,
    "next_due_day" DATE,
    "answered_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "review_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "study_sessions" (
    "id" SERIAL NOT NULL,
    "kind" "SessionKind" NOT NULL,
    "status" "SessionStatus" NOT NULL DEFAULT 'ACTIVE',
    "stage" INTEGER NOT NULL,
    "lesson_id" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "completed_at" TIMESTAMPTZ(3),

    CONSTRAINT "study_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session_items" (
    "id" SERIAL NOT NULL,
    "session_id" INTEGER NOT NULL,
    "card_id" INTEGER NOT NULL,
    "stage" INTEGER NOT NULL,
    "kind" "SessionItemKind" NOT NULL,
    "position" INTEGER NOT NULL,
    "status" "SessionItemStatus" NOT NULL DEFAULT 'PENDING',
    "answer" TEXT,
    "check_result" JSONB,
    "checked_at" TIMESTAMPTZ(3),
    "quality" INTEGER,
    "graded_at" TIMESTAMPTZ(3),

    CONSTRAINT "session_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "time_zone" TEXT NOT NULL DEFAULT 'Europe/Warsaw',
    "reminder_enabled" BOOLEAN NOT NULL DEFAULT true,
    "reminder_time" TEXT NOT NULL DEFAULT '19:00',

    CONSTRAINT "settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_subscriptions" (
    "id" SERIAL NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_sent_day" DATE,

    CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pronunciation_assets" (
    "id" SERIAL NOT NULL,
    "key" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "variant" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "voice" TEXT NOT NULL,
    "rate" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "status" "AssetStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_until" TIMESTAMPTZ(3),
    "last_error" TEXT,
    "byte_size" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pronunciation_assets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "lessons_number_key" ON "lessons"("number");

-- CreateIndex
CREATE INDEX "vocabulary_entries_polish_key_idx" ON "vocabulary_entries"("polish_key");

-- CreateIndex
CREATE UNIQUE INDEX "vocabulary_entries_spanish_key_polish_key_key" ON "vocabulary_entries"("spanish_key", "polish_key");

-- CreateIndex
CREATE INDEX "lesson_entries_entry_id_idx" ON "lesson_entries"("entry_id");

-- CreateIndex
CREATE UNIQUE INDEX "lesson_entries_lesson_id_position_key" ON "lesson_entries"("lesson_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "cards_entry_id_direction_key" ON "cards"("entry_id", "direction");

-- CreateIndex
CREATE INDEX "review_states_due_day_idx" ON "review_states"("due_day");

-- CreateIndex
CREATE INDEX "review_states_introduced_at_idx" ON "review_states"("introduced_at");

-- CreateIndex
CREATE UNIQUE INDEX "review_events_session_item_id_key" ON "review_events"("session_item_id");

-- CreateIndex
CREATE INDEX "review_events_card_id_answered_at_idx" ON "review_events"("card_id", "answered_at");

-- CreateIndex
CREATE INDEX "review_events_session_id_idx" ON "review_events"("session_id");

-- CreateIndex
CREATE INDEX "study_sessions_status_idx" ON "study_sessions"("status");

-- CreateIndex
CREATE INDEX "session_items_session_id_status_position_idx" ON "session_items"("session_id", "status", "position");

-- CreateIndex
CREATE UNIQUE INDEX "push_subscriptions_endpoint_key" ON "push_subscriptions"("endpoint");

-- CreateIndex
CREATE UNIQUE INDEX "pronunciation_assets_key_key" ON "pronunciation_assets"("key");

-- CreateIndex
CREATE INDEX "pronunciation_assets_status_next_attempt_at_idx" ON "pronunciation_assets"("status", "next_attempt_at");

-- AddForeignKey
ALTER TABLE "lesson_entries" ADD CONSTRAINT "lesson_entries_lesson_id_fkey" FOREIGN KEY ("lesson_id") REFERENCES "lessons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_entries" ADD CONSTRAINT "lesson_entries_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "vocabulary_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cards" ADD CONSTRAINT "cards_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "vocabulary_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_states" ADD CONSTRAINT "review_states_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_events" ADD CONSTRAINT "review_events_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_events" ADD CONSTRAINT "review_events_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "study_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_events" ADD CONSTRAINT "review_events_session_item_id_fkey" FOREIGN KEY ("session_item_id") REFERENCES "session_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_sessions" ADD CONSTRAINT "study_sessions_lesson_id_fkey" FOREIGN KEY ("lesson_id") REFERENCES "lessons"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_items" ADD CONSTRAINT "session_items_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "study_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_items" ADD CONSTRAINT "session_items_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Seed singleton rows
INSERT INTO "counters" ("name", "value") VALUES ('lesson_number', 0);
INSERT INTO "settings" ("id") VALUES (1);
