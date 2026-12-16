# Pronunciation audio (Azure Neural TTS + browser fallback)

Flashcards play pre-generated MP3 recordings served by the app. Azure Speech is used only to
create them, in the background, after an import is committed. Without an Azure key everything
works with the browser's own voice (Web Speech API).

## Configuration (`.env`)

```
TTS_PROVIDER=azure            # azure | browser (browser = never call Azure, browser voices only)
AZURE_SPEECH_KEY=             # backend only; never sent to the browser, logs or API responses
AZURE_SPEECH_REGION=westeurope   # region of YOUR Speech resource
TTS_SPANISH_VOICE=es-ES-AlvaroNeural
TTS_NORMAL_RATE=1.0
TTS_SLOW_RATE=0.85
TTS_CACHE_ENABLED=true        # false = no generation, no MP3 files, browser voice, no paid calls
TTS_STORAGE_PATH=/data/audio  # named Docker volume "audio-data"
TTS_FALLBACK=browser          # anything else disables the browser voice fallback
```

Behaviour matrix:

| Situation | Synthesis | Serving existing MP3 | Fallback |
| --- | --- | --- | --- |
| `azure`, key + region, cache on | yes (background) | yes | browser voice if a file is missing |
| `azure`, key or region missing | **no Azure calls** | yes (files made earlier) | browser voice |
| `TTS_PROVIDER=browser` | no | no | browser voice only |
| `TTS_CACHE_ENABLED=false` | no | no | browser voice only |

To enable Azure: create a *Speech* resource in the Azure portal, copy *Key 1* and the
*Location/Region* into `.env`, then `docker compose up -d` (recreates the app container).
Open a lesson and click „Uzupełnij brakujące nagrania” to create recordings for material
imported earlier — no re-import needed. The same button is used after changing the voice or
rates (they are part of the recording key, so new files are created).

## Costs and data sent

Azure bills neural TTS per synthesised character (a free tier exists). Check the current
prices at <https://azure.microsoft.com/pricing/details/speech/>. Each **unique** Spanish text
is synthesised **twice** (normal and slow), once ever: cost ≈ 2 × number of characters of
unique Spanish texts. Re-imports, playback, a second translation of the same phrase, restarts
with the volume kept, and SSML downloads cause **zero** additional requests.

Only the Spanish text (inside an SSML document) is sent. Translations, answers, statistics and
lesson names are never sent. The import preview shows how many recordings are missing and
warns about the cost; preview and cancel never trigger synthesis.

## Recording key and files

`key = SHA-256(JSON.stringify([1, "azure", "es-ES", voice, rate, "audio-24khz-48kbitrate-mono-mp3", text]))`

where `text` is the Spanish text in NFC after trimming (case, accents and punctuation kept).
The JSON array is an unambiguous serialisation. Lesson number, direction and translation are
not part of the key. Files are stored as `<key>.mp3` in `TTS_STORAGE_PATH`.

## Pipeline

1. **Enqueue** — in the import transaction, one `pronunciation_assets` row per variant is
   inserted with `ON CONFLICT (key) DO NOTHING`. Two parallel imports cannot duplicate jobs.
2. **Worker** — `AudioWorker` runs inside the app process (no extra queue service). It wakes
   after each commit and polls every 3 s. Jobs are claimed atomically
   (`FOR UPDATE SKIP LOCKED`, 2-minute lock, `attempts + 1`); jobs whose lock expired (crash,
   restart) are claimed again, so unfinished work resumes after a restart.
3. **Existing file check** — if `<key>.mp3` already exists and is non-empty, the job is marked
   ready without calling Azure.
4. **Request** — `POST https://{region}.tts.speech.microsoft.com/cognitiveservices/v1` with
   `Ocp-Apim-Subscription-Key`, `Content-Type: application/ssml+xml`,
   `X-Microsoft-OutputFormat: audio-24khz-48kbitrate-mono-mp3` and
   `User-Agent: hiszpanski-learning-app/1.0`. One document per variant, e.g.:
   ```xml
   <speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="es-ES"><voice name="es-ES-AlvaroNeural"><prosody rate="0.85">¿Cómo te llamas?</prosody></voice></speak>
   ```
   Exactly one utterance, no breaks; text escaped like the lesson export.
5. **Validation and storage** — HTTP 200, `audio/mpeg` and MP3 signature (ID3 or frame sync,
   ≥ 128 bytes) are required; the body is written to a temporary file and atomically renamed.
   Anything else never becomes `READY`.
6. **Errors** — concurrency `TTS_CONCURRENCY` (2), timeout `TTS_TIMEOUT_MS` (15 s).
   - 429, 5xx, network errors, timeouts: retried with exponential backoff (2 s, 4 s, 8 s … max
     5 min) or `Retry-After` if longer, up to `TTS_MAX_ATTEMPTS` (5), then `FAILED`.
   - 401/403: the job is `FAILED` with an `auth:` error and the worker pauses; the lesson page
     shows a configuration hint. The import itself is never rolled back.
   - Other 4xx or invalid audio: `FAILED`.
   „Uzupełnij brakujące nagrania” resets failed jobs, re-queues variants whose file was
   deleted, and resumes the worker.

The lesson page shows ready / missing (queued, failed) counts.

## Playback (browser)

`apps/web/src/features/audio/pronunciation-player.ts` (framework-free, unit-tested) +
`PronunciationControls.vue`:

- „Normalnie” → `GET /api/audio/entries/:entryId/normal`; „Wolniej” → `…/slow` (the slow MP3;
  playback speed is never changed in the player); „Powtórz” plays the last chosen variant
  twice with a 1.5 s pause, using the same file. Default variant: normal.
- The API takes only the entry id and `normal|slow`; the server computes the key and path
  (no client paths or texts). It never synthesises. Range requests are supported (iOS Safari).
- A new click or changing the card stops playback and cancels a pending repeat.
- ES→PL: available immediately. PL→ES: enabled only after „Sprawdź” or „Nie wiem” (also for
  reviews and corrections).
- If the file is missing or cannot be played and `TTS_FALLBACK=browser`: `speechSynthesis`
  with `SpeechSynthesisUtterance`; voices from `getVoices()` (waiting for `voiceschanged`),
  preferring `es-ES`, then any `es-*`. The UI says when the substitute voice is used. With no
  Spanish voice it shows „Brak dostępnej wymowy” and learning continues. Audio never affects
  grades or schedules.
- Recordings play on any device that can reach the app server, even when Azure is
  unreachable. There is no offline mode.

## Backup and restore of recordings

Recordings live in the `audio-data` volume, assets metadata in PostgreSQL. Back up and restore
both together (see [deployment.md](deployment.md#backup-and-restore)). If only the database is
restored, missing files are detected (status counts check the files) and can be regenerated
with „Uzupełnij brakujące nagrania”; if only the volume is restored, existing files are reused
without Azure calls.

## Tests

`apps/api/test/unit/audio-unit.test.ts` and `apps/api/test/integration/audio.test.ts` use a
fake Azure `fetch` — no real key and no paid calls. They cover 4 phrases → 8 files, zero extra
calls on re-import/playback/second translation/restart, regeneration of one deleted file,
parallel imports, 401, 429 + `Retry-After`, invalid audio, missing key, browser mode, Range
requests, and that SSML downloads never call Azure. **Real Azure synthesis was not tested.**
