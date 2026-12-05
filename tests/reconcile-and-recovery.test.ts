import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  updateFn: vi.fn(),
  selectIds: vi.fn(),
  claimRpc: vi.fn(),
  advanceRpc: vi.fn(),
  score: vi.fn(),
}));

vi.mock("../src/lib/server/supabase", () => ({
  admin: () => ({
    schema: () => ({
      rpc: (name: string, args: Record<string, unknown>) => {
        if (name === "claim_speech_work") return mocks.claimRpc(args);
        if (name === "advance_work") return mocks.advanceRpc(args);
        return Promise.resolve({ data: null, error: null });
      },
      from: () => ({
        update: (payload: Record<string, unknown>) => ({
          eq: () => ({
            lt: () => mocks.updateFn(payload),
          }),
        }),
        select: () => ({
          in: () => ({
            lte: () => ({
              or: () => ({
                order: () => ({
                  order: () => ({
                    limit: (n: number) => mocks.selectIds(n),
                  }),
                }),
              }),
            }),
          }),
        }),
      }),
    }),
  }),
}));

vi.mock("../src/lib/server/scoring", () => ({
  scoreTranscript: mocks.score,
}));

vi.mock("../src/lib/server/jobs", () => ({
  warmGatewayNonBlocking: vi.fn(),
  drainPendingJobs: vi.fn().mockResolvedValue(0),
}));

import { GET } from "../src/app/api/internal/reconcile/route";

const firstId = "40000000-0000-4000-8000-000000000001";
const secondId = "40000000-0000-4000-8000-000000000002";

describe("internal reconcile and recovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CRON_SECRET", "c".repeat(32));
    mocks.updateFn.mockResolvedValue({ error: null });
    mocks.selectIds.mockResolvedValue({
      data: [{ id: firstId }, { id: secondId }],
      error: null,
    });
    mocks.claimRpc.mockResolvedValue({ data: null, error: null });
    mocks.advanceRpc.mockResolvedValue({ data: true, error: null });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("rejects missing, short, or mismatched CRON_SECRET", async () => {
    const noAuth = await GET(
      new Request("http://127.0.0.1:3000/api/internal/reconcile"),
    );
    expect(noAuth.status).toBe(403);

    const wrongAuth = await GET(
      new Request("http://127.0.0.1:3000/api/internal/reconcile", {
        headers: { Authorization: `Bearer ${"x".repeat(32)}` },
      }),
    );
    expect(wrongAuth.status).toBe(403);

    vi.stubEnv("CRON_SECRET", "short");
    const badConfig = await GET(
      new Request("http://127.0.0.1:3000/api/internal/reconcile", {
        headers: { Authorization: "Bearer short" },
      }),
    );
    expect(badConfig.status).toBe(503);
  });

  it("expires stale created sessions with updated_at and isolates recovery errors across rows", async () => {
    mocks.claimRpc
      .mockResolvedValueOnce({ data: null, error: { message: "DB_TIMEOUT" } })
      .mockResolvedValueOnce({ data: null, error: null });

    const response = await GET(
      new Request("http://127.0.0.1:3000/api/internal/reconcile", {
        headers: { Authorization: `Bearer ${"c".repeat(32)}` },
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ checked: 2, jobsProcessed: 0 });
    expect(mocks.updateFn).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "expired",
        error_code: "SESSION_EXPIRED",
        updated_at: expect.any(String),
      }),
    );
    expect(mocks.selectIds).toHaveBeenCalledWith(2);
    expect(mocks.claimRpc).toHaveBeenCalledTimes(2);
  });
});
