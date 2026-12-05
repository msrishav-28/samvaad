import { z } from "zod";
import {
  practiceModeSchema,
  interviewTrackSchema,
  V2_RUBRICS,
  type RubricVersion,
} from "./practice-mode";

export const sessionStatusSchema = z.enum([
  "created",
  "awaiting_voice",
  "in_progress",
  "processing",
  "completed",
  "failed",
  "expired",
]);
export type SessionStatus = z.infer<typeof sessionStatusSchema>;

export const difficultySchema = z.enum(["gentle", "standard", "intense"]);
export type Difficulty = z.infer<typeof difficultySchema>;

export const MIN_DURATION_SECONDS = 120;
export const MAX_DURATION_SECONDS = 900;
export const PRESET_DURATIONS = [180, 300] as const;

export const SCORE_DIMENSIONS = [
  "clarity",
  "structure",
  "relevance",
  "evidence",
  "counterargument_handling",
  "conciseness",
  "composure",
  "closing",
] as const;
export type ScoreDimension = (typeof SCORE_DIMENSIONS)[number];

export const DIMENSION_GUIDE: Record<
  ScoreDimension,
  { label: string; description: string }
> = {
  clarity: {
    label: "Did people understand you quickly",
    description: "Clear language and a direct point.",
  },
  structure: {
    label: "Did your point have shape",
    description: "Claim, reason, example, conclusion.",
  },
  relevance: {
    label: "Did you stay on topic",
    description: "Focus on the selected practice topic and task.",
  },
  evidence: {
    label: "Did you support your point",
    description: "Examples, facts, reasoning, concrete cases.",
  },
  counterargument_handling: {
    label: "Did you respond when challenged",
    description: "A direct response instead of repetition.",
  },
  conciseness: {
    label: "Did you avoid rambling",
    description: "Efficient use of speaking time.",
  },
  composure: {
    label: "Did you stay steady",
    description:
      "Coherent written response and recovery after a challenge; no vocal inference.",
  },
  closing: {
    label: "Did you end strongly",
    description: "A clear final position or summary.",
  },
};

export const samvaadTopics = [
  {
    title: "Should colleges allow AI tools for assignments?",
    category: "Education",
    description:
      "Where is the line between using AI as a tool and letting it do the work?",
    sortOrder: 1,
  },
  {
    title: "Is remote work better for early career growth?",
    category: "Career",
    description:
      "Does remote work build skills, or delay the feedback that early careers need?",
    sortOrder: 2,
  },
  {
    title: "Should social media have age verification?",
    category: "Society",
    description:
      "Would age checks protect teenagers, or create new privacy and access problems?",
    sortOrder: 3,
  },
  {
    title: "Are internships better than classroom learning?",
    category: "Education",
    description:
      "Which setting teaches you faster: a classroom or a real workplace?",
    sortOrder: 4,
  },
  {
    title: "Should India prioritize AI skills in every degree?",
    category: "Policy",
    description:
      "Should every degree include AI skills, or only the courses that need them?",
    sortOrder: 5,
  },
] as const;

export const durationSecondsSchema = z
  .number()
  .int()
  .min(MIN_DURATION_SECONDS)
  .max(MAX_DURATION_SECONDS)
  .refine((value) => value % 60 === 0, {
    message: "Duration must be in whole minutes (2 to 15 minutes).",
  });

export function durationAllowed(durationSeconds: number, maxSeconds: number) {
  return (
    Number.isInteger(durationSeconds) &&
    durationSeconds >= MIN_DURATION_SECONDS &&
    durationSeconds <= Math.min(MAX_DURATION_SECONDS, maxSeconds) &&
    durationSeconds % 60 === 0
  );
}

export const sessionContextSchema = z
  .object({
    targetRole: z.string().trim().min(2).max(120).optional(),
    companyContext: z.string().trim().min(2).max(200).optional(),
    interviewPurpose: z.string().trim().min(4).max(300).optional(),
    stance: z.enum(["for", "against", "open"]).optional(),
    audience: z.string().trim().min(2).max(160).optional(),
    goal: z.string().trim().min(4).max(240).optional(),
    notes: z.string().trim().min(4).max(2000).optional(),
  })
  .strict();
export type SessionContext = z.infer<typeof sessionContextSchema>;

