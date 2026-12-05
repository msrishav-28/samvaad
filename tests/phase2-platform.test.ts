import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { z } from "zod";
import {
  calculateOverallScore,
  samvaadSetupSchema,
  scorecardModelSchema,
  validateScorecard,
  type Transcript,
} from "../src/lib/domain/samvaad";
import { rubricVersion } from "../src/lib/domain/practice-mode";
import {
  extractPlainText,
  validateDocumentBytes,
} from "../src/lib/server/documents";
import { synthesizeTopicBrief } from "../src/lib/server/research";
import { scoreTranscript } from "../src/lib/server/scoring";

/** Build a valid spec-compliant PDF 1.4 buffer containing literal ASCII text for unpdf parsing tests. */
function buildMinimalPdf(line: string): Uint8Array {
  const escaped = line
    .replaceAll("\\", "\\\\")
    .replaceAll("(", "\\(")
    .replaceAll(")", "\\)");
  const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`;
  const objects = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
    "3 0 obj << /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /MediaBox [0 0 612 792] /Contents 5 0 R >> endobj\n",
    "4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
    `5 0 obj << /Length ${Buffer.byteLength(stream, "ascii")} >>\nstream\n${stream}\nendstream endobj\n`,
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, "ascii"));
    body += obj;
  }
  const xrefStart = Buffer.byteLength(body, "ascii");
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    xref += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  const trailer = `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(body + xref + trailer, "ascii"));
}

