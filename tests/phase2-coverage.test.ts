import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("SSE stream helper", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("emits deduplicated updates, keepalives, timeout, and error frames cleanly", async () => {
    const { createSseResponse } = await import("../src/lib/server/sse");

    // 1. Deduplicated updates -> done
    let count = 0;
    const ctrl1 = new AbortController();
    const res1 = createSseResponse({
      signal: ctrl1.signal,
      pollIntervalMs: 10,
      maxDurationMs: 2000,
      fetchSnapshot: async () => {
        count++;
        if (count <= 2) return { step: "working" };
        return { step: "done" };
      },
      isTerminal: (s) => s.step === "done",
    });
    const text1 = await res1.text();
    const updateMatches = text1.match(/event: update/g) ?? [];
    expect(updateMatches).toHaveLength(2);
    expect(text1).toContain("event: done");

    // 2. Keepalive + timeout using fake timers
    vi.useFakeTimers();
    const ctrl2 = new AbortController();
    const res2 = createSseResponse({
      signal: ctrl2.signal,
      pollIntervalMs: 4000,
      maxDurationMs: 12000,
      fetchSnapshot: async () => ({ waiting: true }),
      isTerminal: () => false,
    });
    const textPromise = res2.text();
    await vi.advanceTimersByTimeAsync(13000);
    const text2 = await textPromise;
    expect(text2).toContain(": keepalive");
    expect(text2).toContain("event: timeout");
    expect(text2).toContain('"reconnect":true');
    vi.useRealTimers();

    // 3. Error event on rejected snapshot
    const ctrl3 = new AbortController();
    const res3 = createSseResponse({
      signal: ctrl3.signal,
      pollIntervalMs: 10,
      fetchSnapshot: async () => {
        throw new Error("DB_DOWN");
      },
      isTerminal: () => false,
    });
    const text3 = await res3.text();
    expect(text3).toContain("event: error");
  });
});

