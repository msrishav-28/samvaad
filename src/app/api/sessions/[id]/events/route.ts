import { after } from "next/server";
import { z } from "zod";
import { PROGRESS_STAGES } from "@/lib/domain/practice-mode";
import { authConfigured } from "@/lib/server/config";
import { endpoint, fail, user } from "@/lib/server/http";
import { warmGatewayNonBlocking } from "@/lib/server/jobs";
import { ownedSession } from "@/lib/server/sessions";
import { createSseResponse } from "@/lib/server/sse";
import { processSession } from "@/lib/server/workflow";

export const runtime = "nodejs";
export const maxDuration = 60;

const idSchema = z.uuid();

export const GET = (
  request: Request,
  context: { params: Promise<{ id: string }> },
) =>
  endpoint(async () => {
    if (!authConfigured()) fail("SERVICE_UNAVAILABLE", 503);
    const owner = await user();
    const { id } = await context.params;
    const sessionId = idSchema.parse(id);
    const initial = await ownedSession(owner.id, sessionId);

    if (initial.status === "processing") {
      after(() => processSession(sessionId));
    }

    return createSseResponse({
      signal: request.signal,
      pollIntervalMs: 1000,
      maxDurationMs: 55_000,
      fetchSnapshot: async () => {
        const s = await ownedSession(owner.id, sessionId);
        const gateway = warmGatewayNonBlocking();
        let stage = "ready";
        let progressMessage: string = PROGRESS_STAGES.ready;
        if (s.status === "created") {
          stage = gateway.ready ? "ready" : "warming_gateway";
          progressMessage = gateway.ready
            ? PROGRESS_STAGES.ready
            : PROGRESS_STAGES.warming_gateway;
        } else if (
          s.status === "awaiting_voice" ||
          s.status === "in_progress"
        ) {
          stage = s.status;
          progressMessage = "Live voice round in progress";
        } else if (s.status === "processing") {
          stage = "analyzing_session";
          progressMessage = PROGRESS_STAGES.analyzing_session;
        } else if (s.status === "failed" || s.status === "expired") {
          stage = "failed";
          progressMessage = s.error?.message ?? "Session could not complete.";
        }
        return {
          id: s.id,
          status: s.status,
          stage,
          progressMessage,
          turnCount: s.transcript?.turns.length ?? 0,
          overallScore: s.overallScore,
          gateway,
          error: s.error,
        };
      },
      isTerminal: (snap) =>
        ["completed", "failed", "expired"].includes(snap.status),
    });
  });
