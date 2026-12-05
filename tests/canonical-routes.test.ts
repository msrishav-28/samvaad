import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  after: vi.fn(),
  checkGatewayWarmup: vi.fn(),
  warmGatewayNonBlocking: vi.fn(),
  practiceOptions: vi.fn(),
  topics: vi.fn(),
  listUserTopics: vi.fn(),
  createCustomTopic: vi.fn(),
  getOwnedCustomTopic: vi.fn(),
  history: vi.fn(),
  createSession: vi.fn(),
  ownedSession: vi.fn(),
  listDocuments: vi.fn(),
  createDocumentRecord: vi.fn(),
  getOwnedDocument: vi.fn(),
  deleteOwnedDocument: vi.fn(),
  enqueueJob: vi.fn(),
  runSpecificJob: vi.fn(),
  getOwnedJob: vi.fn(),
  processSession: vi.fn(),
  getDiagnosticsSnapshot: vi.fn(),
}));

vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("../src/lib/server/supabase", () => ({
  authClient: async () => ({ auth: { getUser: mocks.user } }),
}));
vi.mock("../src/lib/server/jobs", () => ({
  checkGatewayWarmup: mocks.checkGatewayWarmup,
  warmGatewayNonBlocking: mocks.warmGatewayNonBlocking,
  enqueueJob: mocks.enqueueJob,
  runSpecificJob: mocks.runSpecificJob,
  getOwnedJob: mocks.getOwnedJob,
  drainPendingJobs: vi.fn().mockResolvedValue(0),
}));
vi.mock("../src/lib/server/practice-options", () => ({
  practiceOptions: mocks.practiceOptions,
}));
vi.mock("../src/lib/server/sessions", () => ({
  topics: mocks.topics,
  listUserTopics: mocks.listUserTopics,
  createCustomTopic: mocks.createCustomTopic,
  getOwnedCustomTopic: mocks.getOwnedCustomTopic,
  history: mocks.history,
  createSession: mocks.createSession,
  ownedSession: mocks.ownedSession,
}));
vi.mock("../src/lib/server/documents", async () => {
  const actual = await vi.importActual<
    typeof import("../src/lib/server/documents")
  >("../src/lib/server/documents");
  return {
    ...actual,
    listDocuments: mocks.listDocuments,
    createDocumentRecord: mocks.createDocumentRecord,
    getOwnedDocument: mocks.getOwnedDocument,
    deleteOwnedDocument: mocks.deleteOwnedDocument,
  };
});
vi.mock("../src/lib/server/workflow", () => ({
  openVoice: vi.fn(),
  requestCompletion: vi.fn(),
  processSession: mocks.processSession,
}));
vi.mock("../src/lib/server/observability", () => ({
  getDiagnosticsSnapshot: mocks.getDiagnosticsSnapshot,
}));

import {
  GET as warmupGet,
  POST as warmupPost,
} from "../src/app/api/voice-warmup/route";
import { GET as optionsGet } from "../src/app/api/practice-options/route";
import {
  GET as productGet,
  POST as productPost,
} from "../src/app/api/[...product]/route";
import {
  POST as docsPost,
  GET as docsGet,
} from "../src/app/api/documents/route";
import { DELETE as docDelete } from "../src/app/api/documents/[id]/route";
import { GET as jobGet } from "../src/app/api/jobs/[id]/route";
import { GET as jobEventsGet } from "../src/app/api/jobs/[id]/events/route";
import { GET as sessionEventsGet } from "../src/app/api/sessions/[id]/events/route";
import { GET as diagnosticsGet } from "../src/app/api/internal/diagnostics/route";

const userId = "30000000-0000-4000-8000-000000000001";
const topicId = "30000000-0000-4000-8000-000000000002";
const docId = "30000000-0000-4000-8000-000000000003";
const jobId = "30000000-0000-4000-8000-000000000004";
const sessionId = "30000000-0000-4000-8000-000000000005";
const ctx = (...product: string[]) => ({
  params: Promise.resolve({ product }),
});