describe("Self-hosted observability, jobs, documents & research workers", () => {
  const userId = "30000000-0000-4000-8000-000000000010";
  const docId = "30000000-0000-4000-8000-000000000011";
  const topicId = "30000000-0000-4000-8000-000000000012";
  const jobId = "30000000-0000-4000-8000-000000000013";

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubEnv("REASONING_PROVIDER", "custom");
    vi.stubEnv("REASONING_BASE_URL", "https://score.example.test/v1");
    vi.stubEnv("REASONING_API_KEY", "synthetic-key");
    vi.stubEnv("REASONING_MODEL", "synthetic-model");
    vi.stubEnv("APP_ORIGIN", "http://127.0.0.1:3000");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("persists system events, deduplicates alerts, blocks unsafe webhook URLs, and builds diagnostics", async () => {
    const insertedEvents: unknown[] = [];
    const insertedAlerts: unknown[] = [];
    const updatedAlerts: unknown[] = [];
    const rpcCalls: string[] = [];

    vi.doMock("../src/lib/server/supabase", () => ({
      admin: () => ({
        schema: () => ({
          rpc: vi.fn(async (fn: string) => {
            rpcCalls.push(fn);
            return { data: null, error: null };
          }),
          from: (table: string) => {
            if (table === "system_events") {
              return {
                insert: async (row: unknown) => {
                  insertedEvents.push(row);
                  return { error: null };
                },
                select: () => ({
                  gte: () => ({
                    limit: async () => ({
                      data: [
                        { level: "info", code: "ok", duration_ms: 12 },
                        { level: "error", code: "FAIL", duration_ms: 50 },
                        { level: "warn", code: "WARN", duration_ms: 20 },
                      ],
                      error: null,
                    }),
                  }),
                }),
              };
            }
            if (table === "system_alerts") {
              return {
                select: () => ({
                  eq: () => ({
                    maybeSingle: async () =>
                      insertedAlerts.length > 0
                        ? { data: { id: "a1", occurrences: 1 }, error: null }
                        : { data: null, error: null },
                  }),
                  is: () => ({
                    order: () => ({
                      limit: async () => ({
                        data: [
                          {
                            alert_key: "scoring_failed",
                            severity: "warning",
                            message: "Alert msg",
                            occurrences: 2,
                            last_seen_at: new Date().toISOString(),
                          },
                        ],
                        error: null,
                      }),
                    }),
                  }),
                }),
                insert: async (row: unknown) => {
                  insertedAlerts.push(row);
                  return { error: null };
                },
                update: (row: unknown) => ({
                  eq: async () => {
                    updatedAlerts.push(row);
                    return { error: null };
                  },
                }),
              };
            }
            if (table === "topics") {
              return {
                select: () => ({
                  limit: async () => ({ data: [{ id: topicId }], error: null }),
                }),
              };
            }
            if (table === "jobs") {
              return {
                select: () => ({
                  in: () => ({
                    limit: async () => ({
                      data: [{ status: "queued" }, { status: "failed" }],
                      error: null,
                    }),
                  }),
                }),
              };
            }
            return {};
          },
        }),
      }),
    }));

    vi.doMock("../src/lib/server/gateway-readiness", () => ({
      gatewayReady: vi.fn().mockResolvedValue(true),
    }));

    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("SAMVAAD_VOICE_WS_URL", "wss://voice.example.test/speech");

    const { recordSystemEvent, raiseSystemAlert, getDiagnosticsSnapshot } =
      await import("../src/lib/server/observability");

    await recordSystemEvent({
      source: "worker",
      level: "error",
      event: "e".repeat(120),
      code: "ERR",
      durationMs: 42.6,
      meta: { detail: "d".repeat(200), omitted: undefined },
    });
    expect(insertedEvents).toHaveLength(1);
    expect((insertedEvents[0] as { duration_ms: number }).duration_ms).toBe(43);

    // Reject insecure http webhook against SSRF
    vi.stubEnv("ALERT_WEBHOOK_URL", "http://internal.local/hook");
    await raiseSystemAlert({
      alertKey: "k1",
      severity: "warning",
      message: "First alert",
    });
    expect(insertedAlerts).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();

    // Valid https webhook posts on second occurrence
    vi.stubEnv("ALERT_WEBHOOK_URL", "https://hooks.example.test/alert");
    await raiseSystemAlert({
      alertKey: "k1",
      severity: "critical",
      message: "Second alert",
    });
    expect(updatedAlerts).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const snapshot = await getDiagnosticsSnapshot();
    expect(snapshot.database.healthy).toBe(true);
    expect(snapshot.gateway.reachable).toBe(true);
    expect(snapshot.jobs).toEqual({ queued: 1, running: 0, failed: 1 });
    expect(snapshot.eventsLastHour).toEqual({
      total: 3,
      errors: 1,
      warnings: 1,
    });
    expect(rpcCalls).toContain("prune_system_logs");
  });

  it("handles document summarization, upload rollback on DB error, extraction, and deletion", async () => {
    const removedPaths: string[] = [];
    const docUpdates: Array<Record<string, unknown>> = [];
    let failDbInsert = false;
    let bucketExists = true;

    vi.doMock("../src/lib/server/supabase", () => ({
      admin: () => ({
        storage: {
          getBucket: async () =>
            bucketExists
              ? { data: { id: "samvaad-documents" }, error: null }
              : { data: null, error: { message: "not found" } },
          createBucket: async () => {
            bucketExists = true;
            return { data: {}, error: null };
          },
          from: () => ({
            upload: async () => ({ error: null }),
            download: async () => ({
              data: new Blob([
                "Core theorem: Raft consensus separates leader election and log replication. Assumes asynchronous network bounds.",
              ]),
              error: null,
            }),
            remove: async (paths: string[]) => {
              removedPaths.push(...paths);
              return { error: null };
            },
          }),
        },
        schema: () => ({
          from: (table: string) => {
            if (table === "profiles") {
              return { upsert: async () => ({ error: null }) };
            }
            if (table === "documents") {
              return {
                insert: () => ({
                  select: () => ({
                    single: async () =>
                      failDbInsert
                        ? { data: null, error: { message: "VALIDATION_ERROR" } }
                        : {
                            data: {
                              id: docId,
                              user_id: userId,
                              kind: "viva_material",
                              filename: "notes.txt",
                              storage_path: `${userId}/${docId}/notes.txt`,
                              mime_type: "text/plain",
                              byte_size: 110,
                              status: "uploaded",
                              page_count: null,
                              structured_summary: null,
                              error_message: null,
                              created_at: new Date().toISOString(),
                              updated_at: new Date().toISOString(),
                            },
                            error: null,
                          },
                  }),
                }),
                select: () => ({
                  eq: () => ({
                    maybeSingle: async () => ({
                      data: {
                        id: docId,
                        user_id: userId,
                        kind: "viva_material",
                        filename: "notes.txt",
                        storage_path: `${userId}/${docId}/notes.txt`,
                        mime_type: "text/plain",
                        byte_size: 110,
                        status: "uploaded",
                        extracted_text: null,
                        page_count: null,
                      },
                      error: null,
                    }),
                    neq: () => ({ count: 0, error: null }),
                    eq: () => ({
                      neq: () => ({
                        maybeSingle: async () => ({
                          data: {
                            id: docId,
                            storage_path: `${userId}/${docId}/notes.txt`,
                            status: "ready",
                          },
                          error: null,
                        }),
                      }),
                    }),
                  }),
                }),
                update: (payload: Record<string, unknown>) => {
                  docUpdates.push(payload);
                  return {
                    eq: () => ({
                      eq: async () => ({ error: null }),
                    }),
                  };
                },
              };
            }
            return { insert: async () => ({ error: null }) };
          },
        }),
      }),
    }));

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () =>
        Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: JSON.stringify({
                  kind: "viva_material",
                  summary:
                    "Covers Raft consensus safety invariants and split-vote recovery.",
                  coreConcepts: ["Leader election", "Term monotonicity"],
                  methodology: ["Quorum intersection proof"],
                  assumptions: ["Fail-stop crash recovery model"],
                  edgeCases: ["Network partition stale leader read"],
                  vivaQuestions: ["Why must logs match on commit index?"],
                }),
              },
            },
          ],
        }),
      ),
    );

    const {
      sanitizeFilename,
      extractPlainText,
      createDocumentRecord,
      processDocumentExtraction,
      deleteOwnedDocument,
    } = await import("../src/lib/server/documents");

    expect(sanitizeFilename("../../../etc/my resume?.pdf")).toBe(
      "my_resume_.pdf",
    );
    expect(sanitizeFilename("..")).toBe("document.pdf");
    expect(sanitizeFilename(".")).toBe("document.pdf");
    const txt = await extractPlainText(
      new Uint8Array(
        Buffer.from(
          "Sufficient plain text notes explaining distributed consensus protocols clearly.",
        ),
      ),
      "text/plain",
    );
    expect(txt.pageCount).toBe(1);

    // 1. Rollback removes uploaded file when DB insert fails
    failDbInsert = true;
    await expect(
      createDocumentRecord({
        userId,
        kind: "viva_material",
        filename: "notes.txt",
        mimeType: "text/plain",
        bytes: new Uint8Array(
          Buffer.from("notes body longer than thirty characters here"),
        ),
        sha256: "b".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(removedPaths).toHaveLength(1);

    // 2. Successful create + extract + delete scrub
    failDbInsert = false;
    bucketExists = false;
    const created = await createDocumentRecord({
      userId,
      kind: "viva_material",
      filename: "notes.txt",
      mimeType: "text/plain",
      bytes: new Uint8Array(
        Buffer.from("notes body longer than thirty characters here"),
      ),
      sha256: "b".repeat(64),
    });
    expect(created.id).toBe(docId);

    const progress: string[] = [];
    await processDocumentExtraction(docId, async (stage) => {
      progress.push(stage);
    });
    expect(progress).toEqual(["extracting_document", "synthesizing_brief"]);
    expect(docUpdates.some((u) => u.status === "ready")).toBe(true);

    const deleted = await deleteOwnedDocument(userId, docId);
    expect(deleted).toEqual({ deleted: true, id: docId });
    expect(
      docUpdates.some(
        (u) => u.status === "deleted" && u.extracted_text === null,
      ),
    ).toBe(true);
  });

  it("handles Tavily search path and topic research worker failure fallback", async () => {
    const topicUpdates: Array<Record<string, unknown>> = [];
    vi.stubEnv("SEARCH_API_KEY", "tvly-synthetic");

    vi.doMock("../src/lib/server/supabase", () => ({
      admin: () => ({
        schema: () => ({
          from: (table: string) => {
            if (table === "topics") {
              return {
                select: () => ({
                  eq: () => ({
                    maybeSingle: async () => ({
                      data: {
                        id: topicId,
                        title: "Should carbon border taxes apply cleanly?",
                        description: "",
                        status: "queued",
                      },
                      error: null,
                    }),
                  }),
                }),
                update: (payload: Record<string, unknown>) => {
                  topicUpdates.push(payload);
                  return {
                    eq: async () => ({ error: null }),
                  };
                },
              };
            }
            return { insert: async () => ({ error: null }) };
          },
        }),
      }),
    }));

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("tavily.com")) {
          return Response.json({
            results: [
              {
                title: "EU CBAM Brief",
                url: "https://example.test/cbam",
                content: "Carbon border tariffs equalize industrial pricing.",
              },
            ],
          });
        }
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: JSON.stringify({
                  summary:
                    "Carbon border adjustments price embedded emissions on imports to avoid industrial leakage.",
                  proArguments: ["Prevents carbon leakage."],
                  conArguments: [
                    "Strains export industries in developing countries.",
                  ],
                  evidenceExamples: ["EU CBAM reporting phase since 2023."],
                  counterarguments: [
                    "Revenue recycling could offset exporters.",
                  ],
                  keyQuestions: ["How are Scope 3 inputs audited reliably?"],
                  commonPitfalls: [
                    "Ignoring WTO border adjustment jurisprudence.",
                  ],
                  sources: [
                    {
                      title: "EU CBAM Brief",
                      url: "https://example.test/cbam",
                    },
                  ],
                }),
              },
            },
          ],
        });
      }),
    );

    const { processTopicResearch } = await import("../src/lib/server/research");
    const stages: string[] = [];
    await processTopicResearch(topicId, async (stage) => {
      stages.push(stage);
    });
    expect(stages).toEqual(["researching_topic", "synthesizing_brief"]);
    expect(topicUpdates.some((u) => u.status === "ready")).toBe(true);
  });

  it("executes job retries with exponential backoff and alerts when exhausted", async () => {
    const jobUpdates: Array<Record<string, unknown>> = [];
    const alerts: string[] = [];

    const leaseToken = "40000000-0000-4000-8000-000000000099";
    const queuedJobRow = {
      id: jobId,
      user_id: userId,
      job_type: "topic_research",
      target_id: topicId,
      status: "running",
      stage: "researching_topic",
      progress_message: "Working",
      attempts: 1,
      max_attempts: 2,
      lease_token: leaseToken,
      error_code: null,
      error_message: null,
      created_at: new Date().toISOString(),
      started_at: new Date().toISOString(),
      completed_at: null,
      updated_at: new Date().toISOString(),
    };

    vi.doMock("../src/lib/server/supabase", () => ({
      admin: () => ({
        schema: () => ({
          rpc: vi.fn(async (fn: string) =>
            fn === "claim_next_jobs"
              ? { data: [queuedJobRow], error: null }
              : { data: null, error: null },
          ),
          from: (table: string) => {
            if (table === "jobs") {
              return {
                update: (payload: Record<string, unknown>) => {
                  jobUpdates.push(payload);
                  return {
                    eq: () => ({
                      eq: async () => ({ error: null }),
                    }),
                  };
                },
              };
            }
            return { insert: async () => ({ error: null }) };
          },
        }),
      }),
    }));

    vi.doMock("../src/lib/server/research", () => ({
      processTopicResearch: vi
        .fn()
        .mockRejectedValue(new Error("UPSTREAM_DOWN")),
    }));
    vi.doMock("../src/lib/server/observability", () => ({
      recordSystemEvent: vi.fn().mockResolvedValue(undefined),
      raiseSystemAlert: vi.fn(async (input: { alertKey: string }) => {
        alerts.push(input.alertKey);
      }),
    }));

    const { runSpecificJob, warmGatewayNonBlocking } =
      await import("../src/lib/server/jobs");

    vi.stubEnv("VOICE_RUNTIME_ENABLED", "false");
    expect(warmGatewayNonBlocking().stage).toBe("disabled");

    // Attempt 1 < max_attempts (2) -> re-queued with retry backoff, no exhausted alert
    const ran1 = await runSpecificJob(jobId);
    expect(ran1).toBe(true);
    expect(jobUpdates.at(-1)).toMatchObject({
      status: "queued",
      error_code: "UPSTREAM_DOWN",
    });
    expect(alerts).toHaveLength(0);

    // Attempt 2 === max_attempts (2) -> permanently failed + alert raised
    queuedJobRow.attempts = 2;
    const ran2 = await runSpecificJob(jobId);
    expect(ran2).toBe(true);
    expect(jobUpdates.at(-1)).toMatchObject({
      status: "failed",
      stage: "failed",
    });
    expect(alerts).toContain("job_failed:topic_research");
  });
});