export const samvaadSetupSchema = z
  .object({
    topicId: z.uuid(),
    difficulty: difficultySchema,
    durationSeconds: durationSecondsSchema,
    mode: practiceModeSchema.optional(),
    interviewTrack: interviewTrackSchema.optional(),
    documentId: z.uuid().optional(),
    sessionContext: sessionContextSchema.optional(),
    rubricTier: z.enum(["v1", "v2"]).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const effectiveMode = value.mode ?? "group_discussion";
    if (effectiveMode !== "interview" && value.interviewTrack) {
      ctx.addIssue({
        code: "custom",
        message: "interviewTrack is only valid in interview mode.",
      });
    }
    if (
      effectiveMode === "interview" &&
      value.interviewTrack === "job" &&
      !value.sessionContext?.targetRole &&
      !value.documentId
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Job interviews require a targetRole or an uploaded resume.",
      });
    }
    if (
      value.documentId &&
      effectiveMode !== "interview" &&
      effectiveMode !== "viva"
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Uploaded PDFs are supported for interview and viva modes.",
      });
    }
  });
export type SamvaadSetup = z.infer<typeof samvaadSetupSchema>;

export const topicBriefSchema = z.object({
  summary: z.string().trim().min(10).max(1000),
  proArguments: z.array(z.string().trim().min(5).max(300)).min(1).max(6),
  conArguments: z.array(z.string().trim().min(5).max(300)).min(1).max(6),
  evidenceExamples: z.array(z.string().trim().min(5).max(300)).max(6),
  counterarguments: z.array(z.string().trim().min(5).max(300)).max(6),
  keyQuestions: z.array(z.string().trim().min(5).max(240)).max(6),
  commonPitfalls: z.array(z.string().trim().min(5).max(240)).max(5),
  sources: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(200),
        url: z.string().trim().max(500).optional(),
        note: z.string().trim().max(300).optional(),
      }),
    )
    .max(6)
    .default([]),
});
export type TopicBrief = z.infer<typeof topicBriefSchema>;

export const resumeSummarySchema = z.object({
  kind: z.literal("resume"),
  candidateSummary: z.string().trim().min(10).max(800),
  roles: z.array(z.string().trim().min(2).max(200)).max(10),
  projects: z.array(z.string().trim().min(5).max(300)).max(10),
  skills: z.array(z.string().trim().min(1).max(80)).max(30),
  claimsToProbe: z.array(z.string().trim().min(5).max(300)).max(8),
});

export const vivaSummarySchema = z.object({
  kind: z.literal("viva_material"),
  summary: z.string().trim().min(10).max(1000),
  coreConcepts: z.array(z.string().trim().min(3).max(240)).max(12),
  methodology: z.array(z.string().trim().min(5).max(300)).max(8),
  assumptions: z.array(z.string().trim().min(5).max(300)).max(8),
  edgeCases: z.array(z.string().trim().min(5).max(300)).max(8),
  vivaQuestions: z.array(z.string().trim().min(5).max(300)).max(10),
});

export const documentSummarySchema = z.discriminatedUnion("kind", [
  resumeSummarySchema,
  vivaSummarySchema,
]);
export type DocumentSummary = z.infer<typeof documentSummarySchema>;

export const MIN_SCORABLE_USER_CHARS = 120;

export type TranscriptTurn = {
  speaker: "assistant" | "user";
  text: string;
  actor?:
    | "student"
    | "coach"
    | "moderator"
    | "peer_a"
    | "peer_b"
    | "peer_c"
    | "interviewer"
    | "examiner"
    | "opponent"
    | "audience";
  delivery?: "provider-final" | "sent";
};
export type Transcript = {
  raw: string;
  turns: TranscriptTurn[];
  parsed: boolean;
};

export function transcriptReady(transcript: Transcript) {
  const userText = transcript.turns
    .filter((turn) => turn.speaker === "user")
    .map((turn) => turn.text)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  return (
    transcript.parsed &&
    transcript.turns.some((turn) => turn.speaker === "assistant") &&
    transcript.turns.some((turn) => turn.speaker === "user") &&
    userText.length >= MIN_SCORABLE_USER_CHARS
  );
}

