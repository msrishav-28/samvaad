// @vitest-environment jsdom
import { createElement } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { Scorecard } from "@/components/product/scorecard";
import { Setup } from "@/components/product/setup";
import LiveRoom from "@/components/product/live-room";
import { Processing } from "@/components/product/processing";
import { Account } from "@/components/product/account";
import { History } from "@/components/product/history";
import { useEventStream } from "@/lib/client/use-product-resource";
import { sessionSchema, type HistoryData } from "@/lib/product-contracts";
import { V2_RUBRICS } from "@/lib/domain/practice-mode";
import { previewTopics } from "@/lib/server/preview-data";

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  voiceListeners: new Map<string, (arg?: unknown) => void>(),
  voiceStart: vi.fn(),
  voiceStop: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
}));

vi.mock("@/lib/client/product-api", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/client/product-api")>();
  return {
    ...actual,
    productRequest: mocks.request,
  };
});

vi.mock("@/lib/client/gnani-voice", () => ({
  GnaniVoice: class {
    on(name: string, listener: (arg?: unknown) => void) {
      mocks.voiceListeners.set(name, listener);
    }
    start = mocks.voiceStart;
    stop = mocks.voiceStop;
    setMuted = vi.fn();
    setOutputMuted = vi.fn();
    getState() {
      return "active";
    }
  },
}));

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  url: string;
  private listeners = new Map<
    string,
    Array<(event: MessageEvent<string>) => void>
  >();
  closed = false;
  close = vi.fn(() => {
    this.closed = true;
  });
  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }
  addEventListener(
    type: string,
    listener: (event: MessageEvent<string>) => void,
  ) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  removeEventListener(
    type: string,
    listener: (event: MessageEvent<string>) => void,
  ) {
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      list.filter((fn) => fn !== listener),
    );
  }
  emit(payload: unknown, eventName: "update" | "done" = "done") {
    const event = { data: JSON.stringify(payload) } as MessageEvent<string>;
    for (const listener of this.listeners.get(eventName) ?? []) {
      listener(event);
    }
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.voiceListeners.clear();
  mocks.voiceStop.mockResolvedValue(undefined);
  FakeEventSource.instances = [];
  vi.stubGlobal("EventSource", FakeEventSource);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function makeV2InterviewSession() {
  const userTurn1 =
    "I led the payments migration from Postgres triggers to an idempotent worker queue.";
  const userTurn2 =
    "That trade-off cut lock contention during peak traffic by more than half.";
  const specs = V2_RUBRICS["interview-job-v2"];
  return sessionSchema.parse({
    id: "30000000-0000-4000-8000-000000000001",
    mode: "interview",
    rubricVersion: "interview-job-v2",
    interviewTrack: "job",
    sessionContext: {
      targetRole: "Backend Engineer",
      companyContext: "Payments infra",
    },
    topic: previewTopics[0],
    difficulty: "standard",
    durationSeconds: 600,
    status: "completed",
    createdAt: "2026-12-01T10:00:00Z",
    startedAt: "2026-12-01T10:01:00Z",
    completedAt: "2026-12-01T10:11:00Z",
    overallScore: 80,
    error: null,
    transcript: {
      raw: `interviewer: Walk me through a high-ownership system change.\nstudent: ${userTurn1}\ninterviewer: What changed operationally?\nstudent: ${userTurn2}`,
      parsed: true,
      turns: [
        {
          speaker: "assistant",
          actor: "interviewer",
          text: "Walk me through a high-ownership system change.",
        },
        { speaker: "user", text: userTurn1 },
        {
          speaker: "assistant",
          actor: "interviewer",
          text: "What changed operationally?",
        },
        { speaker: "user", text: userTurn2 },
      ],
    },
    scorecard: {
      overallScore: 80,
      strongestMoment: {
        title: "Quantified operational win",
        reason:
          "You tied an architecture decision directly to measured contention relief.",
        quote: userTurn2,
      },
      weakestMoment: {
        title: "Rollback plan omitted",
        reason:
          "You explained the target design clearly without naming the rollback trigger.",
        quote: userTurn1,
      },
      dimensions: specs.map((spec, idx) => {
        if (spec.key === "gap_honesty") {
          return {
            dimension: spec.key,
            notApplicable: true,
            score: null,
            reason:
              "No trick edge-case limit was probed directly in this 10-minute round.",
            evidenceQuote: null,
          };
        }
        return {
          dimension: spec.key,
          score: idx === 0 ? 4 : [4, 4, 4, 3, 5, 4][idx],
          reason: `Concrete behavioral assessment for ${spec.key} across your answers.`,
          evidenceQuote:
            idx === 0
              ? "led the payments migration from postgres triggers to an idempotent worker queue"
              : null,
        };
      }),
      practiceActions: [
        {
          title: "State failure modes upfront",
          detail:
            "Open every architecture story with blast radius and rollback verification.",
        },
        {
          title: "Lead with your role",
          detail:
            "Name the exact decision you owned before describing team execution.",
        },
        {
          title: "Anchor numbers early",
          detail:
            "Bring latency or contention numbers into your first two sentences.",
        },
      ],
      argumentPolishes: [
        {
          originalClaim:
            "cut lock contention during peak traffic by more than half",
          whyWeak:
            "Mentioning peak traffic relief is helpful, yet naming sample baseline numbers sharpens credibility.",
          elevatedArgument:
            "Moving batch reconciliation off triggers dropped p95 checkout lock waits from 420ms to 170ms during evening peaks.",
          evidenceTip: "Pair before/after metrics with the exact bottleneck.",
        },
      ],
      observerNotes: {
        participationBalance:
          "Concise 50/50 dialogue cadence with crisp answers.",
        buildOnPeersSummary:
          "Adapted directly to each interviewer follow-up without stalling.",
        missedOpenings: ["Clarify idempotency key TTL choices upfront."],
        keyObservations: [
          "Strong ownership framing right from the first response.",
        ],
        pacingNotes: "Well-paced 10-minute progression with zero rambling.",
      },
    },
  });
}

it("renders V2 rubrics, N/A badges, polishes, observer notes, and loose transcript highlighting without crashing", () => {
  const session = makeV2InterviewSession();
  render(createElement(Scorecard, { session }));

  // First dimension is role_relevance (not clarity), and gap_honesty shows N/A.
  expect(
    screen
      .getByRole("button", { name: /role relevance/i })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  expect(screen.getByText(/Calculated from 6 scored dimensions/)).toBeTruthy();
  expect(screen.getByText("N/A")).toBeTruthy();
  expect(screen.getByText("Not tested in this round")).toBeTruthy();
  expect(screen.getByText("Stronger Ways to Say It")).toBeTruthy();
  expect(screen.getByText("Silent Reviewer Notes")).toBeTruthy();
  expect(
    screen.getByText(/Strong ownership framing right from the first response/),
  ).toBeTruthy();
  expect(screen.getAllByText(/AI interviewer/).length).toBeGreaterThanOrEqual(
    1,
  );

  // Evidence quote uses lowercase vs Postgres capitalization and should still match Turn 2.
  expect(screen.getByText(/Grounded quote · Turn 2/)).toBeTruthy();
  const highlightedTurn = screen.getByText("Turn 2").closest("li");
  expect(highlightedTurn?.className).toContain("bg-manilla border-clay");

  // Selecting gap_honesty switches detail card to N/A state.
  fireEvent.click(screen.getByRole("button", { name: /gap honesty/i }));
  expect(
    screen.getByText(/marked not applicable for this round/i),
  ).toBeTruthy();
});

it("supports V2 setup options: warmup, interview tracks, custom duration, custom topics SSE, and PDF upload", async () => {
  const docId = "40000000-0000-4000-8000-000000000001";
  const customTopicId = "50000000-0000-4000-8000-000000000001";
  const topicJobId = "60000000-0000-4000-8000-000000000001";
  const docJobId = "70000000-0000-4000-8000-000000000001";

  mocks.request.mockImplementation(
    (
      path: string,
      _schema: unknown,
      opts?: { body?: unknown; method?: string },
    ) => {
      if (path === "/api/practice-options") {
        return Promise.resolve({
          contractVersion: 2,
          gateway: {
            enabled: true,
            ready: false,
            stage: "warming_gateway",
            estimatedSeconds: 35,
          },
          presetDurations: [180, 300],
          durationRange: { min: 120, max: 900, step: 60 },
          customTopics: [],
          documents: [],
          quota: null,
          modes: [
            {
              id: "interview",
              label: "Interview",
              description: "1-on-1 interview",
              available: true,
              unavailableReason: null,
              topics: previewTopics,
              durations: [180, 300],
              rubricVersion: "interview-job-v2",
              supportsCustomTopic: true,
              supportsDocument: "resume",
              supportsInterviewTrack: true,
              v2RubricVersion: "interview-job-v2",
            },
            {
              id: "viva",
              label: "Viva",
              description: "1-on-1 oral",
              available: true,
              unavailableReason: null,
              topics: previewTopics,
              durations: [180, 300],
              rubricVersion: "viva-v2",
            },
            {
              id: "debate",
              label: "Debate",
              description: "1-on-1 debate",
              available: true,
              unavailableReason: null,
              topics: previewTopics,
              durations: [180, 300],
              rubricVersion: "debate-v2",
            },
            {
              id: "group_discussion",
              label: "Group discussion",
              description: "GD peers",
              available: true,
              unavailableReason: null,
              topics: previewTopics,
              durations: [180, 300],
              rubricVersion: "gd-v2",
            },
            {
              id: "presentation",
              label: "Presentation",
              description: "Presentation + QA",
              available: true,
              unavailableReason: null,
              topics: previewTopics,
              durations: [180, 300],
              rubricVersion: "presentation-v2",
            },
          ],
        });
      }
      if (path === "/api/voice-warmup") {
        return Promise.resolve({
          enabled: true,
          ready: false,
          stage: "warming_gateway",
          estimatedSeconds: 35,
        });
      }
      if (path === "/api/topics" && opts?.body) {
        return Promise.resolve({
          topic: {
            id: customTopicId,
            title: "Distributed Consensus in Fintech Systems",
            category: "Systems",
            description: "Compare Raft vs Paxos under network partitions",
            status: "researching",
            researchBrief: null,
            errorMessage: null,
            createdAt: "2026-12-01T10:00:00Z",
            updatedAt: "2026-12-01T10:00:00Z",
          },
          job: {
            id: topicJobId,
            jobType: "topic_research",
            targetId: customTopicId,
            status: "running",
            stage: "researching_topic",
            progressMessage: "Synthesizing arguments and counterpoints",
            attempts: 1,
            maxAttempts: 2,
            errorCode: null,
            errorMessage: null,
            createdAt: "2026-12-01T10:00:00Z",
            startedAt: "2026-12-01T10:00:00Z",
            completedAt: null,
            updatedAt: "2026-12-01T10:00:00Z",
          },
        });
      }
      if (path === `/api/topics/${customTopicId}`) {
        return Promise.resolve({
          topic: {
            id: customTopicId,
            title: "Distributed Consensus in Fintech Systems",
            category: "Systems",
            description: "Compare Raft vs Paxos under network partitions",
            status: "ready",
            researchBrief: {
              summary: "Focus on split-brain quorum safety vs tail latency.",
              proArguments: ["Leader lease reads"],
              conArguments: ["Re-election spikes"],
              evidenceExamples: ["Spanner"],
              counterarguments: ["Clock drift"],
              keyQuestions: ["How do you fence stale leaders?"],
              commonPitfalls: ["Ignoring network asymmetries"],
              sources: [],
            },
            errorMessage: null,
            createdAt: "2026-12-01T10:00:00Z",
            updatedAt: "2026-12-01T10:01:00Z",
          },
        });
      }
      if (path === "/api/documents" && opts?.body instanceof FormData) {
        return Promise.resolve({
          document: {
            id: docId,
            kind: "resume",
            filename: "candidate-resume.pdf",
            mimeType: "application/pdf",
            byteSize: 2048,
            pageCount: 2,
            status: "extracting",
            errorMessage: null,
            summary: null,
            createdAt: "2026-12-01T10:00:00Z",
            updatedAt: "2026-12-01T10:00:00Z",
          },
          job: {
            id: docJobId,
            jobType: "document_extract",
            targetId: docId,
            status: "running",
            stage: "extracting_document",
            progressMessage: "Reading resume PDF",
            attempts: 1,
            maxAttempts: 2,
            errorCode: null,
            errorMessage: null,
            createdAt: "2026-12-01T10:00:00Z",
            startedAt: "2026-12-01T10:00:00Z",
            completedAt: null,
            updatedAt: "2026-12-01T10:00:00Z",
          },
        });
      }
      if (path === "/api/documents" && !opts?.method) {
        return Promise.resolve({
          documents: [
            {
              id: docId,
              kind: "resume",
              filename: "candidate-resume.pdf",
              mimeType: "application/pdf",
              byteSize: 2048,
              pageCount: 2,
              status: "ready",
              errorMessage: null,
              summary: { summary: "Backend systems resume" },
              createdAt: "2026-12-01T10:00:00Z",
              updatedAt: "2026-12-01T10:00:05Z",
            },
          ],
        });
      }
      if (path === "/api/sessions") {
        return Promise.resolve({
          session: makeV2InterviewSession(),
        });
      }
      return Promise.resolve({});
    },
  );

  render(createElement(Setup, { initial: { mode: "interview" } }));

  await screen.findByText(/Waking the voice server in the background/);
  expect(
    mocks.request.mock.calls.some((call) => call[0] === "/api/voice-warmup"),
  ).toBe(true);

  // Add custom topic and drive EventSource completion.
  fireEvent.click(screen.getByRole("button", { name: "+ Add your own topic" }));
  fireEvent.change(screen.getByLabelText("Prompt or topic title"), {
    target: { value: "Distributed Consensus in Fintech Systems" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Research & select topic" }),
  );
  await waitFor(() =>
    expect(
      FakeEventSource.instances.some((es) => es.url.includes(topicJobId)),
    ).toBe(true),
  );
  const topicStream = FakeEventSource.instances.find((es) =>
    es.url.includes(topicJobId),
  )!;
  act(() => {
    topicStream.emit({
      id: topicJobId,
      jobType: "topic_research",
      targetId: customTopicId,
      status: "completed",
      stage: "ready",
      progressMessage: "Ready",
      attempts: 1,
      maxAttempts: 2,
      errorCode: null,
      errorMessage: null,
      createdAt: "2026-12-01T10:00:00Z",
      startedAt: "2026-12-01T10:00:00Z",
      completedAt: "2026-12-01T10:00:04Z",
      updatedAt: "2026-12-01T10:00:04Z",
    });
  });
  await screen.findByText(/Focus on split-brain quorum safety/);

  // Upload a Resume PDF and complete via EventSource.
  const fileInput = screen.getByLabelText(/Upload PDF/i) as HTMLInputElement;
  const pdf = new File(["%PDF-1.4\nresume"], "candidate-resume.pdf", {
    type: "application/pdf",
  });
  fireEvent.change(fileInput, { target: { files: [pdf] } });
  await waitFor(() =>
    expect(
      FakeEventSource.instances.some((es) => es.url.includes(docJobId)),
    ).toBe(true),
  );
  const docStream = FakeEventSource.instances.find((es) =>
    es.url.includes(docJobId),
  )!;
  act(() => {
    docStream.emit({
      id: docJobId,
      jobType: "document_extract",
      targetId: docId,
      status: "completed",
      stage: "ready",
      progressMessage: "Ready",
      attempts: 1,
      maxAttempts: 2,
      errorCode: null,
      errorMessage: null,
      createdAt: "2026-12-01T10:00:00Z",
      startedAt: "2026-12-01T10:00:00Z",
      completedAt: "2026-12-01T10:00:04Z",
      updatedAt: "2026-12-01T10:00:04Z",
    });
  });
  await screen.findByText("candidate-resume.pdf");

  // Fill role + choose custom 10m duration pill and submit.
  fireEvent.change(screen.getByPlaceholderText(/Backend Engineer/i), {
    target: { value: "Staff Distributed Systems Engineer" },
  });
  fireEvent.click(screen.getByRole("button", { name: "10m" }));
  fireEvent.click(
    screen.getByRole("button", { name: /Check your microphone/ }),
  );

  await waitFor(() =>
    expect(
      mocks.request.mock.calls.some((call) => call[0] === "/api/sessions"),
    ).toBe(true),
  );
  const sessionCall = mocks.request.mock.calls.find(
    (call) => call[0] === "/api/sessions",
  )!;
  expect(sessionCall[2].body).toMatchObject({
    mode: "interview",
    interviewTrack: "job",
    topicId: customTopicId,
    documentId: docId,
    durationSeconds: 600,
    rubricTier: "v2",
    sessionContext: {
      targetRole: "Staff Distributed Systems Engineer",
    },
  });
});

it("handles presentation phase transitions and pre-grant cancellation safely in LiveRoom", async () => {
  const presentationSession = sessionSchema.parse({
    id: "30000000-0000-4000-8000-000000000002",
    mode: "presentation",
    rubricVersion: "presentation-v2",
    topic: previewTopics[0],
    difficulty: "standard",
    durationSeconds: 300,
    status: "created",
    createdAt: "2026-12-01T10:00:00Z",
    startedAt: null,
    completedAt: null,
    overallScore: null,
    transcript: null,
    scorecard: null,
    error: null,
  });

  // 1) Start and cancel while warming/connecting before audio starts -> must NOT call /complete!
  let resolveStart!: () => void;
  mocks.voiceStart.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        resolveStart = resolve;
      }),
  );
  const { rerender } = render(
    createElement(LiveRoom, { session: presentationSession }),
  );
  const startBtn = screen.getByRole("button", { name: /Start presentation/ });
  fireEvent.click(startBtn);
  await waitFor(() => expect(mocks.voiceStart).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "Cancel connection" }));
  expect(mocks.voiceStop).toHaveBeenCalledOnce();
  expect(mocks.request).not.toHaveBeenCalled();

  // Retry cleanly into active delivery phase -> transition to qa phase banner.
  mocks.voiceStart.mockImplementation(async () => {
    mocks.voiceListeners.get("call-start")?.({
      remainingMilliseconds: 300000,
      deadline: new Date(Date.now() + 300000).toISOString(),
    });
  });
  await act(async () => resolveStart());
  fireEvent.click(screen.getByRole("button", { name: /Start presentation/ }));
  await screen.findByText(/Delivery phase — first two-thirds/);
  act(() => {
    mocks.voiceListeners.get("phase")?.({
      phase: "qa",
      message: "Q&A is now open — take audience questions.",
    });
  });
  expect(
    screen.getByText("Q&A is now open — take audience questions."),
  ).toBeTruthy();

  // Rerender with GD shows "three distinct peers".
  rerender(
    createElement(LiveRoom, {
      session: {
        ...presentationSession,
        mode: "group_discussion",
        rubricVersion: "gd-v2",
      },
    }),
  );
  expect(screen.getByText(/three distinct peers/)).toBeTruthy();
});