describe("canonical HTTP routes, multipart upload, diagnostics & SSE streams", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("APP_ORIGIN", "http://127.0.0.1:3000");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.test");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "synthetic");
    vi.stubEnv("CRON_SECRET", "s".repeat(32));

    mocks.user.mockResolvedValue({
      data: {
        user: { id: userId, email_confirmed_at: "2026-10-28T00:00:00Z" },
      },
      error: null,
    });
    mocks.after.mockImplementation((fn: () => void) => fn());
    mocks.warmGatewayNonBlocking.mockReturnValue({
      enabled: true,
      ready: false,
      stage: "warming_gateway",
      estimatedSeconds: 35,
    });
    mocks.checkGatewayWarmup.mockResolvedValue({
      enabled: true,
      ready: true,
      stage: "ready",
      estimatedSeconds: 0,
    });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("handles voice warmup GET/POST and unified practice-options", async () => {
    const postRes = await warmupPost(
      new Request("http://127.0.0.1:3000/api/voice-warmup", {
        method: "POST",
        headers: { origin: "http://127.0.0.1:3000" },
      }),
    );
    expect(postRes.status).toBe(200);
    expect(await postRes.json()).toMatchObject({
      gateway: { stage: "warming_gateway", estimatedSeconds: 35 },
    });

    const getRes = await warmupGet();
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toMatchObject({
      gateway: { ready: true, stage: "ready" },
    });

    mocks.practiceOptions.mockResolvedValue({ contractVersion: 2, modes: [] });
    const optRes = await optionsGet();
    expect(optRes.status).toBe(200);
    expect(mocks.practiceOptions).toHaveBeenCalledWith(userId);
  });

  it("creates custom topics, lists owned topics, and reads individual topic via canonical /api/topics", async () => {
    mocks.createCustomTopic.mockResolvedValue({
      id: topicId,
      title: "AI compute policy",
      category: "Policy",
      description: "",
      isCustom: true,
      status: "queued",
      researchBrief: null,
      researchError: null,
    });
    mocks.enqueueJob.mockResolvedValue({
      id: jobId,
      jobType: "topic_research",
      targetId: topicId,
      status: "queued",
      stage: "researching_topic",
      progressMessage: "Working",
    });

    const res = await productPost(
      new Request("http://127.0.0.1:3000/api/topics", {
        method: "POST",
        headers: { origin: "http://127.0.0.1:3000" },
        body: JSON.stringify({
          title: "AI compute policy",
          category: "Policy",
        }),
      }),
      ctx("topics"),
    );
    expect(res.status).toBe(201);
    expect(mocks.enqueueJob).toHaveBeenCalledWith(
      expect.objectContaining({ jobType: "topic_research", targetId: topicId }),
    );
    expect(mocks.runSpecificJob).toHaveBeenCalledWith(jobId);

    mocks.listUserTopics.mockResolvedValue([]);
    const listRes = await productGet(
      new Request("http://127.0.0.1:3000/api/topics?scope=mine"),
      ctx("topics"),
    );
    expect(listRes.status).toBe(200);
    expect(mocks.listUserTopics).toHaveBeenCalledWith(userId);

    mocks.getOwnedCustomTopic.mockResolvedValue({
      id: topicId,
      status: "ready",
    });
    const singleRes = await productGet(
      new Request(`http://127.0.0.1:3000/api/topics/${topicId}`),
      ctx("topics", topicId),
    );
    expect(singleRes.status).toBe(200);
    expect(mocks.getOwnedCustomTopic).toHaveBeenCalledWith(userId, topicId);
  });

  it("uploads a valid PDF/TXT document, rejects invalid files, and deletes owned docs", async () => {
    const form = new FormData();
    form.set("kind", "resume");
    form.set(
      "file",
      new File(
        [
          "%PDF-1.4\nDistributed SQL experience and API ownership across microservices.\n%%EOF",
        ],
        "cv.pdf",
        { type: "application/pdf" },
      ),
    );
    mocks.createDocumentRecord.mockResolvedValue({
      id: docId,
      kind: "resume",
      filename: "cv.pdf",
      status: "uploaded",
    });
    mocks.enqueueJob.mockResolvedValue({
      id: jobId,
      jobType: "document_extract",
      targetId: docId,
      status: "queued",
    });

    const uploadRes = await docsPost(
      new Request("http://127.0.0.1:3000/api/documents", {
        method: "POST",
        headers: { origin: "http://127.0.0.1:3000" },
        body: form,
      }),
    );
    expect(uploadRes.status).toBe(201);
    expect(mocks.runSpecificJob).toHaveBeenCalledWith(jobId);

    const badForm = new FormData();
    badForm.set("kind", "resume");
    badForm.set(
      "file",
      new File(["not-a-pdf-header"], "bad.pdf", { type: "application/pdf" }),
    );
    const badRes = await docsPost(
      new Request("http://127.0.0.1:3000/api/documents", {
        method: "POST",
        headers: { origin: "http://127.0.0.1:3000" },
        body: badForm,
      }),
    );
    expect(badRes.status).toBe(400);

    mocks.listDocuments.mockResolvedValue([]);
    expect((await docsGet()).status).toBe(200);

    mocks.deleteOwnedDocument.mockResolvedValue({ deleted: true, id: docId });
    const delRes = await docDelete(
      new Request(`http://127.0.0.1:3000/api/documents/${docId}`, {
        method: "DELETE",
        headers: { origin: "http://127.0.0.1:3000" },
      }),
      { params: Promise.resolve({ id: docId }) },
    );
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ deleted: true, id: docId });
  });

  it("creates extended sessions via canonical POST /api/sessions", async () => {
    mocks.createSession.mockResolvedValue({ id: sessionId, status: "created" });
    const res = await productPost(
      new Request("http://127.0.0.1:3000/api/sessions", {
        method: "POST",
        headers: {
          origin: "http://127.0.0.1:3000",
          "Idempotency-Key": sessionId,
        },
        body: JSON.stringify({
          topicId,
          difficulty: "standard",
          durationSeconds: 420,
          mode: "interview",
          interviewTrack: "job",
          documentId: docId,
          sessionContext: { targetRole: "Backend Engineer" },
          rubricTier: "v2",
        }),
      }),
      ctx("sessions"),
    );
    expect(res.status).toBe(200);
    expect(mocks.createSession).toHaveBeenCalledOnce();
  });

  it("streams real-time SSE job & session updates and completes cleanly on terminal status", async () => {
    mocks.getOwnedJob.mockResolvedValue({
      id: jobId,
      status: "completed",
      stage: "ready",
      progressMessage: "Ready",
    });
    expect(
      (
        await jobGet(new Request(`http://127.0.0.1:3000/api/jobs/${jobId}`), {
          params: Promise.resolve({ id: jobId }),
        })
      ).status,
    ).toBe(200);

    const sseJob = await jobEventsGet(
      new Request(`http://127.0.0.1:3000/api/jobs/${jobId}/events`),
      { params: Promise.resolve({ id: jobId }) },
    );
    expect(sseJob.headers.get("Content-Type")).toContain("text/event-stream");
    const jobText = await sseJob.text();
    expect(jobText).toContain("event: update");
    expect(jobText).toContain("event: done");
    expect(jobText).toContain('"stage":"ready"');

    mocks.ownedSession.mockResolvedValue({
      id: sessionId,
      status: "completed",
      transcript: {
        raw: "x",
        parsed: true,
        turns: [{ speaker: "user", text: "Hi there friends." }],
      },
      overallScore: 84,
      error: null,
    });
    const sseSession = await sessionEventsGet(
      new Request(`http://127.0.0.1:3000/api/sessions/${sessionId}/events`),
      { params: Promise.resolve({ id: sessionId }) },
    );
    expect(sseSession.headers.get("Content-Type")).toContain(
      "text/event-stream",
    );
    const sessionText = await sseSession.text();
    expect(sessionText).toContain('"overallScore":84');
    expect(sessionText).toContain("event: done");
  });

  it("protects internal diagnostics with bearer CRON_SECRET", async () => {
    const denied = await diagnosticsGet(
      new Request("http://127.0.0.1:3000/api/internal/diagnostics"),
    );
    expect(denied.status).toBe(403);

    mocks.getDiagnosticsSnapshot.mockResolvedValue({
      checkedAt: "2026-12-05T00:00:00Z",
      database: { healthy: true, latencyMs: 12 },
      gateway: { configured: true, reachable: true, latencyMs: 18 },
      jobs: { queued: 0, running: 0, failed: 0 },
      eventsLastHour: { total: 4, errors: 0, warnings: 0 },
      activeAlerts: [],
    });
    const ok = await diagnosticsGet(
      new Request("http://127.0.0.1:3000/api/internal/diagnostics", {
        headers: { Authorization: `Bearer ${"s".repeat(32)}` },
      }),
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ database: { healthy: true } });
  });
});