export function calculateOverallScore(scores: readonly (number | null)[]) {
  const applicable = scores.filter((score): score is number => score !== null);
  if (
    !applicable.length ||
    applicable.some(
      (score) => !Number.isInteger(score) || score < 1 || score > 5,
    )
  ) {
    throw new Error("INVALID_DIMENSIONS");
  }
  const total = applicable.reduce((sum, score) => sum + score, 0);
  return Math.round((total * 20) / applicable.length);
}

const dimensionBaseShape = {
  dimension: z.string().trim().min(2).max(64),
  label: z.string().trim().min(2).max(160).optional(),
  notApplicable: z.boolean().optional(),
  score: z.union([z.number().int().min(0).max(5), z.null()]),
  reason: z.string().trim().min(20).max(500),
  evidenceQuote: z.string().trim().max(500).nullable(),
};

function refineDimensionScore(
  value: { notApplicable?: boolean; score: number | null },
  ctx: z.RefinementCtx,
) {
  if (value.notApplicable) {
    if (value.score !== null && value.score !== 0) {
      ctx.addIssue({
        code: "custom",
        message: "Not-applicable dimension must have null or 0 score.",
      });
    }
    return;
  }
  if (value.score === null || value.score < 1) {
    ctx.addIssue({
      code: "custom",
      message: "Applicable dimension requires integer score 1..5.",
    });
  }
}

export const scoreDimensionJsonSchema = z
  .object(dimensionBaseShape)
  .strict()
  .superRefine(refineDimensionScore);

export const scoreDimensionSchema = z
  .object(dimensionBaseShape)
  .strict()
  .superRefine(refineDimensionScore)
  .transform((value) => ({
    ...value,
    score: value.notApplicable ? 0 : (value.score as number),
  }));
export type DimensionScore = z.infer<typeof scoreDimensionSchema>;

export const momentSchema = z
  .object({
    title: z.string().trim().min(5).max(120),
    reason: z.string().trim().min(20).max(500),
    quote: z.string().trim().max(500).nullable(),
  })
  .strict();
export type Moment = z.infer<typeof momentSchema>;

export const practiceActionSchema = z
  .object({
    title: z.string().trim().min(5).max(120),
    detail: z.string().trim().min(20).max(400),
  })
  .strict();
export type PracticeAction = z.infer<typeof practiceActionSchema>;

export const argumentPolishSchema = z
  .object({
    originalClaim: z.string().trim().min(8).max(400),
    whyWeak: z.string().trim().min(15).max(400),
    elevatedArgument: z.string().trim().min(20).max(600),
    evidenceTip: z.string().trim().min(10).max(300),
  })
  .strict();
export type ArgumentPolish = z.infer<typeof argumentPolishSchema>;

export const observerNotesSchema = z
  .object({
    participationBalance: z.string().trim().min(10).max(400),
    buildOnPeersSummary: z.string().trim().min(10).max(400),
    missedOpenings: z.array(z.string().trim().min(8).max(300)).max(5),
    keyObservations: z.array(z.string().trim().min(8).max(300)).min(1).max(6),
    pacingNotes: z.string().trim().min(8).max(300),
  })
  .strict();
export type ObserverNotes = z.infer<typeof observerNotesSchema>;

export const scorecardJsonSchema = z
  .object({
    overallScore: z.number().int().min(1).max(100),
    strongestMoment: momentSchema,
    weakestMoment: momentSchema,
    dimensions: z.array(scoreDimensionJsonSchema).min(4).max(12),
    practiceActions: z.array(practiceActionSchema).length(3),
    argumentPolishes: z
      .array(argumentPolishSchema)
      .max(4)
      .nullable()
      .optional(),
    observerNotes: observerNotesSchema.nullable().optional(),
  })
  .strict();

// OpenAI/Groq strict:true requires every object property to be required (no optional keys).
export const scorecardStrictV1JsonSchema = z
  .object({
    overallScore: z.number().int().min(1).max(100),
    strongestMoment: momentSchema,
    weakestMoment: momentSchema,
    dimensions: z
      .array(
        z
          .object({
            dimension: z.string().trim().min(2).max(64),
            score: z.number().int().min(1).max(5),
            reason: z.string().trim().min(20).max(500),
            evidenceQuote: z.string().trim().max(500).nullable(),
          })
          .strict(),
      )
      .length(8),
    practiceActions: z.array(practiceActionSchema).length(3),
  })
  .strict();

