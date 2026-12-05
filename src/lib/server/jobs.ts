import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { admin } from "./supabase";
import { databaseError } from "./sessions";
import { gatewayReady } from "./gateway-readiness";
import { processDocumentExtraction } from "./documents";
import { processTopicResearch } from "./research";
import { processSession } from "./workflow";
import { fail } from "./http";
import { raiseSystemAlert, recordSystemEvent } from "./observability";

export type JobType = "topic_research" | "document_extract" | "session_review";

const jobSchema = z.object({
  id: z.uuid(),
  user_id: z.uuid().nullable(),
  job_type: z.enum(["topic_research", "document_extract", "session_review"]),
  target_id: z.uuid(),
  status: z.enum(["queued", "running", "completed", "failed"]),
  stage: z.string(),
  progress_message: z.string(),
  attempts: z.number().int(),
  max_attempts: z.number().int(),
  lease_token: z.uuid().nullable().optional(),
  error_code: z.string().nullable(),
  error_message: z.string().nullable(),
  created_at: z.string(),
  started_at: z.string().nullable(),
  completed_at: z.string().nullable(),
  updated_at: z.string(),
});

export function mapJob(row: unknown) {
  const j = jobSchema.parse(row);
  return {
    id: j.id,
    jobType: j.job_type,
    targetId: j.target_id,
    status: j.status,
    stage: j.stage,
    progressMessage: j.progress_message,
    attempts: j.attempts,
    maxAttempts: j.max_attempts,
    errorCode: j.error_code,
    errorMessage: j.error_message,
    createdAt: j.created_at,
    startedAt: j.started_at,
    completedAt: j.completed_at,
    updatedAt: j.updated_at,
  };
}

let lastWarmupCheck = 0;
let lastWarmupReady = false;
let warmupInFlight: Promise<boolean> | null = null;

/** Non-blocking Render gateway warmup triggered during setup/mic-check so live room feels instant. */
export function warmGatewayNonBlocking() {
  const wsUrl = process.env.SAMVAAD_VOICE_WS_URL;
  if (process.env.VOICE_RUNTIME_ENABLED !== "true" || !wsUrl) {
    return {
      enabled: false,
      ready: false,
      stage: "disabled" as const,
      estimatedSeconds: 0,
    };
  }
  const now = Date.now();
  if (now - lastWarmupCheck > 30000 && !warmupInFlight) {
    warmupInFlight = gatewayReady(wsUrl)
      .then((ready) => {
        lastWarmupReady = ready;
        lastWarmupCheck = Date.now();
        return ready;
      })
      .catch(() => {
        lastWarmupReady = false;
        lastWarmupCheck = Date.now();
        return false;
      })
      .finally(() => {
        warmupInFlight = null;
      });
  }
  return {
    enabled: true,
    ready: lastWarmupReady,
    stage: lastWarmupReady ? ("ready" as const) : ("warming_gateway" as const),
    estimatedSeconds: lastWarmupReady ? 0 : 35,
  };
}

export async function checkGatewayWarmup() {
  const wsUrl = process.env.SAMVAAD_VOICE_WS_URL;
  if (process.env.VOICE_RUNTIME_ENABLED !== "true" || !wsUrl) {
    return {
      enabled: false,
      ready: false,
      stage: "disabled" as const,
      estimatedSeconds: 0,
    };
  }
  const ready = await (warmupInFlight ?? gatewayReady(wsUrl));
  lastWarmupReady = ready;
  lastWarmupCheck = Date.now();
  return {
    enabled: true,
    ready,
    stage: ready ? ("ready" as const) : ("warming_gateway" as const),
    estimatedSeconds: ready ? 0 : 35,
  };
}

