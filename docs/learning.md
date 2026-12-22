# Learning flow and spaced repetition

This document separates three things: **(A)** the public SM-2 algorithm variant used for
scheduling, **(B)** this app's own session rules, and **(C)** this app's own priority ranking
for review sessions. The app does not claim compatibility with any current commercial
SuperMemo algorithm.

## Cards

Each pair has two independent directional cards: `ES_PL` (show Spanish, type Polish) and
`PL_ES` (show Polish, type Spanish). Each has its own `review_states` row and history, so a
mistake in one direction never changes the other. A new card has EF = 2.5, repetitions = 0,
interval = 0 and `introduced_at = NULL`; it is not part of scheduled reviews until it has been
graded in a learning stage.

## (A) SM-2 variant — scheduling rules

Grades: „Nie wiem” q = 0, „Błąd” q = 2, „Trudne” q = 3, „Dobrze” q = 4, „Łatwe” q = 5.

For the first scheduled grade of a presentation (`modules/scheduling/sm2.ts`):

- q ≥ 3: `repetitions += 1`; interval = 1 day for the first success, 6 days for the second,
  otherwise `ceil(previousIntervalDays * previousEaseFactor)`.
- q < 3: `repetitions = 0`, interval = 1 (due tomorrow); the card also goes to the
  correction queue of the current session.
- Then: `nextEaseFactor = max(1.3, previousEaseFactor + 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))`
  (rounded to 6 decimals to avoid floating-point drift).
- `due_day = answer day + interval`, where the answer day is the calendar day in the user's
  time zone (default `Europe/Warsaw`). Events are stored in UTC. A DST change does not shift
  due days because only calendar days are compared.

Example from a new card with grades 4, 4, 4: intervals 1, 6, 15 days (`ceil(6 × 2.5)`), EF
stays 2.5. A later grade 2 resets repetitions to 0, due tomorrow, EF 2.5 → 2.18.

## (B) Session rules (app-specific)

Only **one grade per scheduled presentation** touches SM-2:

| Presentation | Updates SM-2? |
| --- | --- |
| Stage 1/2 primary item of a card not yet introduced | yes (introduces the card) |
| Stage 3 primary item of a card due today or earlier, first time in this session | yes |
| Corrections (re-asks after q < 3) | no — history only |
| Encore after a lesson ("dogrywka") | no |
| Optional mixed practice, or a known card practised before its due day | no |

All answers are stored in `review_events` with `affects_schedule` true/false.
`error_count`, `attempt_count` and `last_reviewed_at` are updated for every answer.

### Stage 1 — Spanish → Polish
All not-yet-introduced `ES_PL` cards of the lesson, one at a time, in lesson order.

### Stage 2 — Polish → Spanish
All not-yet-introduced `PL_ES` cards of the lesson, shuffled (injected random source).

After a later import into a finished lesson, stages 1 and 2 contain only the new cards;
earlier results are untouched. Pairs already learnt through another lesson are not new.

### Stage 3 — review of all lessons
Started automatically after stage 2 and independently from the home screen („Powtórz
teraz”). It includes due cards from every lesson (including the lesson just finished). If
nothing is due the user sees the next due day and may start optional mixed practice
(up to 20 cards, most difficult first, never changes schedules).

### Corrections
A grade below 3 inserts a `CORRECTION` item of the same card after three other pending
cards of the same stage (or at the end of a short queue), moved one step further if it would
sit next to the other direction of the same pair. A stage ends only when every item, including
corrections, has been passed (a correction failed again is re-queued again).

### Answer checking (`modules/answers/answer-check.ts`)
- Case-insensitive, whitespace collapsed, punctuation and symbols trimmed **only at the
  edges** (including ¿ and ¡); inner characters stay significant.
- Known variants: any stored answer for the identical question (same Spanish text for
  ES→PL, same Polish text for PL→ES) is accepted.
- Spanish answers missing á é í ó ú ü or with n instead of ñ pass with verdict `accent`,
  the suggested grade stays 4 and the correct spelling is highlighted. Other typos are not
  accepted automatically; the user can accept an equivalent translation manually
  („Uznaj moją odpowiedź”) before grading.
- The suggested grade can be changed before moving on; grades below 3 require a correction.

### Encore
After stage 2 of a lesson, cards that were failed in this session are appended to stage 3
as `ENCORE` items (max 10, only if fewer than 50 cards are due). They never move schedules.

### Word-list changes during a session

Adding a word to a lesson puts it in the next learning session of that lesson, also when the
lesson was completed. Removing a word drops its unanswered questions from running sessions
without a grade (from review/practice sessions too when no other lesson has it). Editing a
word turns its open question into the corrected one, unanswered and without a penalty; graded
answers stay as they were. Other devices get `409` with the new state and show the change.

Deleting a whole lesson ends its learning session. Questions about pairs that no lesson uses any
more disappear from a running review or practice without a grade.

### Resume rules
Every step is stored: stage, queue order (`position`), corrections, current item (first
non-graded by position) and the check result of a checked-but-ungraded item. „Przerwij i
zapisz” just leaves the page. Reloading, another device or a container restart shows the same
first unfinished question; a checked answer is shown with its evaluation. Starting a different
session marks the previous active one `ABANDONED` (grades already saved remain).
Every write carries the session `version`; stale tabs get `409` and the current state;
retries of an already applied grade return the stored state without counting again.

## (C) Stage 3 card selection and ranking (app-specific)

Candidates: introduced cards with `due_day ≤ today`. At most **50 distinct cards** per
session (corrections do not take extra slots; the limit is not a quota to fill).

For each candidate (`modules/scheduling/review-ranking.ts`):

```
relativeDelay   = min(daysOverdue / max(intervalDays, 1), 3)
recentErrorRate = failed / attempts among the last 5 answers (0 if none)
easeDifficulty  = (2.5 - min(EF, 2.5)) / 1.2           # 0 … 1
priority        = 1.0 * relativeDelay + 1.5 * recentErrorRate + 1.0 * easeDifficulty
```

Ties: earlier due day → longer since last answer → lower card id.

If more cards are due than fit, 10 % of the slots (5 of 50) are reserved for the least
recently answered cards not chosen by priority, so no card is starved. The remaining due
cards stay due and are shown on the home screen and in the session summary; the next session
picks them up. The final order avoids placing two directions of the same pair next to each
other whenever another order exists.

## Session summary
First-attempt result (primary items only) is shown separately from the result after
corrections, together with the number of corrections, the hardest pairs (most failures) and
the upcoming due days of the cards practised.

## Worked example

Import 4 pairs on Monday 2 March (Warsaw). Stage 1: „Buenos días” answered wrongly (q = 2):
due Tuesday, re-asked after 3 other cards. The other three ES→PL cards: q = 4, due Tuesday.
Stage 2 (shuffled): „¿Cómo te llamas?” answered „como te llamas” → verdict `accent`, q = 4.
Stage 3: nothing due yet, so the encore asks „Buenos días” once more (no schedule change).
Tuesday: „Powtórz teraz” → 8 due cards; all q = 4 → next due Monday 9 March (6 days). On
9 March, q = 4 again → 15 days → due 24 March.
