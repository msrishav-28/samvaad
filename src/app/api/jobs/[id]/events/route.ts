import { after } from "next/server";
import { z } from "zod";
import { authConfigured } from "@/lib/server/config";
import { endpoint, fail, user } from "@/lib/server/http";
import { getOwnedJob, runSpecificJob } from "@/lib/server/jobs";
import { createSseResponse } from "@/lib/server/sse";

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
    const jobId = idSchema.parse(id);
    const initial = await getOwnedJob(owner.id, jobId);

    if (initial.status === "queued") {
      after(() => runSpecificJob(jobId));
    }

    return createSseResponse({
      signal: request.signal,
      pollIntervalMs: 800,
      maxDurationMs: 55_000,
      fetchSnapshot: () => getOwnedJob(owner.id, jobId),
      isTerminal: (job) =>
        job.status === "completed" || job.status === "failed",
    });
  });
