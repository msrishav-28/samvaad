"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { ApiError } from "@/lib/client/api";
import { productRequest } from "@/lib/client/product-api";
import {
  useEventStream,
  useProductResource,
} from "@/lib/client/use-product-resource";
import {
  customTopicSchema,
  documentItemSchema,
  documentsListSchema,
  gatewayWarmupSchema,
  jobItemSchema,
  sessionResponseSchema,
  type CustomTopic,
  type GatewayWarmup,
  type ProductDocument,
  type Topic,
  difficultyLabels,
} from "@/lib/product-contracts";
import {
  practiceOptionsSchema,
  createPracticeBody,
  modeSchema,
  modeLabels,
  modeDescriptions,
  type PracticeMode,
} from "@/lib/practice-contracts";
import {
  PROGRESS_STAGES,
  V2_RUBRICS,
  type InterviewTrack,
} from "@/lib/domain/practice-mode";
import type { Difficulty, SessionContext } from "@/lib/domain/samvaad";
import { BusyState, ErrorPanel, productHref } from "./shared";

const pressures = {
  gentle: "Room to find your words. A little less pushback.",
  standard: "Follow-up questions and a fair challenge to your point.",
  intense: "Sharper challenges. Keep your reasoning clear under pressure.",
} as const;
const topicTitles: Record<string, string> = {
  "ai-assignments": "Should colleges allow AI tools for assignments?",
  "remote-early-career": "Is remote work better for early career growth?",
  "social-media-age": "Should social media have age verification?",
  "internships-vs-classroom": "Are internships better than classroom learning?",
  "india-ai-skills": "Should India prioritize AI skills in every degree?",
};
const createTopicResponseSchema = z.object({
  topic: customTopicSchema,
  job: jobItemSchema.nullable(),
});
const customTopicDetailSchema = z.object({
  topic: customTopicSchema,
});
const uploadDocumentResponseSchema = z.object({
  document: documentItemSchema,
  job: jobItemSchema,
});
const deleteDocumentResponseSchema = z.object({
  deleted: z.boolean(),
});

function trimOptional(value: string, minLength: number): string | undefined {
  const trimmed = value.trim();
  return trimmed.length >= minLength ? trimmed : undefined;
}

