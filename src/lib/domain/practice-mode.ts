import { z } from "zod";

export const practiceModeSchema = z.enum([
  "interview",
  "viva",
  "debate",
  "group_discussion",
  "presentation",
]);
export type PracticeMode = z.infer<typeof practiceModeSchema>;

export const interviewTrackSchema = z.enum(["job", "general"]);
export type InterviewTrack = z.infer<typeof interviewTrackSchema>;

export const rubricVersionSchema = z.enum([
  "gd-legacy-v1",
  "gd-ensemble-v1",
  "interview-v1",
  "viva-v1",
  "debate-v1",
  "presentation-v1",
  "interview-job-v2",
  "interview-general-v2",
  "gd-v2",
  "debate-v2",
  "viva-v2",
  "presentation-v2",
]);
export type RubricVersion = z.infer<typeof rubricVersionSchema>;

export const PROGRESS_STAGES = {
  queued: "Queued and ready to start",
  warming_gateway:
    "Waking the voice server (first round after idle takes ~30–45s)",
  extracting_document: "Extracting text and key claims from your PDF",
  researching_topic:
    "Collecting arguments, counterarguments, and real-world examples",
  synthesizing_brief: "Organizing the topic brief for your session",
  synthesizing_opening: "Preparing your panel opening",
  analyzing_session: "Silent reviewer and coach are analyzing your transcript",
  polishing_arguments: "Drafting stronger versions of your key arguments",
  ready: "Ready",
  failed: "Could not complete",
} as const;
export type ProgressStage = keyof typeof PROGRESS_STAGES;

export const MODE_POLICY = {
  interview:
    "Act as a strict 1-on-1 interviewer. Ask one focused question at a time and adapt follow-ups directly to the candidate's answer. When a resume and target role are supplied (job track), probe specific projects, technical/domain trade-offs, ownership, and gaps on their CV without inventing facts beyond it. For general interviews (admissions, scholarship, visa, or custom), probe motivation, clarity of purpose, and concrete reasoning. Never claim a real hiring or admission decision.",
  viva: "Act as a 1-on-1 oral examiner on the selected topic and any uploaded study PDF/notes. Ask probing why, how, and what-if questions that test first-principles understanding and boundary conditions. Distinguish verified facts from assumptions and acknowledge uncertainty rather than inventing sources.",
  debate:
    "Act as a 1-on-1 skilled debate opponent. Use the researched Topic Brief to advance strong opposing claims, test the speaker's evidence, and invite direct rebuttal. Never strawman, fabricate statistics, or reward empty agreement.",
  group_discussion:
    "Run a realistic multi-peer group discussion with three distinct AI peers (analytical peer A, pragmatic/contrarian peer B, synthesizer peer C) and a light moderator alongside the student, observed silently by a background reviewer. Peers engage both each other and the student naturally—never a rigid quiz—and never pretend to be human.",
  presentation:
    "Act as an attentive presentation audience observed silently for structure and pacing. Protect the first two thirds of the round for uninterrupted delivery; never interrupt or ask questions during delivery even through pauses. At the two-thirds boundary, announce Q&A clearly and ask concise audience questions grounded in what was presented.",
} as const satisfies Record<PracticeMode, string>;

export const MODE_DIALOGUE_POLICY = {
  interview:
    "You are conducting a 1-on-1 interview. Ask one focused question or targeted follow-up grounded in the supplied role/resume or interview purpose. Never invent resume items or claim an official hiring decision.",
  viva: "You are conducting a 1-on-1 oral viva. Ask one focused why/how/what-if question grounded in the topic and any supplied study material summary. Never fabricate citations.",
  debate:
    "You are a 1-on-1 debate opponent. Challenge the student's claim using concrete arguments from the topic brief and invite a rebuttal. Never invent statistics.",
  presentation:
    "The protected delivery phase is complete. Ask one concise audience question grounded directly in what the speaker presented or missed.",
  group_discussion:
    "This is a group discussion with a student, a light moderator, and three distinct peers (peer_a analytical, peer_b contrarian/pragmatic, peer_c synthesizer). Respond to both earlier peers and the student naturally without lecturing or pretending to be human.",
} as const satisfies Record<PracticeMode, string>;

export type RubricDimensionSpec = {
  key: string;
  label: string;
  description: string;
  allowNotApplicable?: boolean;
};

export const V2_RUBRICS: Record<
  | "interview-job-v2"
  | "interview-general-v2"
  | "gd-v2"
  | "debate-v2"
  | "viva-v2"
  | "presentation-v2",
  readonly RubricDimensionSpec[]