export async function enqueueJob(input: {
  userId: string;
  jobType: JobType;
  targetId: string;
  stage: string;
  progressMessage: string;
  payload?: Record<string, unknown>;
}) {
  const db = admin().schema("samvaad");
  const { data: existing } = await db
    .from("jobs")
    .select("*")
    .eq("user_id", input.userId)
    .eq("job_type", input.jobType)
    .eq("target_id", input.targetId)
    .in("status", ["queued", "running"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existing) return mapJob(existing);

  const { data, error } = await db
    .from("jobs")
    .insert({
      user_id: input.userId,
      job_type: input.jobType,
      target_id: input.targetId,
      status: "queued",
      stage: input.stage,
      progress_message: input.progressMessage,
      payload: input.payload ?? {},
    })
    .select("*")
    .single();
  databaseError(error);
  return mapJob(data);
}

export async function getOwnedJob(userId: string, jobId: string) {
  const { data, error } = await admin()
    .schema("samvaad")
    .from("jobs")
    .select("*")
    .eq("id", jobId)
    .eq("user_id", userId)
    .maybeSingle();
  databaseError(error);
  if (!data) fail("SESSION_NOT_FOUND", 404);
  return mapJob(data);
}

async function updateJobProgress(
  jobId: string,
  leaseToken: string | null | undefined,
  stage: string,
  progressMessage: string,
) {
  let req = admin()
    .schema("samvaad")
    .from("jobs")
    .update({
      stage,
      progress_message: progressMessage,
      updated_at: new Date().toISOString(),
    })
    .eq("id", jobId);
  if (leaseToken) req = req.eq("lease_token", leaseToken);
  await req;
}

async function executeClaimedJob(job: z.infer<typeof jobSchema>) {
  const db = admin().schema("samvaad");
  const started = performance.now();
  const lease = job.lease_token ?? null;
  try {
    if (job.job_type === "document_extract") {
      await processDocumentExtraction(job.target_id, (stage, msg) =>
        updateJobProgress(job.id, lease, stage, msg),
      );
    } else if (job.job_type === "topic_research") {
      await processTopicResearch(job.target_id, (stage, msg) =>
        updateJobProgress(job.id, lease, stage, msg),
      );
    } else if (job.job_type === "session_review") {
      await updateJobProgress(
        job.id,
        lease,
        "analyzing_session",
        "Silent reviewer and coach are analyzing your transcript",
      );
      const ok = await processSession(job.target_id);
      if (!ok) throw new Error("SCORING_DEFERRED_OR_FAILED");
    }
    let finishQuery = db
      .from("jobs")
      .update({
        status: "completed",
        stage: "ready",
        progress_message: "Ready",
        completed_at: new Date().toISOString(),
        lease_token: null,
        lease_until: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", job.id);
    if (lease) finishQuery = finishQuery.eq("lease_token", lease);
    await finishQuery;

    await recordSystemEvent({
      source: "worker",
      level: "info",
      event: "job_completed",
      code: job.job_type,
      correlationId: job.id,
      durationMs: Math.round(performance.now() - started),
    });
  } catch (error) {
    const exhausted = job.attempts >= job.max_attempts;
    const backoffSeconds = job.attempts <= 1 ? 30 : 120;
    const errCode =
      error instanceof Error ? error.message.slice(0, 60) : "JOB_FAILED";
    let failQuery = db
      .from("jobs")
      .update({
        status: exhausted ? "failed" : "queued",
        stage: exhausted ? "failed" : job.stage,
        progress_message: exhausted
          ? "Could not complete this background task."
          : "Retrying shortly...",
        run_after: new Date(Date.now() + backoffSeconds * 1000).toISOString(),
        lease_token: null,
        lease_until: null,
        error_code: errCode,
        error_message: exhausted
          ? "Background task exhausted retries."
          : "Temporary failure; retry scheduled.",
        updated_at: new Date().toISOString(),
      })
      .eq("id", job.id);
    if (lease) failQuery = failQuery.eq("lease_token", lease);
    await failQuery;

    await recordSystemEvent({
      source: "worker",
      level: exhausted ? "error" : "warn",
      event: exhausted ? "job_exhausted" : "job_retry_scheduled",
      code: errCode,
      correlationId: job.id,
      durationMs: Math.round(performance.now() - started),
      meta: { jobType: job.job_type, attempts: job.attempts },
    });

    if (exhausted) {
      await raiseSystemAlert({
        alertKey: `job_failed:${job.job_type}`,
        severity: "warning",
        message: `Background job ${job.job_type} exhausted ${job.max_attempts} attempts (${errCode}).`,
      });
    }
  }
}

export async function runSpecificJob(jobId: string) {
  const workerId = randomUUID();
  const { data, error } = await admin()
    .schema("samvaad")
    .rpc("claim_next_jobs", {
      p_worker: workerId,
      p_types: ["document_extract", "topic_research", "session_review"],
      p_limit: 1,
      p_job_id: jobId,
    });
  databaseError(error);
  const jobs = z.array(jobSchema).parse(data ?? []);
  if (!jobs.length) return false;
  await executeClaimedJob(jobs[0]);
  return true;
}

export async function drainPendingJobs(
  types: JobType[] = ["document_extract", "topic_research", "session_review"],
  limit = 4,
) {
  const workerId = randomUUID();
  const { data, error } = await admin()
    .schema("samvaad")
    .rpc("claim_next_jobs", {
      p_worker: workerId,
      p_types: types,
      p_limit: limit,
    });
  databaseError(error);
  const jobs = z.array(jobSchema).parse(data ?? []);
  for (const job of jobs) {
    await executeClaimedJob(job);
  }
  return jobs.length;
}
