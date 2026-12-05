# Frontend API & WebSocket Contract

[API and voice protocol](api.md) · [Database](database.md) · [Operations](operations.md)

Samvaad exposes **one single canonical API surface** under `/api/*`. All additive capabilities (Render warmup, custom researched topics, resume/viva PDF ingestion, `120..900`s custom durations, mode-specific `V2_RUBRICS`, and real-time SSE streams) extend existing endpoints safely without breaking untouched `v2` UI screens. **No frontend UI files have been altered.**

All authenticated endpoints require a Supabase session cookie; all `POST` and `DELETE` endpoints enforce same-origin `Origin === APP_ORIGIN` checks and return `{ error: { code, message, retryable } }` on failure with `Cache-Control: private, no-store`.

---

## 1. Setup & Gateway Warmup

### `GET /api/practice-options`

Triggers a non-blocking Render Free Tier gateway warmup on page load and returns both existing setup fields and extended capabilities.

Response `200`:

```json
{
  "contractVersion": 2,
  "gateway": {
    "enabled": true,
    "ready": false,
    "stage": "warming_gateway",
    "estimatedSeconds": 35
  },
  "presetDurations": [180, 300],
  "durationRange": { "min": 120, "max": 900, "step": 60 },
  "customTopics": [
    {
      "id": "uuid",
      "title": "...",
      "category": "Education",
      "description": "...",
      "isCustom": false,
      "status": "ready",
      "researchBrief": null,
      "researchError": null
    }
  ],
  "documents": [
    {
      "id": "uuid",
      "kind": "resume",
      "filename": "candidate_cv.pdf",
      "mimeType": "application/pdf",
      "byteSize": 84210,
      "status": "ready",
      "pageCount": 2,
      "structuredSummary": { "kind": "resume", "...": "..." },
      "errorMessage": null,
      "createdAt": "...",
      "updatedAt": "..."
    }
  ],
  "modes": [
    {
      "id": "interview",
      "label": "Interview",
      "description": "...",
      "available": true,
      "unavailableReason": null,
      "topics": [],
      "durations": [180, 300],
      "rubricVersion": "interview-v1",
      "supportsCustomTopic": true,
      "supportsDocument": "resume",
      "supportsInterviewTrack": true,
      "v2RubricVersion": "interview-job-v2"
    }
  ],
  "quota": { "limit": 10, "remaining": 9, "resetsAt": "..." }
}
```

### `POST /api/voice-warmup` & `GET /api/voice-warmup`

- `POST /api/voice-warmup` (same-origin): starts a non-blocking gateway `/health` wake-up ping immediately and returns `{ gateway }`.
- `GET /api/voice-warmup`: awaits the current readiness check and returns `{ gateway: { enabled, ready, stage: "ready" | "warming_gateway" | "disabled", estimatedSeconds } }`.

Display `VOICE_WARMING` or `warming_gateway` gracefully in UI (_"Voice room is warming up (~35s on Render Free Tier) — your timer has not started yet"_).

---

## 2. Topics & Live Research (`/api/topics`)

- `GET /api/topics` (public): returns up to 5 curated active topics (`{ topics }`).
- `GET /api/topics?scope=mine` (authenticated): returns curated + owned custom topics (`{ topics }`).
- `POST /api/topics` (authenticated, same-origin): creates or reuses a custom topic for the signed-in user and starts async `topic_research` (`{ topic, job }`).

Request JSON:

```json
{
  "title": "Should sovereign AI compute be subsidized in India?",
  "description": "Optional extra focus or framing",
  "category": "Policy"
}
```

- `GET /api/topics/{id}` (authenticated owner or global topic): returns `{ topic }` with `status: "queued" | "researching" | "ready" | "failed"` and `researchBrief` once complete.

---

## 3. Resume & Viva Study PDF Uploads (`/api/documents`)

- `GET /api/documents` (authenticated): lists active user documents (`resume`, `viva_material`).
- `POST /api/documents` (authenticated, same-origin, `multipart/form-data`):
  - Form field `kind`: `"resume"` (for `interview`) or `"viva_material"` (for `viva`)
  - Form field `file`: `.pdf` (max 10 MB), `.txt`, or `.md`
  - Returns `201 { document, job }`; image-only PDFs fail extraction cleanly with `DOCUMENT_EMPTY`.