it("streams live SSE stage updates in Processing and avoids /complete for created sessions", async () => {
  const retry = vi.fn();
  const baseSession = makeV2InterviewSession();

  // Created session should link back to mic check instead of calling /complete.
  const { rerender } = render(
    createElement(Processing, {
      session: {
        ...baseSession,
        status: "created",
        scorecard: null,
        transcript: null,
        overallScore: null,
      },
      retry,
    }),
  );
  expect(
    screen.getByRole("link", { name: /Return to microphone check/ }),
  ).toBeTruthy();
  expect(FakeEventSource.instances.length).toBeGreaterThanOrEqual(1);

  // Processing session receives SSE update and calls retry on terminal event.
  rerender(
    createElement(Processing, {
      session: {
        ...baseSession,
        status: "processing",
        scorecard: null,
        transcript: null,
        overallScore: null,
      },
      retry,
    }),
  );
  const stream =
    FakeEventSource.instances[FakeEventSource.instances.length - 1];
  act(() => {
    stream.emit(
      {
        id: baseSession.id,
        status: "processing",
        stage: "polishing_arguments",
        progressMessage: "Drafting stronger versions of your key arguments",
        turnCount: 6,
        overallScore: null,
      },
      "update",
    );
  });
  expect(
    screen.getByText("Drafting stronger versions of your key arguments"),
  ).toBeTruthy();
  expect(screen.getByText("6 turns captured so far.")).toBeTruthy();

  act(() => {
    stream.emit(
      {
        id: baseSession.id,
        status: "completed",
        stage: "ready",
        progressMessage: "Ready",
        turnCount: 6,
        overallScore: 80,
      },
      "done",
    );
  });
  expect(retry).toHaveBeenCalled();
});