export function Setup({
  sample,
  initial = {},
}: {
  sample?: Topic[];
  initial?: {
    topic?: string;
    difficulty?: Difficulty;
    duration?: number;
    mode?: string;
    from?: string;
    track?: InterviewTrack;
    documentId?: string;
    targetRole?: string;
    companyContext?: string;
    interviewPurpose?: string;
    stance?: "for" | "against" | "open";
    audience?: string;
  };
}) {
  const resource = useProductResource(
    sample ? null : "/api/practice-options",
    practiceOptionsSchema,
  );
  const [mode, setMode] = useState<PracticeMode>(
    modeSchema.catch("group_discussion").parse(initial.mode),
  );
  const [selected, setSelected] = useState(initial.topic ?? "");
  const [difficulty, setDifficulty] = useState<Difficulty>(
    initial.difficulty ?? "standard",
  );
  const [duration, setDuration] = useState<number>(initial.duration ?? 180);
  const [interviewTrack, setInterviewTrack] = useState<InterviewTrack>(
    initial.track ?? "job",
  );
  const [documentId, setDocumentId] = useState(initial.documentId ?? "");
  const [targetRole, setTargetRole] = useState(initial.targetRole ?? "");
  const [companyContext, setCompanyContext] = useState(
    initial.companyContext ?? "",
  );
  const [interviewPurpose, setInterviewPurpose] = useState(
    initial.interviewPurpose ?? "",
  );
  const [stance, setStance] = useState<"for" | "against" | "open">(
    initial.stance ?? "open",
  );
  const [audience, setAudience] = useState(initial.audience ?? "");
  const [goal, setGoal] = useState("");
  const [notes, setNotes] = useState("");
  const [showGoalNotes, setShowGoalNotes] = useState(false);

  const [warmup, setWarmup] = useState<GatewayWarmup | null>(null);
  const warmupTriggered = useRef(false);

  const [showCustomTopic, setShowCustomTopic] = useState(false);
  const [customTitle, setCustomTitle] = useState("");
  const [customDesc, setCustomDesc] = useState("");
  const [customCategory, setCustomCategory] = useState("");
  const [customTopicsLocal, setCustomTopicsLocal] = useState<CustomTopic[]>([]);
  const [topicBusy, setTopicBusy] = useState(false);
  const [topicError, setTopicError] = useState("");
  const [topicWatch, setTopicWatch] = useState<{
    topicId: string;
    jobId: string;
  } | null>(null);

  const [documentsLocal, setDocumentsLocal] = useState<ProductDocument[]>([]);
  const [deletedDocumentIds, setDeletedDocumentIds] = useState<string[]>([]);
  const [docBusy, setDocBusy] = useState(false);
  const [docError, setDocError] = useState("");
  const [docWatch, setDocWatch] = useState<{
    documentId: string;
    jobId: string;
  } | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const creation = useRef<{ body: string; key: string } | null>(null);
  const pending = useRef(false);
  const router = useRouter();

  const options = sample
    ? {
        contractVersion: 1 as const,
        quota: null,
        gateway: undefined,
        presetDurations: [180, 300],
        durationRange: undefined,
        customTopics: undefined,
        documents: undefined,
        modes: modeSchema.options.map((id) => ({
          id,
          label: modeLabels[id],
          description: modeDescriptions[id],
          available: id === "group_discussion",
          unavailableReason:
            id === "group_discussion"
              ? null
              : "This practice mode is not available yet.",
          topics: id === "group_discussion" ? sample : [],
          durations: [180, 300],
          rubricVersion: "gd-legacy-v1",
          supportsCustomTopic: false,
          supportsDocument: null,
          supportsInterviewTrack: false,
          v2RubricVersion: undefined,
        })),
      }
    : resource.data;

  useEffect(() => {
    if (
      sample ||
      warmupTriggered.current ||
      !options?.gateway?.enabled ||
      options.gateway.ready
    )
      return;
    warmupTriggered.current = true;
    void productRequest("/api/voice-warmup", gatewayWarmupSchema, {
      body: {},
    })
      .then((res) => setWarmup(res))
      .catch(() => {});
  }, [sample, options?.gateway?.enabled, options?.gateway?.ready]);

  const topicJobStream = useEventStream(
    topicWatch ? `/api/jobs/${topicWatch.jobId}/events` : null,
    jobItemSchema,
    Boolean(topicWatch),
    (job) => {
      if (!topicWatch) return;
      if (job.status === "completed") {
        const targetTopicId = topicWatch.topicId;
        void productRequest(
          `/api/topics/${targetTopicId}`,
          customTopicDetailSchema,
        )
          .then((res) => {
            setCustomTopicsLocal((prev) => [
              res.topic,
              ...prev.filter((item) => item.id !== res.topic.id),
            ]);
            setSelected(res.topic.id);
            setTopicWatch(null);
            setShowCustomTopic(false);
          })
          .catch(() => {
            setTopicWatch(null);
          });
      } else if (job.status === "failed") {
        setTopicError(
          job.errorMessage ??
            "We could not research that topic. Try editing or re-adding it.",
        );
        setTopicWatch(null);
      }
    },
  );

  const docJobStream = useEventStream(
    docWatch ? `/api/jobs/${docWatch.jobId}/events` : null,
    jobItemSchema,
    Boolean(docWatch),
    (job) => {
      if (!docWatch) return;
      if (job.status === "completed") {
        const targetDocId = docWatch.documentId;
        void productRequest("/api/documents", documentsListSchema)
          .then((res) => {
            setDocumentsLocal(res.documents);
            setDocumentId(targetDocId);
            setDocWatch(null);
          })
          .catch(() => {
            setDocWatch(null);
          });
      } else if (job.status === "failed") {
        setDocError(
          job.errorMessage ??
            "Could not extract text from that PDF. Make sure it has selectable text and is not scanned.",
        );
        setDocWatch(null);
      }
    },
  );

  const active = options?.modes.find((item) => item.id === mode);
  const customTopics = useMemo(() => {
    const merged = new Map<string, CustomTopic>();
    for (const item of options?.customTopics ?? []) merged.set(item.id, item);
    for (const item of customTopicsLocal) merged.set(item.id, item);
    return Array.from(merged.values()).filter(
      (item) => item.status !== "failed",
    );
  }, [options?.customTopics, customTopicsLocal]);

  const allTopics = useMemo(() => {
    const curated = active?.topics ?? [];
    if (!active?.supportsCustomTopic) return curated;
    const readyCustom: (Topic & {
      custom?: boolean;
      researchSummary?: string;
    })[] = customTopics
      .filter((item) => item.status === "ready")
      .map((item) => ({
        id: item.id,
        title: item.title,
        category: item.category,
        description: item.description,
        custom: true,
        researchSummary: item.researchBrief?.summary,
      }));
    return [...readyCustom, ...curated];
  }, [active, customTopics]);

  const topic = allTopics.find(
    (item) => item.id === selected || item.title === topicTitles[selected],
  );

  const availableDocuments = useMemo(() => {
    if (!active?.supportsDocument) return [];
    const merged = new Map<string, ProductDocument>();
    for (const doc of options?.documents ?? []) merged.set(doc.id, doc);
    for (const doc of documentsLocal) merged.set(doc.id, doc);
    return Array.from(merged.values()).filter(
      (doc) =>
        doc.kind === active.supportsDocument &&
        doc.status !== "failed" &&
        !deletedDocumentIds.includes(doc.id),
    );
  }, [active, options?.documents, documentsLocal, deletedDocumentIds]);

  const selectedDoc = availableDocuments.find((doc) => doc.id === documentId);
  const docStillExtracting =
    selectedDoc && selectedDoc.status !== "ready" ? selectedDoc : null;

  const durationRange = options?.durationRange;
  const supportedDuration = durationRange
    ? duration >= durationRange.min &&
      duration <= durationRange.max &&
      duration % 60 === 0
    : !!active?.durations.includes(duration);

  const needsJobContext =
    options?.contractVersion === 2 &&
    mode === "interview" &&
    interviewTrack === "job" &&
    !trimOptional(targetRole, 2) &&
    !selectedDoc;

  const previous = useProductResource(
    !sample && z.uuid().safeParse(initial.from).success
      ? `/api/sessions/${initial.from}`
      : null,
    sessionResponseSchema,
  );
  const prior = previous.data?.session;
  const previousActions =
    prior?.status === "completed" &&
    prior.topic.id === topic?.id &&
    (prior.mode ?? "group_discussion") === mode
      ? prior.scorecard?.practiceActions
      : null;

  const destination = `/practice?mode=${mode}&topic=${encodeURIComponent(selected)}&difficulty=${difficulty}&duration=${duration}`;
  const gatewayState = warmup ?? options?.gateway;
  const rubricKey =
    active?.v2RubricVersion && active.v2RubricVersion in V2_RUBRICS
      ? (active.v2RubricVersion as keyof typeof V2_RUBRICS)
      : null;
  const dimensionCount = rubricKey ? V2_RUBRICS[rubricKey].length : 8;

  async function addCustomTopic() {
    if (topicBusy || customTitle.trim().length < 5) return;
    setTopicBusy(true);
    setTopicError("");
    try {
      const result = await productRequest(
        "/api/topics",
        createTopicResponseSchema,
        {
          body: {
            title: customTitle.trim(),
            ...(customDesc.trim() ? { description: customDesc.trim() } : {}),
            ...(customCategory.trim()
              ? { category: customCategory.trim() }
              : {}),
          },
        },
      );
      setCustomTopicsLocal((prev) => [
        result.topic,
        ...prev.filter((item) => item.id !== result.topic.id),
      ]);
      setCustomTitle("");
      setCustomDesc("");
      setCustomCategory("");
      if (result.topic.status === "ready") {
        setSelected(result.topic.id);
        setShowCustomTopic(false);
      } else if (result.job) {
        setTopicWatch({ topicId: result.topic.id, jobId: result.job.id });
      }
    } catch (cause) {
      setTopicError(
        cause instanceof ApiError
          ? cause.message
          : "We couldn’t save that custom topic.",
      );
    } finally {
      setTopicBusy(false);
    }
  }

  async function uploadPdf(file: File) {
    if (!active?.supportsDocument || docBusy) return;
    setDocBusy(true);
    setDocError("");
    const formData = new FormData();
    formData.set("kind", active.supportsDocument);
    formData.set("file", file);
    try {
      const result = await productRequest(
        "/api/documents",
        uploadDocumentResponseSchema,
        { body: formData },
      );
      setDocumentsLocal((prev) => [
        result.document,
        ...prev.filter((item) => item.id !== result.document.id),
      ]);
      setDocWatch({
        documentId: result.document.id,
        jobId: result.job.id,
      });
    } catch (cause) {
      setDocError(
        cause instanceof ApiError
          ? cause.message
          : "Could not upload that PDF. Check that it is under 10 MB.",
      );
    } finally {
      setDocBusy(false);
    }
  }

  async function removeDocument(id: string) {
    setDocError("");
    try {
      await productRequest(
        `/api/documents/${id}`,
        deleteDocumentResponseSchema,
        {
          method: "DELETE",
        },
      );
      setDeletedDocumentIds((prev) => [...prev, id]);
      if (documentId === id) setDocumentId("");
    } catch (cause) {
      setDocError(
        cause instanceof ApiError
          ? cause.message
          : "Could not remove that PDF.",
      );
    }
  }

  async function create() {
    if (
      !topic ||
      !active?.available ||
      !supportedDuration ||
      needsJobContext ||
      docStillExtracting ||
      pending.current ||
      options?.quota?.remaining === 0
    )
      return;
    if (sample) {
      router.push(
        productHref(
          `/practice/session/preview/check?topic=${topic.id}&difficulty=${difficulty}&duration=${duration}`,
          true,
        ),
      );
      return;
    }
    pending.current = true;
    setBusy(true);
    setError(null);
    const context: SessionContext = {};
    if (mode === "interview" && interviewTrack === "job") {
      const role = trimOptional(targetRole, 2);
      const company = trimOptional(companyContext, 2);
      if (role) context.targetRole = role;
      if (company) context.companyContext = company;
    } else if (mode === "interview" && interviewTrack === "general") {
      const purpose = trimOptional(interviewPurpose, 4);
      if (purpose) context.interviewPurpose = purpose;
    }
    if (mode === "debate") context.stance = stance;
    if (mode === "presentation") {
      const aud = trimOptional(audience, 2);
      if (aud) context.audience = aud;
    }
    const cleanGoal = trimOptional(goal, 4);
    const cleanNotes = trimOptional(notes, 4);
    if (cleanGoal) context.goal = cleanGoal;
    if (cleanNotes) context.notes = cleanNotes;

    const body = createPracticeBody(
      options!.contractVersion,
      mode,
      topic.id,
      difficulty,
      duration,
      options!.contractVersion === 2
        ? {
            ...(mode === "interview" ? { interviewTrack } : {}),
            ...(selectedDoc && active.supportsDocument
              ? { documentId: selectedDoc.id }
              : {}),
            ...(Object.keys(context).length ? { sessionContext: context } : {}),
            rubricTier: "v2",
          }
        : undefined,
    );
    const serialized = JSON.stringify(body);
    if (creation.current?.body !== serialized)
      creation.current = { body: serialized, key: crypto.randomUUID() };
    try {
      const result = await productRequest(
        "/api/sessions",
        sessionResponseSchema,
        { body, key: creation.current.key },
      );
      router.push(`/practice/session/${result.session.id}/check`);
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? cause
          : new ApiError("We couldn’t start this round. Try again.", "NETWORK"),
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <main id="main" tabIndex={-1} className="product-main">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-8 border-b border-stone">
        <div>
          <p className="eyebrow">New practice session · English</p>
          <h1 className="font-serif text-3xl sm:text-4xl font-bold tracking-tight">
            Choose your speaking prompt and panel pressure.
          </h1>
        </div>
        <p className="text-sm text-graphite max-w-md">
          Pick a prompt, calibrate the challenge, and enter the voice room.
        </p>
      </div>
      {!options ? (
        resource.error ? (
          <ErrorPanel
            error={resource.error}
            retry={resource.retry}
            back={destination}
          />
        ) : (
          <BusyState label="Finding your topics…" />
        )
      ) : (
        <>
          {gatewayState?.enabled && !gatewayState.ready && (
            <p role="status" className="notice-panel">
              Waking the voice server in the background (~
              {gatewayState.estimatedSeconds}s after idle). Pick your round
              while it warms up.
            </p>
          )}
          <fieldset className="my-6" disabled={busy}>
            <legend className="eyebrow mb-3">Practice mode</legend>
            <div className="flex flex-wrap gap-2">
              {options.modes.map((item) => (
                <label
                  key={item.id}
                  className={`mode-choice ${mode === item.id ? "selected" : ""} ${!item.available ? "opacity-60" : ""}`}
                >
                  <input
                    type="radio"
                    name="mode"
                    value={item.id}
                    disabled={!item.available}
                    checked={mode === item.id}
                    onChange={() => {
                      setMode(item.id);
                      const keepSelected =
                        item.supportsCustomTopic &&
                        customTopics.some(
                          (ct) => ct.id === selected && ct.status === "ready",
                        );
                      if (
                        !keepSelected &&
                        !item.topics.some((t) => t.id === selected)
                      ) {
                        setSelected("");
                      }
                      if (!item.supportsDocument) setDocumentId("");
                      setError(null);
                    }}
                  />
                  <span>
                    {item.label}
                    {!item.available && (
                      <small className="block text-[10px]">
                        Not available yet
                      </small>
                    )}
                  </span>
                </label>
              ))}
            </div>
            <p className="text-sm text-graphite mt-3">{active?.description}</p>
          </fieldset>
          {initial.mode && !modeSchema.safeParse(initial.mode).success && (
            <p role="status" className="notice-panel">
              That practice mode is not recognised. Choose a mode below.
            </p>
          )}
          {!active?.available && (
            <p role="status" className="notice-panel">
              {active?.unavailableReason}
            </p>
          )}
          {options.quota?.remaining === 0 && (
            <p role="status" className="notice-panel">
              You have used all {options.quota.limit} sessions in this window.
              Quota resets {new Date(options.quota.resetsAt).toLocaleString()}.
            </p>
          )}
          {previousActions && (
            <aside className="bg-manilla rounded-2xl border border-stone p-5 mb-6">
              <p className="eyebrow">Your previous practice actions</p>
              <ol className="list-decimal pl-5">
                {previousActions.map((action) => (
                  <li key={action.title}>
                    <strong>{action.title}</strong> — {action.detail}
                  </li>
                ))}
              </ol>
            </aside>
          )}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void create();
            }}
            className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start"
          >
            <fieldset
              disabled={busy}
              className="lg:col-span-7 min-w-0 flex flex-col gap-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <legend className="eyebrow">
                  1. Pick a topic · {allTopics.length} prompts
                </legend>
                {active?.supportsCustomTopic && !sample && (
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => {
                      setShowCustomTopic((open) => !open);
                      setTopicError("");
                    }}
                  >
                    {showCustomTopic
                      ? "Close custom topic"
                      : "+ Add your own topic"}
                  </button>
                )}
              </div>
              {showCustomTopic && active?.supportsCustomTopic && !sample && (
                <div className="rounded-2xl border border-stone bg-paper p-5 flex flex-col gap-3">
                  <p className="eyebrow">Custom researched topic</p>
                  <label className="flex flex-col gap-1 text-sm">
                    <span className="font-medium">Prompt or topic title</span>
                    <input
                      type="text"
                      value={customTitle}
                      onChange={(e) => setCustomTitle(e.target.value)}
                      placeholder="e.g. Should open-source AI weights face safety licensing?"
                      minLength={5}
                      maxLength={200}
                      className="rounded-xl border border-stone bg-canvas px-3 py-2 text-sm"
                    />
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="flex flex-col gap-1 text-sm">
                      <span className="font-medium">Category (optional)</span>
                      <input
                        type="text"
                        value={customCategory}
                        onChange={(e) => setCustomCategory(e.target.value)}
                        placeholder="Technology"
                        maxLength={40}
                        className="rounded-xl border border-stone bg-canvas px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-sm">
                      <span className="font-medium">
                        Angle / note (optional)
                      </span>
                      <input
                        type="text"
                        value={customDesc}
                        onChange={(e) => setCustomDesc(e.target.value)}
                        placeholder="Focus on innovation vs misuse trade-offs"
                        maxLength={500}
                        className="rounded-xl border border-stone bg-canvas px-3 py-2 text-sm"
                      />
                    </label>
                  </div>
                  {topicWatch && (
                    <p role="status" className="notice-panel mb-0">
                      {topicJobStream.data?.progressMessage ??
                        PROGRESS_STAGES.researching_topic}
                    </p>
                  )}
                  {topicError && (
                    <p role="alert" className="form-message">
                      {topicError}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="button"
                      disabled={
                        topicBusy ||
                        Boolean(topicWatch) ||
                        customTitle.trim().length < 5
                      }
                      onClick={() => void addCustomTopic()}
                    >
                      {topicBusy || topicWatch
                        ? "Synthesizing topic brief…"
                        : "Research & select topic"}
                    </button>
                  </div>
                </div>
              )}
              {selected && !topic && (
                <p role="status" className="text-sm">
                  That topic is unavailable for this mode. Select a prompt to
                  continue.
                </p>
              )}
              {allTopics.map((item, index) => (
                <label
                  key={item.id}
                  className={`topic-choice ${topic?.id === item.id ? "selected" : ""}`}
                >
                  <input
                    type="radio"
                    name="topic"
                    value={item.id}
                    checked={topic?.id === item.id}
                    onChange={() => setSelected(item.id)}
                  />
                  <div>
                    <span className="text-xs font-mono uppercase text-ashen">
                      {"custom" in item && item.custom
                        ? `Custom topic · ${item.category}`
                        : `Topic ${index + 1} · ${item.category}`}
                    </span>
                    <h2 className="font-serif text-lg sm:text-xl font-semibold my-1.5">
                      {item.title}
                    </h2>
                    <p className="text-sm text-graphite">{item.description}</p>
                    {"researchSummary" in item &&
                      typeof item.researchSummary === "string" &&
                      item.researchSummary && (
                        <p className="text-xs text-ashen mt-1.5">
                          Brief ready: {item.researchSummary}
                        </p>
                      )}
                  </div>
                  <span className="text-xs font-mono self-start">
                    {topic?.id === item.id ? "Selected" : ""}
                  </span>
                </label>
              ))}
              {!allTopics.length && (
                <p className="rounded-2xl border border-stone p-6 text-graphite">
                  Prompts will appear here when this mode becomes available.
                </p>
              )}
            </fieldset>
            <aside className="lg:col-span-5 min-w-0 rounded-3xl bg-paper border border-stone p-6 sm:p-7 flex flex-col gap-6 lg:sticky lg:top-22">
              {mode === "interview" && active?.supportsInterviewTrack && (
                <fieldset disabled={busy} className="flex flex-col gap-3">
                  <legend className="eyebrow">Interview track</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {(["job", "general"] as const).map((track) => (
                      <label
                        key={track}
                        className={`pressure-choice ${interviewTrack === track ? "selected" : ""}`}
                      >
                        <input
                          type="radio"
                          name="interviewTrack"
                          value={track}
                          checked={interviewTrack === track}
                          onChange={() => setInterviewTrack(track)}
                        />
                        <span>
                          {track === "job"
                            ? "Job / role"
                            : "General (admissions / visa)"}
                        </span>
                      </label>
                    ))}
                  </div>
                  {interviewTrack === "job" ? (
                    <div className="flex flex-col gap-2.5">
                      <label className="flex flex-col gap-1 text-xs">
                        <span className="font-medium text-graphite">
                          Target role{" "}
                          {selectedDoc ? "(optional with PDF)" : "*"}
                        </span>
                        <input
                          type="text"
                          value={targetRole}
                          onChange={(e) => setTargetRole(e.target.value)}
                          placeholder="e.g. Backend Engineer, Product Analyst"
                          maxLength={120}
                          className="rounded-xl border border-stone bg-canvas px-3 py-2 text-sm"
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-xs">
                        <span className="font-medium text-graphite">
                          Company or domain (optional)
                        </span>
                        <input
                          type="text"
                          value={companyContext}
                          onChange={(e) => setCompanyContext(e.target.value)}
                          placeholder="e.g. Early-stage fintech, cloud infrastructure"
                          maxLength={200}
                          className="rounded-xl border border-stone bg-canvas px-3 py-2 text-sm"
                        />
                      </label>
                    </div>
                  ) : (
                    <label className="flex flex-col gap-1 text-xs">
                      <span className="font-medium text-graphite">
                        Interview purpose (optional)
                      </span>
                      <input
                        type="text"
                        value={interviewPurpose}
                        onChange={(e) => setInterviewPurpose(e.target.value)}
                        placeholder="e.g. MBA admissions panel, fellowship, student visa"
                        maxLength={300}
                        className="rounded-xl border border-stone bg-canvas px-3 py-2 text-sm"
                      />
                    </label>
                  )}
                </fieldset>
              )}

              {active?.supportsDocument && !sample && (
                <fieldset
                  disabled={busy}
                  className="pt-4 border-t border-stone flex flex-col gap-2.5"
                >
                  <legend className="eyebrow">
                    {active.supportsDocument === "resume"
                      ? "Resume PDF (optional)"
                      : "Study / viva PDF (optional)"}
                  </legend>
                  <label className="flex flex-col gap-1 text-xs text-graphite">
                    <span>Upload PDF (max 10 MB, selectable text)</span>
                    <input
                      type="file"
                      accept="application/pdf,.pdf"
                      disabled={docBusy || Boolean(docWatch)}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void uploadPdf(file);
                        e.currentTarget.value = "";
                      }}
                      className="text-xs file:mr-3 file:rounded-lg file:border file:border-stone file:bg-canvas file:px-3 file:py-1.5 file:text-xs file:font-medium"
                    />
                  </label>
                  {(docBusy || docWatch) && (
                    <p role="status" className="notice-panel mb-0">
                      {docJobStream.data?.progressMessage ??
                        PROGRESS_STAGES.extracting_document}
                    </p>
                  )}
                  {docError && (
                    <p role="alert" className="form-message">
                      {docError}
                    </p>
                  )}
                  {availableDocuments.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      <label className="flex items-center gap-2 text-xs">
                        <input
                          type="radio"
                          name="documentId"
                          value=""
                          checked={documentId === ""}
                          onChange={() => setDocumentId("")}
                        />
                        <span>No PDF — use prompt only</span>
                      </label>
                      {availableDocuments.map((doc) => (
                        <div
                          key={doc.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-stone bg-canvas px-2.5 py-1.5 text-xs"
                        >
                          <label className="flex items-center gap-2 min-w-0">
                            <input
                              type="radio"
                              name="documentId"
                              value={doc.id}
                              checked={documentId === doc.id}
                              onChange={() => setDocumentId(doc.id)}
                            />
                            <span className="truncate">{doc.filename}</span>
                            <span className="font-mono text-[10px] text-ashen">
                              {doc.status}
                            </span>
                          </label>
                          <button
                            type="button"
                            className="text-link text-[11px] shrink-0"
                            onClick={() => void removeDocument(doc.id)}
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </fieldset>
              )}

              {mode === "debate" && options.contractVersion === 2 && (
                <fieldset
                  disabled={busy}
                  className="pt-4 border-t border-stone"
                >
                  <legend className="eyebrow mb-2">Your debate stance</legend>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        ["for", "Argue for"],
                        ["against", "Argue against"],
                        ["open", "Open stance"],
                      ] as const
                    ).map(([value, label]) => (
                      <label
                        key={value}
                        className={`pressure-choice ${stance === value ? "selected" : ""}`}
                      >
                        <input
                          type="radio"
                          name="stance"
                          value={value}
                          checked={stance === value}
                          onChange={() => setStance(value)}
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}

              {mode === "presentation" && options.contractVersion === 2 && (
                <div className="pt-4 border-t border-stone">
                  <label className="flex flex-col gap-1 text-xs">
                    <span className="eyebrow">Audience (optional)</span>
                    <input
                      type="text"
                      disabled={busy}
                      value={audience}
                      onChange={(e) => setAudience(e.target.value)}
                      placeholder="e.g. Executive leadership, thesis jury, customers"
                      maxLength={160}
                      className="rounded-xl border border-stone bg-canvas px-3 py-2 text-sm mt-1"
                    />
                  </label>
                </div>
              )}

              <fieldset disabled={busy}>
                <legend className="eyebrow mb-3">2. Panel pressure</legend>
                <div className="grid grid-cols-3 gap-2">
                  {Object.keys(pressures).map((value) => (
                    <label
                      key={value}
                      className={`pressure-choice ${difficulty === value ? "selected" : ""}`}
                    >
                      <input
                        type="radio"
                        name="difficulty"
                        value={value}
                        checked={difficulty === value}
                        onChange={() => setDifficulty(value as Difficulty)}
                      />
                      <span>{difficultyLabels[value as Difficulty]}</span>
                    </label>
                  ))}
                </div>
                <p className="mt-3 p-3 rounded-xl bg-canvas border border-stone text-xs text-graphite">
                  {pressures[difficulty]}
                </p>
              </fieldset>
              <fieldset disabled={busy} className="pt-4 border-t border-stone">
                <legend className="eyebrow mb-3">3. Session duration</legend>
                <div className="grid grid-cols-2 gap-3">
                  {([180, 300] as const).map((value) => (
                    <label
                      key={value}
                      className={`duration-choice ${duration === value ? "selected" : ""}`}
                    >
                      <input
                        type="radio"
                        name="duration"
                        value={value}
                        disabled={
                          !durationRange && !active?.durations.includes(value)
                        }
                        checked={duration === value}
                        onChange={() => setDuration(value)}
                      />
                      <span className="font-serif font-bold text-lg">
                        {value / 60} minutes
                      </span>
                    </label>
                  ))}
                </div>
                {durationRange && (
                  <div className="mt-3 pt-3 border-t border-stone/60 flex flex-col gap-2">
                    <div className="flex items-center justify-between text-xs">
                      <label
                        htmlFor="custom-duration-range"
                        className="font-medium text-graphite"
                      >
                        Custom length ({durationRange.min / 60}–
                        {durationRange.max / 60} min)
                      </label>
                      <span className="font-mono font-semibold">
                        {duration / 60} minutes
                      </span>
                    </div>
                    <input
                      id="custom-duration-range"
                      type="range"
                      min={durationRange.min / 60}
                      max={durationRange.max / 60}
                      step={1}
                      value={duration / 60}
                      onChange={(e) => setDuration(Number(e.target.value) * 60)}
                      className="w-full accent-[#d97757]"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {[120, 420, 600, 900]
                        .filter(
                          (sec) =>
                            sec >= durationRange.min &&
                            sec <= durationRange.max,
                        )
                        .map((sec) => (
                          <button
                            key={sec}
                            type="button"
                            onClick={() => setDuration(sec)}
                            className={`rounded-lg border px-2.5 py-1 text-xs font-mono ${
                              duration === sec
                                ? "border-[#d97757] bg-manilla font-semibold"
                                : "border-stone bg-canvas text-graphite"
                            }`}
                          >
                            {sec / 60}m
                          </button>
                        ))}
                    </div>
                  </div>
                )}
                {!supportedDuration && (
                  <p className="text-sm mt-2">Choose an available duration.</p>
                )}
              </fieldset>
              {options.contractVersion === 2 && (
                <div className="pt-2 border-t border-stone/60">
                  <button
                    type="button"
                    className="text-link text-xs"
                    onClick={() => setShowGoalNotes((v) => !v)}
                  >
                    {showGoalNotes
                      ? "Hide round goal & notes"
                      : "+ Add round goal or extra notes (optional)"}
                  </button>
                  {showGoalNotes && (
                    <div className="mt-3 flex flex-col gap-2.5">
                      <label className="flex flex-col gap-1 text-xs">
                        <span className="font-medium text-graphite">
                          Personal goal
                        </span>
                        <input
                          type="text"
                          value={goal}
                          onChange={(e) => setGoal(e.target.value)}
                          placeholder="e.g. Answer in under 45s without filler words"
                          maxLength={240}
                          className="rounded-xl border border-stone bg-canvas px-3 py-2 text-sm"
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-xs">
                        <span className="font-medium text-graphite">
                          Extra notes for the panel
                        </span>
                        <textarea
                          rows={2}
                          value={notes}
                          onChange={(e) => setNotes(e.target.value)}
                          placeholder="Key points or constraints you want the panel to keep in mind"
                          maxLength={2000}
                          className="rounded-xl border border-stone bg-canvas px-3 py-2 text-sm"
                        />
                      </label>
                    </div>
                  )}
                </div>
              )}
              <div className="rounded-2xl bg-oat/70 border border-stone p-4">
                <p className="eyebrow">Selected brief</p>
                <p className="font-serif font-semibold my-2">
                  {topic?.title ?? "Select a topic to shape your round."}
                </p>
                <p className="text-xs font-mono">
                  {difficultyLabels[difficulty]} · {duration / 60} minutes ·{" "}
                  {dimensionCount} dimensions
                </p>
              </div>
              {needsJobContext && (
                <p role="status" className="text-xs text-graphite">
                  Enter a target role or select an uploaded resume PDF for a job
                  interview.
                </p>
              )}
              {docStillExtracting && (
                <p role="status" className="text-xs text-graphite">
                  Waiting for PDF text extraction to finish…
                </p>
              )}
              {options.quota && (
                <p className="text-sm">
                  {options.quota.remaining} of {options.quota.limit} sessions
                  remaining. Resets{" "}
                  {new Date(options.quota.resetsAt).toLocaleString()}.
                </p>
              )}
              <button
                className="btn-clay-tab px-5 py-3.5 font-semibold"
                disabled={
                  !topic ||
                  !active?.available ||
                  !supportedDuration ||
                  needsJobContext ||
                  Boolean(docStillExtracting) ||
                  busy ||
                  options.quota?.remaining === 0
                }
              >
                {busy ? "Preparing your round…" : "Check your microphone"} →
              </button>
              <p className="text-xs text-graphite">
                You’ll check your microphone before the conversation starts.
              </p>
              {error && (
                <div role="alert" className="form-message">
                  <p>{error.message}</p>
                  {["UNAUTHENTICATED", "VERIFY_EMAIL"].includes(error.code) && (
                    <a
                      className="text-link"
                      href={`/auth?next=${encodeURIComponent(destination)}`}
                    >
                      Sign in to continue
                    </a>
                  )}
                </div>
              )}
            </aside>
          </form>
        </>
      )}
    </main>
  );
}