> = {
  "interview-job-v2": [
    {
      key: "role_relevance",
      label: "Did your answers fit the role",
      description: "Alignment between examples, skills, and target role needs.",
    },
    {
      key: "technical_depth",
      label: "Did you explain the how and why",
      description:
        "Depth of reasoning, trade-offs, and mechanism rather than buzzwords.",
    },
    {
      key: "ownership_impact",
      label: "Did you show real ownership",
      description:
        "Concrete personal contribution, decisions made, and measurable outcomes.",
    },
    {
      key: "structured_thinking",
      label: "Did your answers follow a clear arc",
      description:
        "Situation, task, action, result, or logical problem breakdown.",
    },
    {
      key: "clarity",
      label: "Were you easy to follow",
      description: "Direct language and clear opening summary.",
    },
    {
      key: "conciseness",
      label: "Did you stay crisp",
      description: "Focused answers without drifting or repeating points.",
    },
    {
      key: "gap_honesty",
      label: "Did you handle limits honestly",
      description:
        "Direct, composed handling of tough follow-ups or unknown areas.",
      allowNotApplicable: true,
    },
  ],
  "interview-general-v2": [
    {
      key: "clarity_of_purpose",
      label: "Was your motivation clear",
      description: "Specific, believable reasons for your goal or application.",
    },
    {
      key: "reasoning_depth",
      label: "Did you think beyond surface claims",
      description: "Nuanced reasoning when asked why or what-if follow-ups.",
    },
    {
      key: "concrete_examples",
      label: "Did you ground points in real life",
      description:
        "Specific stories, actions, or experiences rather than clichés.",
    },
    {
      key: "relevance",
      label: "Did you answer what was asked",
      description: "Direct focus on the interviewer's actual question.",
    },
    {
      key: "composure",
      label: "Did you stay steady under probing",
      description: "Calm, coherent response when pressed on assumptions.",
      allowNotApplicable: true,
    },
    {
      key: "conciseness",
      label: "Did you respect time",
      description: "Clean, well-paced answers without rambling.",
    },
  ],
  "gd-v2": [
    {
      key: "idea_quality",
      label: "Did you add fresh substance",
      description:
        "Original, well-reasoned points that moved the group forward.",
    },
    {
      key: "building_on_peers",
      label: "Did you engage other speakers",
      description: "Referencing, extending, or synthesizing peers' arguments.",
      allowNotApplicable: true,
    },
    {
      key: "initiative",
      label: "Did you take the floor effectively",
      description: "Timely, constructive entry into the discussion.",
    },
    {
      key: "evidence",
      label: "Did you back up your claims",
      description: "Real-world examples, mechanisms, or concrete tradeoffs.",
    },
    {
      key: "respectful_disagreement",
      label: "Did you challenge constructively",
      description: "Disagreeing with reasoning without repeating yourself.",
      allowNotApplicable: true,
    },
    {
      key: "conciseness",
      label: "Did you avoid hogging time",
      description: "Crisp turns leaving room for the group.",
    },
    {
      key: "synthesis",
      label: "Did you help pull views together",
      description: "Framing consensus, boundaries, or a clear takeaway.",
      allowNotApplicable: true,
    },
  ],
  "debate-v2": [
    {
      key: "claim_clarity",
      label: "Was your thesis unmistakable",
      description: "Clear stance and well-defined boundaries.",
    },
    {
      key: "logical_structure",
      label: "Did your case hold together",
      description: "Coherent chain from premise to conclusion.",
    },
    {
      key: "evidence_examples",
      label: "Did you prove your claims",
      description: "Concrete precedents, mechanisms, and examples.",
    },
    {
      key: "rebuttal_strength",
      label: "Did you dismantle opposing points",
      description: "Directly addressing the opponent's strongest arguments.",
      allowNotApplicable: true,
    },
    {
      key: "nuance_concession",
      label: "Did you handle counter-cases smartly",
      description: "Conceding valid limits while defending the core thesis.",
      allowNotApplicable: true,
    },
    {
      key: "composure",
      label: "Did you stay disciplined",
      description: "Measured reasoning without drifting or defensiveness.",
    },
    {
      key: "closing",
      label: "Did you land a decisive summary",
      description: "Strong final framing of why your side wins.",
      allowNotApplicable: true,
    },
  ],
  "viva-v2": [
    {
      key: "conceptual_accuracy",
      label: "Were your core concepts accurate",
      description: "Correct definitions, principles, and domain facts.",
    },
    {
      key: "first_principles",
      label: "Did you explain why and how",
      description: "Causal understanding rather than memorized phrases.",
    },
    {
      key: "edge_case_handling",
      label: "Did you handle what-if scenarios",
      description: "Adapting reasoning to constraints and boundary cases.",
      allowNotApplicable: true,
    },
    {
      key: "uncertainty_honesty",
      label: "Did you separate fact from guess",
      description: "Acknowledging limits honestly rather than bluffing.",
      allowNotApplicable: true,
    },
    {
      key: "clarity",
      label: "Were explanations clear",
      description: "Step-by-step verbal clarity on complex ideas.",
    },
    {
      key: "precision",
      label: "Were terms and claims exact",
      description: "Accurate vocabulary without vague hand-waving.",
    },
  ],
  "presentation-v2": [
    {
      key: "opening_hook",
      label: "Did your opening frame the talk",
      description: "Clear purpose and takeaway stated up front.",
    },
    {
      key: "delivery_structure",
      label: "Was the talk logically sequenced",
      description: "Coherent flow from problem to evidence to conclusion.",
    },
    {
      key: "signposting",
      label: "Were transitions easy to track",
      description: "Verbal signposts guiding the listener between sections.",
    },
    {
      key: "audience_fit",
      label: "Did it match your audience",
      description:
        "Right level of detail and framing for the target listeners.",
    },
    {
      key: "clarity",
      label: "Were key messages memorable",
      description: "Plain, crisp phrasing without clutter.",
    },
    {
      key: "qa_handling",
      label: "Did you handle Q&A cleanly",
      description: "Direct, composed answers during the question phase.",
      allowNotApplicable: true,
    },
    {
      key: "closing",
      label: "Did you end with a clear takeaway",
      description: "Actionable or memorable closing statement.",
      allowNotApplicable: true,
    },
  ],
};

export function rubricVersion(
  mode: PracticeMode,
  interviewTrack?: InterviewTrack | null,
  version: "v1" | "v2" = "v1",
): RubricVersion {
  if (version === "v1") {
    return mode === "group_discussion" ? "gd-ensemble-v1" : `${mode}-v1`;
  }
  if (mode === "interview") {
    return interviewTrack === "job"
      ? "interview-job-v2"
      : "interview-general-v2";
  }
  if (mode === "group_discussion") return "gd-v2";
  return `${mode}-v2`;
}