export const scorecardModelSchema = z
  .object({
    overallScore: z.number().int().min(1).max(100),
    strongestMoment: momentSchema,
    weakestMoment: momentSchema,
    dimensions: z.array(scoreDimensionSchema).min(4).max(12),
    practiceActions: z.array(practiceActionSchema).length(3),
    argumentPolishes: z
      .array(argumentPolishSchema)
      .max(4)
      .nullable()
      .optional(),
    observerNotes: observerNotesSchema.nullable().optional(),
  })
  .strict();
export type ScorecardModel = z.infer<typeof scorecardModelSchema>;

export type Scorecard = {
  overallScore: number;
  strongestMoment: Moment;
  weakestMoment: Moment;
  dimensions: DimensionScore[];
  practiceActions: PracticeAction[];
  argumentPolishes?: ArgumentPolish[];
  observerNotes?: ObserverNotes | null;
};

function normalise(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

function normaliseLoose(value: string) {
  return normalise(value)
    .toLowerCase()
    .replace(/[“”‘’]/g, "'")
    .replace(/[.,!?;:()"'-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function groundQuote(
  quote: string | null,
  exactPool: string[],
  loosePool: string[],
) {
  if (quote === null) return null;
  const candidate = normalise(quote);
  if (!candidate) return null;
  const looseCandidate = normaliseLoose(quote);
  if (
    candidate.length < 8 ||
    looseCandidate.length < 6 ||
    (!exactPool.some((turn) => turn.includes(candidate)) &&
      !loosePool.some((turn) => turn.includes(looseCandidate)))
  ) {
    throw new Error("UNGROUNDED_EVIDENCE");
  }
  return quote.trim();
}

export function expectedDimensionKeys(
  rubric?: RubricVersion,
): readonly string[] {
  if (rubric && rubric in V2_RUBRICS) {
    return V2_RUBRICS[rubric as keyof typeof V2_RUBRICS].map((d) => d.key);
  }
  return SCORE_DIMENSIONS;
}

export function validateScorecard(
  value: unknown,
  transcript: Transcript,
  rubric?: RubricVersion,
): Scorecard {
  if (!transcriptReady(transcript)) throw new Error("TRANSCRIPT_NOT_SCORABLE");
  const parsed = scorecardModelSchema.parse(value);
  const expected = expectedDimensionKeys(rubric);
  const specMap =
    rubric && rubric in V2_RUBRICS
      ? new Map(
          V2_RUBRICS[rubric as keyof typeof V2_RUBRICS].map((d) => [d.key, d]),
        )
      : null;
  const seen = new Set(parsed.dimensions.map((item) => item.dimension));
  if (
    seen.size !== parsed.dimensions.length ||
    parsed.dimensions.length !== expected.length ||
    expected.some((key) => !seen.has(key)) ||
    parsed.dimensions.some(
      (item) =>
        item.notApplicable &&
        !(specMap?.get(item.dimension)?.allowNotApplicable ?? false),
    )
  ) {
    throw new Error("INVALID_DIMENSIONS");
  }
  const userTurns = transcript.turns
    .filter((turn) => turn.speaker === "user")
    .map((turn) => normalise(turn.text));
  const looseUserTurns = userTurns.map(normaliseLoose);
  const dimensions = parsed.dimensions.map((item) => ({
    ...item,
    evidenceQuote: groundQuote(item.evidenceQuote, userTurns, looseUserTurns),
  }));
  const argumentPolishes = parsed.argumentPolishes?.map((item) => ({
    ...item,
    originalClaim: groundQuote(item.originalClaim, userTurns, looseUserTurns)!,
  }));
  return {
    overallScore: calculateOverallScore(
      dimensions.map((item) => (item.notApplicable ? null : item.score)),
    ),
    strongestMoment: {
      ...parsed.strongestMoment,
      quote: groundQuote(
        parsed.strongestMoment.quote,
        userTurns,
        looseUserTurns,
      ),
    },
    weakestMoment: {
      ...parsed.weakestMoment,
      quote: groundQuote(parsed.weakestMoment.quote, userTurns, looseUserTurns),
    },
    dimensions,
    practiceActions: parsed.practiceActions,
    ...(argumentPolishes !== undefined ? { argumentPolishes } : {}),
    ...(parsed.observerNotes !== undefined
      ? { observerNotes: parsed.observerNotes }
      : {}),
  };
}