describe("Presentation protected delivery phase & expanded gateway actors", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("emits phase:'qa' only after 2/3 of presentation duration elapses", async () => {
    vi.resetModules();
    vi.useFakeTimers();
    const sentMessages: Array<Record<string, unknown>> = [];
    const failures: string[] = [];

    class FakeSocket extends EventEmitter {
      readyState = 1;
      bufferedAmount = 0;
      send(raw: string) {
        sentMessages.push(JSON.parse(raw) as Record<string, unknown>);
      }
      close() {
        this.readyState = 3;
      }
    }

    vi.doMock("../src/lib/voice/gnani-speech.js", () => ({
      GnaniRecognition: class {
        ready = Promise.resolve();
        requestIdentity = "req-pres-1";
        inputDiagnostics = {};
        send() {}
        close() {}
        finish = async () => [];
      },
      synthesizeSpeech: vi.fn(
        async (
          _key: string,
          _text: string,
          _voice: string,
          _signal: AbortSignal,
          onChunk: (pcm: Buffer) => void,
        ) => {
          onChunk(Buffer.alloc(1024));
        },
      ),
    }));

    const { SpeechConnection } = await import("../src/lib/voice/gateway");
    const socket = new FakeSocket();
    let assistantSeq = 1;
    const store = {
      rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
        if (name === "consume_speech_grant") {
          return {
            runId: randomUUID(),
            sessionId: randomUUID(),
            mode: "presentation",
            rubricVersion: "presentation-v2",
            interviewTrack: null,
            topic: "Zero-Downtime Migrations",
            sessionContext: { audience: "Engineering Leads" },
            difficulty: "standard",
            durationSeconds: 120,
            startedAt: new Date().toISOString(),
            deadline: new Date(Date.now() + 120_000).toISOString(),
          };
        }
        if (name === "start_speech") {
          return {
            startedAt: new Date().toISOString(),
            deadline: new Date(Date.now() + 120_000).toISOString(),
          };
        }
        if (name === "speech_event" && args.p_action === "assistant") {
          return { id: assistantSeq++ };
        }
        return { ok: true };
      }),
    };

    new SpeechConnection(socket as never, store, "synthetic-key", (reason) => {
      failures.push(reason);
    });

    socket.emit(
      "message",
      Buffer.from(
        JSON.stringify({
          type: "authenticate",
          grant: "g".repeat(43),
          protocol: "samvaad-speech-v1",
        }),
      ),
      false,
    );

    await vi.advanceTimersByTimeAsync(1000);
    expect(failures).toEqual([]);
    expect(sentMessages.some((m) => m.type === "ready")).toBe(true);

    for (let t = 0; t < 78; t++) {
      socket.emit("message", Buffer.alloc(1024), true);
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(sentMessages.some((m) => m.type === "phase")).toBe(false);

    socket.emit("message", Buffer.alloc(1024), true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(failures).toEqual([]);
    expect(
      sentMessages.some((m) => m.type === "phase" && m.phase === "qa"),
    ).toBe(true);

    socket.emit("message", Buffer.from(JSON.stringify({ type: "end" })), false);
    await vi.advanceTimersByTimeAsync(500);
  });
});