it("lists and deletes saved PDFs in Account and renders History trend fallback", async () => {
  const docId = "40000000-0000-4000-8000-000000000099";
  mocks.request.mockImplementation(
    (path: string, _schema: unknown, opts?: { method?: string }) => {
      if (path === "/api/documents" && !opts?.method) {
        return Promise.resolve({
          documents: [
            {
              id: docId,
              kind: "viva_material",
              filename: "thesis-notes.pdf",
              mimeType: "application/pdf",
              byteSize: 4096,
              pageCount: 4,
              status: "ready",
              errorMessage: null,
              summary: null,
              createdAt: "2026-12-01T10:00:00Z",
              updatedAt: "2026-12-01T10:00:00Z",
            },
          ],
        });
      }
      if (path === `/api/documents/${docId}` && opts?.method === "DELETE") {
        return Promise.resolve({ deleted: true });
      }
      return Promise.resolve({ documents: [] });
    },
  );

  render(createElement(Account, { email: "student@example.edu" }));
  await screen.findByText("thesis-notes.pdf");
  fireEvent.click(screen.getByRole("button", { name: "Remove PDF" }));
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      `/api/documents/${docId}`,
      expect.anything(),
      expect.objectContaining({ method: "DELETE" }),
    ),
  );

  // History displays stats.focus and renders trend SVG even without stats.comparison.
  const sampleHistory: HistoryData = {
    sessions: [],
    nextCursor: null,
    stats: {
      completed: 2,
      averageScore: 76,
      focus: "Quantify your evidence early.",
      trend: [
        {
          id: "80000000-0000-4000-8000-000000000001",
          score: 72,
          completedAt: "2026-12-01T10:00:00Z",
        },
        {
          id: "80000000-0000-4000-8000-000000000002",
          score: 80,
          completedAt: "2026-12-02T10:00:00Z",
        },
      ],
    },
  };
  render(createElement(History, { sample: sampleHistory }));
  expect(screen.getByText("Quantify your evidence early.")).toBeTruthy();
  expect(screen.getByRole("img", { name: /Readiness scores/ })).toBeTruthy();
});

it("useEventStream decodes EventSource messages and closes on terminal events", () => {
  const schema = z.object({ status: z.string(), stage: z.string() });
  const { result, unmount } = renderHook(() =>
    useEventStream("/api/jobs/test/events", schema, true),
  );
  expect(FakeEventSource.instances).toHaveLength(1);
  const es = FakeEventSource.instances[0];
  act(() => {
    es.emit({ status: "completed", stage: "ready" });
  });
  expect(result.current.data).toEqual({ status: "completed", stage: "ready" });
  expect(result.current.done).toBe(true);
  expect(es.close).toHaveBeenCalled();
  unmount();
});