describe("Phase 2 domain, PDF extraction, research & scoring calibration", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("validates PDF & plain text magic bytes and extracts real PDF text via unpdf", async () => {
    const pdfBytes = buildMinimalPdf(
      "Distributed locks, Postgres advisory locks, and idempotency keys in production APIs.",
    );
    const meta = validateDocumentBytes(
      pdfBytes,
      "application/pdf",
      "resume.pdf",
    );
    expect(meta.mimeType).toBe("application/pdf");
    expect(meta.sha256).toHaveLength(64);

    const extracted = await extractPlainText(pdfBytes, "application/pdf");
    expect(extracted.pageCount).toBe(1);
    expect(extracted.text).toContain("Distributed locks");
    expect(extracted.text).toContain("idempotency keys");

    // Reject forged .pdf without %PDF- signature
    expect(() =>
      validateDocumentBytes(
        new Uint8Array(Buffer.from("not actually a pdf")),
        "application/pdf",
        "fake.pdf",
      ),
    ).toThrow();

    // Reject scanned/empty PDF or tiny text under 30 chars
    const emptyPdf = buildMinimalPdf("Too short");
    await expect(
      extractPlainText(emptyPdf, "application/pdf"),
    ).rejects.toMatchObject({ code: "DOCUMENT_EMPTY" });
  });

  it("enforces unified setup constraints for job vs general interviews, viva PDFs, and custom durations", () => {
    const topicId = randomUUID();
    const docId = randomUUID();

    // Custom duration 7 min (420s) + Job interview with resume works
    expect(
      samvaadSetupSchema.safeParse({
        topicId,
        difficulty: "standard",
        durationSeconds: 420,
        mode: "interview",
        interviewTrack: "job",
        documentId: docId,
        sessionContext: { targetRole: "Backend Engineer" },
      }).success,
    ).toBe(true);

    // Job interview requires either targetRole or uploaded resume
    expect(
      samvaadSetupSchema.safeParse({
        topicId,
        difficulty: "standard",
        durationSeconds: 180,
        mode: "interview",
        interviewTrack: "job",
      }).success,
    ).toBe(false);

    // General interview works without a resume
    expect(
      samvaadSetupSchema.safeParse({
        topicId,
        difficulty: "gentle",
        durationSeconds: 300,
        mode: "interview",
        interviewTrack: "general",
        sessionContext: { interviewPurpose: "MBA university admissions" },
      }).success,
    ).toBe(true);

    // PDF attachment rejected on non-interview/non-viva modes
    expect(
      samvaadSetupSchema.safeParse({
        topicId,
        difficulty: "standard",
        durationSeconds: 300,
        mode: "debate",
        documentId: docId,
      }).success,
    ).toBe(false);

    // Non-60s duration rejected, 2m..15m (120..900) accepted
    expect(
      samvaadSetupSchema.safeParse({
        topicId,
        difficulty: "standard",
        durationSeconds: 120,
        mode: "presentation",
      }).success,
    ).toBe(true);
    expect(
      samvaadSetupSchema.safeParse({
        topicId,
        difficulty: "standard",
        durationSeconds: 900,
        mode: "viva",
        documentId: docId,
      }).success,
    ).toBe(true);
    expect(
      samvaadSetupSchema.safeParse({
        topicId,
        difficulty: "standard",
        durationSeconds: 210,
        mode: "debate",
      }).success,
    ).toBe(false);
  });

  it("eliminates the 33/100 penalty via notApplicable scoring on unreached rubric dimensions", async () => {
    vi.stubEnv("REASONING_PROVIDER", "custom");
    vi.stubEnv("REASONING_BASE_URL", "https://score.example.test/v1");
    vi.stubEnv("REASONING_API_KEY", "synthetic");
    vi.stubEnv("REASONING_MODEL", "synthetic");

    const transcript: Transcript = {
      raw: "interviewer: Tell me about your system.\nstudent: We used PostgreSQL advisory locks to prevent double billing on retries. Keying transaction-scoped locks on idempotency keys avoided blocking unrelated accounts during spikes.",
      parsed: true,
      turns: [
        {
          speaker: "assistant",
          actor: "interviewer",
          delivery: "sent",
          text: "Tell me about your system.",
        },
        {
          speaker: "user",
          actor: "student",
          delivery: "provider-final",
          text: "We used PostgreSQL advisory locks to prevent double billing on retries. Keying transaction-scoped locks on idempotency keys avoided blocking unrelated accounts during spikes.",
        },
      ],
    };

    // Mock interview-job-v2 scorecard: 6 applicable dimensions at 4/5 + gap_honesty notApplicable:true
    const mockModelCard: z.input<typeof scorecardModelSchema> = {
      dimensions: [
        {
          dimension: "role_relevance",
          label: "Did your answers fit the role",
          notApplicable: false,
          score: 4,
          reason:
            "Connected concurrency architecture directly to backend billing reliability.",
          evidenceQuote:
            "We used PostgreSQL advisory locks to prevent double billing on retries.",
        },
        {
          dimension: "technical_depth",
          label: "Did you explain the how and why",
          notApplicable: false,
          score: 4,
          reason:
            "Named the exact PostgreSQL locking primitive and why retry storms triggered it.",
          evidenceQuote: "We used PostgreSQL advisory locks",
        },
        {
          dimension: "ownership_impact",
          label: "Did you show real ownership",
          notApplicable: false,
          score: 4,
          reason:
            "Described production action preventing customer double charges cleanly.",
          evidenceQuote: "prevent double billing on retries.",
        },
        {
          dimension: "structured_thinking",
          label: "Did your answers follow a clear arc",
          notApplicable: false,
          score: 4,
          reason:
            "Presented problem cause, chosen locking mechanism, and concrete outcome.",
          evidenceQuote:
            "We used PostgreSQL advisory locks to prevent double billing on retries.",
        },
        {
          dimension: "clarity",
          label: "Were you easy to follow",
          notApplicable: false,
          score: 4,
          reason:
            "Direct plain language naming both mechanism and reliability safeguard.",
          evidenceQuote:
            "We used PostgreSQL advisory locks to prevent double billing on retries.",
        },
        {
          dimension: "conciseness",
          label: "Did you stay crisp",
          notApplicable: false,
          score: 4,
          reason:
            "Delivered core technical point without filler or unnecessary tangents.",
          evidenceQuote: "to prevent double billing on retries.",
        },
        {
          dimension: "gap_honesty",
          label: "Did you handle limits honestly",
          notApplicable: true,
          score: null,
          reason:
            "No gap or unknown-territory follow-up challenge arose in this short turn.",
          evidenceQuote: null,
        },
      ],
      strongestMoment: {
        title: "Named concurrency primitive directly",
        reason:
          "Stated exact database mechanism and the billing bug it prevented.",
        quote:
          "We used PostgreSQL advisory locks to prevent double billing on retries.",
      },
      weakestMoment: {
        title: "Missing scale/trade-off numbers",
        reason: "Did not mention latency impact or lock contention thresholds.",
        quote: null,
      },
      practiceActions: [
        {
          title: "Quantify latency impact",
          detail:
            "Mention p95 latency before and after introducing advisory locks.",
        },
        {
          title: "State failure fallbacks",
          detail:
            "Explain what happens if lock wait times exceed your request budget.",
        },
        {
          title: "Keep opening crisp",
          detail:
            "Lead with the business invariant before diving into SQL mechanics.",
        },
      ],
      argumentPolishes: [
        {
          originalClaim:
            "We used PostgreSQL advisory locks to prevent double billing on retries.",
          whyWeak: "True, but lacks scale boundary and lock key scoping.",
          elevatedArgument:
            "We keyed transaction-scoped pg_advisory_xact_lock on idempotency keys, holding lock duration under 15ms without blocking unrelated accounts.",
          evidenceTip: "Pair mechanism with lock scope and p99 wait time.",
        },
      ],
      observerNotes: null,
      overallScore: 33,
    };

    expect(
      calculateOverallScore(mockModelCard.dimensions.map((d) => d.score)),
    ).toBe(80);
    const validated = validateScorecard(
      mockModelCard,
      transcript,
      rubricVersion("interview", "job", "v2"),
    );
    expect(validated.overallScore).toBe(80);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: { content: JSON.stringify(mockModelCard) },
            },
          ],
        }),
      ),
    );

    const scored = await scoreTranscript({
      transcript,
      mode: "interview",
      rubricVersion: "interview-job-v2",
      interviewTrack: "job",
      topic: "Backend Engineering",
      difficulty: "standard",
      durationSeconds: 300,
    });
    expect(scored.overallScore).toBe(80);
    expect(scored.argumentPolishes).toHaveLength(1);
    expect(scored.dimensions.filter((d) => d.notApplicable)).toHaveLength(1);
  });

  it("synthesizes structured TopicBriefs cleanly with Wikipedia fallback when SEARCH_API_KEY is unset", async () => {
    vi.stubEnv("SEARCH_API_KEY", undefined);
    vi.stubEnv("REASONING_PROVIDER", "custom");
    vi.stubEnv("REASONING_BASE_URL", "https://score.example.test/v1");
    vi.stubEnv("REASONING_API_KEY", "synthetic");
    vi.stubEnv("REASONING_MODEL", "synthetic");

    const fetchMock = vi
      .fn()
      .mockImplementation(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("wikipedia.org")) {
          return Response.json({
            query: {
              search: [
                {
                  title: "Sovereign AI",
                  snippet:
                    "Public compute investments aim to keep domestic model weights accessible.",
                },
              ],
            },
          });
        }
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: JSON.stringify({
                  summary:
                    "Examines whether public funds should subsidize domestic GPU compute clusters for startups and universities.",
                  proArguments: [
                    "Reduces reliance on foreign hyperscalers during supply shocks.",
                    "Supports local-language model training.",
                  ],
                  conArguments: [
                    "Rapid hardware depreciation creates capital waste risk.",
                  ],
                  evidenceExamples: [
                    "IndiaAI Mission allocating subsidized GPUs for academic consortia.",
                  ],
                  counterarguments: [
                    "Cloud credits can achieve portability faster than state-owned data centers.",
                  ],
                  keyQuestions: [
                    "Who governs compute allocation without political favoritism?",
                  ],
                  commonPitfalls: [
                    "Treating FLOPs capacity as equivalent to model ecosystem quality.",
                  ],
                  sources: [
                    {
                      title: "Sovereign AI",
                      url: "https://en.wikipedia.org/wiki/Sovereign_AI",
                    },
                  ],
                }),
              },
            },
          ],
        });
      });
    vi.stubGlobal("fetch", fetchMock);

    const brief = await synthesizeTopicBrief(
      "Should sovereign AI compute be subsidized?",
      "Policy trade-offs for emerging markets",
    );
    expect(brief.proArguments.length).toBeGreaterThan(0);
    expect(brief.sources[0].title).toBe("Sovereign AI");
  });
});