- `GET /api/documents/{id}` & `DELETE /api/documents/{id}` (authenticated owner, same-origin on DELETE): returns `{ document }` or deletes file from Supabase Storage and scrubs extracted text/summary (`{ deleted: true, id }`).

---

## 4. Real-Time Job & Session Progress SSE (`/api/jobs/{id}/events`, `/api/sessions/{id}/events`)

- `GET /api/jobs/{id}`: current job JSON.
- `GET /api/jobs/{id}/events` & `GET /api/sessions/{id}/events`: return `text/event-stream` with `event: update`, `event: done`, `event: timeout` (`{ "reconnect": true }` at 55s), and `event: error`, plus 10s `: keepalive` comments.

Stage keys in [practice-mode.ts](../src/lib/domain/practice-mode.ts): `queued`, `warming_gateway`, `extracting_document`, `researching_topic`, `synthesizing_brief`, `synthesizing_opening`, `analyzing_session`, `polishing_arguments`, `ready`, `failed`.

---

## 5. Session Creation (`POST /api/sessions`)

Requires `Idempotency-Key` UUID header. Unified `samvaadSetupSchema` supports both minimal legacy setup and full extended setup:

```json
{
  "topicId": "uuid",
  "difficulty": "standard",
  "durationSeconds": 420,
  "mode": "interview",
  "interviewTrack": "job",
  "documentId": "uuid-of-ready-resume",
  "rubricTier": "v2",
  "sessionContext": {
    "targetRole": "Backend Engineer",
    "companyContext": "Fintech payments team",
    "interviewPurpose": "System design & ownership behavioral screen",
    "stance": "for",
    "audience": "Engineering hiring panel",
    "goal": "Demonstrate production incident ownership",
    "notes": "Focus on distributed locking and Postgres tuning"
  }
}
```

Mode validation & rubric rules:

- Minimal legacy payload (`{ topicId, difficulty, durationSeconds, mode }` without `rubricTier: "v2"`, track, document, or context) preserves legacy `v1` rubrics so existing UI components remain intact.
- Extended setup (or `rubricTier: "v2"`) selects calibrated mode-specific `V2_RUBRICS`:
  - `interview` + `interviewTrack: "job"` (requires `targetRole` or `documentId`): `interview-job-v2`
  - `interview` + `interviewTrack: "general"` (or omitted): `interview-general-v2`
  - `viva` (optional `viva_material` `documentId`): `viva-v2`
  - `debate` (uses `stance` + `TopicBrief`; returns `argumentPolishes`): `debate-v2`
  - `group_discussion` (3 distinct AI peers `peer_a`/`peer_b`/`peer_c` + light `moderator` + silent reviewer `observerNotes`): `gd-v2`
  - `presentation` (`audience` + protected `2/3` delivery window + `phase: "qa"` event + silent reviewer `observerNotes`): `presentation-v2`
- Duration must satisfy `120 <= durationSeconds <= 900` and `durationSeconds % 60 === 0` (including `180` and `300` presets).

---

## 6. WebSocket Protocol (`samvaad-speech-v1`) & Completed Reports

- Expanded `state.actor` values: `"student" | "coach" | "moderator" | "peer_a" | "peer_b" | "peer_c" | "interviewer" | "examiner" | "opponent" | "audience"`.
- New `phase` event on presentations: `{ "type": "phase", "phase": "qa", "message": "..." }` at two-thirds elapsed duration.
- `ready.remainingMilliseconds` up to `900000`.
- Completed reports from `GET /api/sessions/{id}` expose `interviewTrack`, `documentId`, `sessionContext`, `argumentPolishes`, `observerNotes`, and per-dimension `notApplicable?: boolean` (stored as `NULL` in Postgres `session_feedback` and serialized as `0` in JSON alongside `notApplicable: true` so unreached dimensions never depress the overall score).
