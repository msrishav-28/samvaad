import { z } from "zod";
import {
  argumentPolishSchema,
  difficultySchema,
  documentSummarySchema,
  durationSecondsSchema,
  observerNotesSchema,
  scorecardModelSchema,
  sessionContextSchema,
  sessionStatusSchema,
  topicBriefSchema,
  validateScorecard,
} from "@/lib/domain/samvaad";
import {
  interviewTrackSchema,
  rubricVersionSchema,
  type RubricVersion,
} from "@/lib/domain/practice-mode";

export const topicSchema = z.object({
  id: z.uuid(),
  title: z.string().min(1),
  category: z.string(),
  description: z.string(),
});
export const customTopicSchema = topicSchema.extend({
  isCustom: z.boolean(),
  status: z.enum(["queued", "researching", "ready", "failed"]),
  researchBrief: topicBriefSchema.nullable(),
  researchError: z.string().nullable(),
});
export type CustomTopic = z.infer<typeof customTopicSchema>;

export const documentItemSchema = z.object({
  id: z.uuid(),
  kind: z.enum(["resume", "viva_material"]),
  filename: z.string(),
  mimeType: z.enum(["application/pdf", "text/plain"]),
  byteSize: z.number().int().nonnegative(),
  status: z.enum(["uploaded", "extracting", "ready", "failed", "deleted"]),
  pageCount: z.number().int().nullable(),
  structuredSummary: documentSummarySchema.nullable(),
  errorMessage: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ProductDocument = z.infer<typeof documentItemSchema>;

export const jobItemSchema = z.object({
  id: z.uuid(),
  jobType: z.enum(["topic_research", "document_extract", "session_review"]),
  targetId: z.uuid(),
  status: z.enum(["queued", "running", "completed", "failed"]),
  stage: z.string(),
  progressMessage: z.string(),
  attempts: z.number().int(),
  maxAttempts: z.number().int(),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  updatedAt: z.string(),
});
export type ProductJob = z.infer<typeof jobItemSchema>;

export const gatewayWarmupSchema = z.object({
  enabled: z.boolean(),
  ready: z.boolean(),
  stage: z.enum(["disabled", "warming_gateway", "ready"]),
  estimatedSeconds: z.number().int().nonnegative(),
});
export type GatewayWarmup = z.infer<typeof gatewayWarmupSchema>;

export const topicsSchema = z.object({ topics: z.array(topicSchema).max(5) });
export const customTopicsListSchema = z.object({
  topics: z.array(customTopicSchema),
});
export const documentsListSchema = z.object({
  documents: z.array(documentItemSchema),
});
export type Topic = z.infer<typeof topicSchema>;

export const summarySchema = z.object({
  mode: z
    .enum(["interview", "viva", "debate", "group_discussion", "presentation"])
    .optional(),
  rubricVersion: z.string().min(1).optional(),
  interviewTrack: interviewTrackSchema.nullable().optional(),
  documentId: z.uuid().nullable().optional(),
  sessionContext: sessionContextSchema.optional(),
  id: z.uuid(),
  topic: topicSchema,
  difficulty: difficultySchema,
  durationSeconds: durationSecondsSchema,
  status: sessionStatusSchema,
  createdAt: z.iso.datetime({ offset: true }),
  startedAt: z.iso.datetime({ offset: true }).nullable(),
  completedAt: z.iso.datetime({ offset: true }).nullable(),
  overallScore: z.number().int().min(0).max(100).nullable(),
});
export type SessionSummary = z.infer<typeof summarySchema>;

export const sessionSchema = summarySchema
  .extend({
    transcript: z
      .object({
        raw: z.string(),
        parsed: z.boolean(),
        turns: z.array(
          z
            .object({
              speaker: z.enum(["assistant", "user"]),
              text: z.string(),
              actor: z
                .enum([
                  "student",
                  "coach",
                  "moderator",
                  "peer_a",
                  "peer_b",
                  "peer_c",
                  "interviewer",
                  "examiner",
                  "opponent",
                  "audience",
                ])
                .optional(),
              delivery: z.enum(["provider-final", "sent"]).optional(),
            })
            .superRefine((turn, ctx) => {
              if (
                (turn.actor &&
                  (turn.actor === "student") !== (turn.speaker === "user")) ||
                (turn.delivery &&
                  (turn.delivery === "provider-final") !==
                    (turn.speaker === "user"))
              )
                ctx.addIssue({
                  code: "custom",
                  message:
                    "Transcript actor/delivery must match the evidence channel.",
                });
            }),
        ),
      })
      .nullable(),
    scorecard: scorecardModelSchema.nullable(),
    argumentPolishes: z.array(argumentPolishSchema).nullable().optional(),
    observerNotes: observerNotesSchema.nullable().optional(),
    error: z
      .object({ code: z.string(), message: z.string(), retryable: z.boolean() })
      .nullable(),
  })
  .superRefine((session, ctx) => {
    if (session.mode && !session.rubricVersion)
      ctx.addIssue({ code: "custom", message: "Mode requires rubric version" });
    if (
      session.status === "completed" &&
      (!session.scorecard || !session.transcript)
    )
      ctx.addIssue({
        code: "custom",
        message: "Completed session requires verified feedback.",
      });
    if (session.scorecard) {
      try {
        if (!session.transcript) throw new Error();
        const rubricParsed = session.rubricVersion
          ? rubricVersionSchema.safeParse(session.rubricVersion)
          : null;
        const rubric: RubricVersion | undefined = rubricParsed?.success
          ? rubricParsed.data
          : undefined;
        const validated = validateScorecard(
          session.scorecard,
          session.transcript,
          rubric,
        );
        if (
          validated.overallScore !== session.scorecard.overallScore ||
          validated.overallScore !== session.overallScore
        )
          throw new Error();
      } catch {
        ctx.addIssue({
          code: "custom",
          message: "Invalid scorecard evidence or total.",
        });
      }
    }
  });
export const sessionResponseSchema = z.object({ session: sessionSchema });
export type ProductSession = z.infer<typeof sessionSchema>;

export const historySchema = z.object({
  sessions: z.array(summarySchema),
  nextCursor: z.string().nullable(),
  stats: z.object({
    comparison: z
      .object({
        mode: z.enum([
          "interview",
          "viva",
          "debate",
          "group_discussion",
          "presentation",
        ]),
        topicId: z.uuid(),
        rubricVersion: z.string().min(1),
        count: z.number().int().min(2),
        baselineScore: z.number().min(0).max(100),
        latestScore: z.number().min(0).max(100),
        bestScore: z.number().min(0).max(100),
        trend: z
          .array(
            z.object({
              id: z.uuid(),
              score: z.number().min(0).max(100),
              completedAt: z.iso.datetime({ offset: true }),
            }),
          )
          .min(2)
          .max(20),
      })
      .nullable()
      .optional(),
    completed: z.number().int().nonnegative(),
    averageScore: z.number().min(0).max(100).nullable(),
    focus: z.string().nullable(),
    trend: z
      .array(
        z.object({
          id: z.uuid(),
          score: z.number().min(0).max(100),
          completedAt: z.iso.datetime({ offset: true }),
        }),
      )
      .max(20),
  }),
});
export type HistoryData = z.infer<typeof historySchema>;
export const difficultyLabels = {
  gentle: "Gentle",
  standard: "Standard",
  intense: "Intense",
} as const;
export const statusLabels = {
  created: "Ready to begin",
  awaiting_voice: "Connecting",
  in_progress: "In progress",
  processing: "Preparing feedback",
  completed: "Completed",
  failed: "Needs attention",
  expired: "Expired",
} as const;
export function sessionHref(session: SessionSummary) {
  if (session.status === "completed") return `/report/${session.id}`;
  if (session.status === "created")
    return `/practice/session/${session.id}/check`;
  if (
    session.status === "processing" ||
    session.status === "failed" ||
    session.status === "expired"
  )
    return `/practice/session/${session.id}/processing`;
  return `/practice/session/${session.id}`;
}