describe("Phase 2 PostgreSQL migration (PGlite)", () => {
  let db: PGlite;
  const alice = "30000000-0000-4000-8000-000000000001";
  const bob = "30000000-0000-4000-8000-000000000002";

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(
      "create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;",
    );
    for (const file of [
      "202610260001_samvaad.sql",
      "202610280001_session_operations.sql",
      "202610280002_voice_processing.sql",
      "202611080001_practice_modes.sql",
      "202611090001_direct_speech.sql",
      "202611090002_speech_start_clock.sql",
      "202611100001_speech_empty_finals.sql",
      "202612050001_backend_cleanup_and_fixes.sql",
      "202612050002_phase2_platform.sql",
    ]) {
      await db.exec(await readFile(`supabase/migrations/${file}`, "utf8"));
    }
    await db.query("insert into auth.users values($1),($2)", [alice, bob]);
    await db.query("insert into samvaad.profiles(id) values($1),($2)", [
      alice,
      bob,
    ]);
  }, 30000);

  afterAll(async () => db.close());

  beforeEach(async () => {
    await db.exec(
      "reset role; truncate samvaad.sessions, samvaad.documents, samvaad.jobs cascade; delete from samvaad.topics where user_id is not null;",
    );
  });

  it("isolates custom topics & documents per owner, enforces unified create_speech_session rules, and preserves gd-v2 on reserve_speech", async () => {
    const customTopicId = randomUUID();
    await db.query(
      "insert into samvaad.topics(id, user_id, title, category, description, status) values($1,$2,'My Custom Systems Topic','Custom','Scalability focus','ready')",
      [customTopicId, alice],
    );

    const docId = randomUUID();
    await db.query(
      "insert into samvaad.documents(id, user_id, kind, filename, storage_path, mime_type, byte_size, sha256, status) values($1,$2,'resume','cv.pdf',$3,'application/pdf',1024,$4,'ready')",
      [docId, alice, `${alice}/${docId}/cv.pdf`, "a".repeat(64)],
    );

    // Bob cannot create a session referencing Alice's custom topic or Alice's resume
    await expect(
      db.query(
        "select samvaad.create_speech_session($1,$2,'standard',420,$3,10,900,'interview','job',$4,'{}'::jsonb,'v2')",
        [bob, customTopicId, randomUUID(), docId],
      ),
    ).rejects.toThrow("VALIDATION_ERROR");

    // Alice can create a 7-minute job interview with her custom topic and CV
    const created = await db.query<{ id: string }>(
      "select samvaad.create_speech_session($1,$2,'standard',420,$3,10,900,'interview','job',$4,'{\"targetRole\":\"Staff Engineer\"}'::jsonb,'v2') as id",
      [alice, customTopicId, randomUUID(), docId],
    );
    const sessionId = created.rows[0].id;
    const stored = await db.query<{
      rubric_version: string;
      interview_track: string;
      planned_duration_seconds: number;
    }>(
      "select rubric_version, interview_track, planned_duration_seconds from samvaad.sessions where id=$1",
      [sessionId],
    );
    expect(stored.rows[0]).toEqual({
      rubric_version: "interview-job-v2",
      interview_track: "job",
      planned_duration_seconds: 420,
    });

    // reserve_speech preserves gd-v2 instead of overwriting it back to gd-ensemble-v1
    const gdId = (
      await db.query<{ id: string }>(
        "select samvaad.create_speech_session($1,$2,'standard',240,$3,10,900,'group_discussion',null,null,'{}'::jsonb,'v2') as id",
        [alice, customTopicId, randomUUID()],
      )
    ).rows[0].id;
    await db.query("select samvaad.reserve_speech($1,$2,$3,30)", [
      alice,
      gdId,
      "b".repeat(64),
    ]);
    const gdStored = await db.query<{ rubric_version: string }>(
      "select rubric_version from samvaad.sessions where id=$1",
      [gdId],
    );
    expect(gdStored.rows[0].rubric_version).toBe("gd-v2");
  });

  it("claims jobs atomically with SKIP LOCKED without double claiming", async () => {
    const targetA = randomUUID();
    const targetB = randomUUID();
    await db.query(
      "insert into samvaad.jobs(user_id, job_type, target_id, stage, progress_message) values ($1,'topic_research',$2,'researching_topic','Working'),($1,'document_extract',$3,'extracting_document','Reading')",
      [alice, targetA, targetB],
    );

    const worker1 = await db.query<{ id: string; attempts: number }>(
      "select id, attempts from samvaad.claim_next_jobs($1::uuid, array['topic_research','document_extract'], 1)",
      [randomUUID()],
    );
    expect(worker1.rows).toHaveLength(1);

    const worker2 = await db.query<{ id: string; attempts: number }>(
      "select id, attempts from samvaad.claim_next_jobs($1::uuid, array['topic_research','document_extract'], 5)",
      [randomUUID()],
    );
    expect(worker2.rows).toHaveLength(1);
    expect(worker2.rows[0].id).not.toBe(worker1.rows[0].id);

    const worker3 = await db.query<{ id: string; attempts: number }>(
      "select id, attempts from samvaad.claim_next_jobs($1::uuid, array['topic_research','document_extract'], 5)",
      [randomUUID()],
    );
    expect(worker3.rows).toHaveLength(0);

    // Exhausted expired running job is automatically transitioned to failed (LEASE_EXPIRED)
    const crashedId = randomUUID();
    await db.query(
      "insert into samvaad.jobs(id, user_id, job_type, target_id, status, stage, progress_message, attempts, max_attempts, lease_token, lease_until) values ($1,$2,'topic_research',$3,'running','researching_topic','Working',2,2,$4,now() - interval '10 seconds')",
      [crashedId, alice, randomUUID(), randomUUID()],
    );
    await db.query(
      "select id from samvaad.claim_next_jobs($1::uuid, array['topic_research'], 5)",
      [randomUUID()],
    );
    const swept = await db.query<{ status: string; error_code: string | null }>(
      "select status, error_code from samvaad.jobs where id=$1",
      [crashedId],
    );
    expect(swept.rows[0]).toEqual({
      status: "failed",
      error_code: "LEASE_EXPIRED",
    });
  });
});
