import "server-only";
import { randomBytes, createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { admin } from "./supabase";
import { databaseError, ownedSession } from "./sessions";
import { monthlyVoiceMinutes, voiceConfig, reasoningConfig } from "./config";
import { scoreTranscript } from "./scoring";
import { AppError } from "./http";
import { transcriptReady, type Transcript } from "../domain/samvaad";
import { sessionSchema } from "../product-contracts";
import {
  interviewTrackSchema,
  practiceModeSchema,
  rubricVersion,
} from "../domain/practice-mode";
import { SPEECH_PROTOCOL, speechGrantSchema } from "../voice/protocol";
import { gatewayReady } from "./gateway-readiness";
import { raiseSystemAlert, recordSystemEvent } from "./observability";

export async function operation(name: string, args: Record<string, unknown>) {
  const { data, error } = await admin().schema("samvaad").rpc(name, args);
  databaseError(error);
  return data;
}

export async function openVoice(owner: string, id: string) {
  const session = sessionSchema.parse(await ownedSession(owner, id));
  const config = voiceConfig(session.durationSeconds, session.mode);
  reasoningConfig();
  if (
    process.env.VOICE_GATEWAY_WARMUP_ENABLED === "true" &&
    !(await gatewayReady(config.websocketUrl))
  )
    throw new AppError("VOICE_WARMING", 503, true);
  const grant = randomBytes(32).toString("base64url");
  const result = z
    .object({ runId: z.uuid(), expiresAt: z.iso.datetime({ offset: true }) })
    .parse(
      await operation("reserve_speech", {
        p_user: owner,
        p_session: id,
        p_hash: createHash("sha256").update(grant).digest("hex"),
        p_minutes: monthlyVoiceMinutes(),
      }),
    );
  return speechGrantSchema.parse({
    ...result,
    grant,
    websocketUrl: config.websocketUrl,
    protocol: SPEECH_PROTOCOL,
  });
}

export async function requestCompletion(owner: string, id: string) {
  await operation("request_speech_completion", {
    p_user: owner,
    p_session: id,
  });
  return ownedSession(owner, id);
}

const workSchema = z.object({
  id: z.uuid(),
  transcript: sessionSchema.shape.transcript,
  scoreAttempts: z.number().int().min(0).max(2),
  mode: practiceModeSchema,
  rubricVersion: z.string().min(1).optional(),
  interviewTrack: interviewTrackSchema.nullable().optional(),
  difficulty: z.string().optional(),
  durationSeconds: z.number().int().optional(),
  terminalReason: z.string().nullable().optional(),
  topic: z.string().min(1).max(240),
  topicBrief: z.unknown().optional(),
  documentSummary: z.unknown().optional(),
  sessionContext: z.unknown().optional(),
});

export async function processSession(id: string): Promise<boolean> {
  const token = randomUUID();
  const claimed = await operation("claim_speech_work", {
    p_session: id,
    p_token: token,
  });
  if (!claimed) return true;
  const work = workSchema.parse(claimed);
  const advance = async (action: string, data: unknown = {}) =>
    operation("advance_work", {
      p_session: id,
      p_token: token,
      p_action: action,
      p_data: data,
    });
  try {
    const transcript: Transcript | null = work.transcript;
    if (!transcript || !transcriptReady(transcript)) {
      await advance("fail", { code: "TRANSCRIPT_UNAVAILABLE" });
      return false;
    }
    reasoningConfig();
    const scoringStarted = performance.now();
    for (let attempt = work.scoreAttempts; attempt < 2; attempt++) {
      if ((await advance("score_attempt")) !== true) return false;
      let score;
      try {
        score = await scoreTranscript({
          transcript,
          mode: work.mode,
          rubricVersion: work.rubricVersion,
          interviewTrack: work.interviewTrack,
          difficulty: work.difficulty,
          durationSeconds: work.durationSeconds,
          terminalReason: work.terminalReason,
          topic: work.topic,
          topicBrief: work.topicBrief,
          documentSummary: work.documentSummary,
          sessionContext: work.sessionContext,
        });
      } catch (scoringError) {
        const errMessage =
          scoringError instanceof Error
            ? scoringError.message
            : "SCORING_FAILED";
        if (attempt === 1) {
          await advance("fail", { code: "SCORING_FAILED" });
          await recordSystemEvent({
            source: "worker",
            level: "error",
            event: "session_scoring_failed",
            code: "SCORING_FAILED",
            correlationId: id,
            durationMs: Math.round(performance.now() - scoringStarted),
            meta: { mode: work.mode, error: errMessage.slice(0, 100) },
          });
          await raiseSystemAlert({
            alertKey: "session_scoring_failed",
            severity: "warning",
            message: `Session scoring failed after retry (${work.mode}).`,
          });
          return false;
        }
        await recordSystemEvent({
          source: "worker",
          level: "warn",
          event: "session_scoring_retry",
          code: "SCORING_RETRY",
          correlationId: id,
          meta: { mode: work.mode, attempt },
        });
        continue;
      }
      await advance("complete", score);
      await recordSystemEvent({
        source: "worker",
        level: "info",
        event: "session_scored",
        code: work.mode,
        correlationId: id,
        durationMs: Math.round(performance.now() - scoringStarted),
        meta: {
          overallScore: score.overallScore,
          rubricVersion:
            work.rubricVersion ?? rubricVersion(work.mode, work.interviewTrack),
        },
      });
      return true;
    }
    await advance("fail", { code: "SCORING_FAILED" });
    return false;
  } catch (error) {
    await advance("retry");
    const code =
      error instanceof AppError
        ? error.code
        : error instanceof Error && error.message === "CONFIGURATION"
          ? "CONFIGURATION"
          : "INTERNAL_ERROR";
    console.warn(
      JSON.stringify({ event: "session_processing_deferred", code }),
    );
    return false;
  }
}

export async function recoverDueSessions() {
  const db = admin().schema("samvaad");
  const now = new Date().toISOString();
  const expiry = await db
    .from("sessions")
    .update({
      status: "expired",
      error_code: "SESSION_EXPIRED",
      error_message: "This round expired before it started.",
      updated_at: now,
    })
    .eq("status", "created")
    .lt("created_at", new Date(Date.now() - 1800000).toISOString());
  databaseError(expiry.error);
  const { data, error } = await db
    .from("sessions")
    .select("id")
    .in("status", ["processing", "awaiting_voice", "in_progress"])
    .lte("next_poll_at", now)
    .or(`work_until.is.null,work_until.lt.${now}`)
    .order("status", { ascending: false })
    .order("next_poll_at", { ascending: true })
    .limit(2);
  databaseError(error);
  const rows = z.array(z.object({ id: z.uuid() })).parse(data);
  for (const row of rows) {
    try {
      await processSession(row.id);
    } catch (sessionError) {
      const code =
        sessionError instanceof AppError ? sessionError.code : "INTERNAL_ERROR";
      await recordSystemEvent({
        source: "worker",
        level: "warn",
        event: "session_recovery_failed",
        code,
        correlationId: row.id,
      });
    }
  }
  return { checked: rows.length };
}
