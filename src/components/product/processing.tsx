"use client";
import Link from "next/link";
import { useState } from "react";
import { z } from "zod";
import { ApiError } from "@/lib/client/api";
import { productRequest } from "@/lib/client/product-api";
import { useEventStream } from "@/lib/client/use-product-resource";
import {
  gatewayWarmupSchema,
  sessionResponseSchema,
  type ProductSession,
} from "@/lib/product-contracts";
import { PageHeading, productHref } from "./shared";
import { OrbSearching } from "@/components/ui/thinking-orb";

const sessionEventSchema = z.object({
  id: z.string(),
  status: z.string(),
  stage: z.string(),
  progressMessage: z.string(),
  turnCount: z.number().int().nonnegative(),
  overallScore: z.number().nullable(),
  gateway: gatewayWarmupSchema.optional(),
  error: z
    .object({
      code: z.string(),
      message: z.string(),
      retryable: z.boolean(),
    })
    .nullable()
    .optional(),
});

export function Processing({
  session,
  preview = false,
  retry,
}: {
  session: ProductSession;
  preview?: boolean;
  retry?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const failed = session.status === "failed" || session.status === "expired";
  const complete = session.status === "completed";
  const createdOnly = session.status === "created";
  const active = ["awaiting_voice", "in_progress"].includes(session.status);

  const stream = useEventStream(
    !preview && !complete && !failed
      ? `/api/sessions/${session.id}/events`
      : null,
    sessionEventSchema,
    !preview && !complete && !failed,
    (snapshot) => {
      if (["completed", "failed", "expired"].includes(snapshot.status)) {
        retry?.();
      }
    },
  );

  async function reconcile() {
    if (preview || busy || createdOnly) return;
    setBusy(true);
    setError("");
    try {
      await productRequest(
        `/api/sessions/${session.id}/complete`,
        sessionResponseSchema,
        { body: {} },
      );
      retry?.();
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === "SESSION_NOT_READY")
        retry?.();
      else
        setError(
          cause instanceof ApiError
            ? cause.message
            : "We couldn’t check this round. Try again.",
        );
    } finally {
      setBusy(false);
    }
  }
  const dimensionCount = session.scorecard?.dimensions.length ?? 8;
  const liveMessage = stream.data?.progressMessage;
  return (
    <main id="main" tabIndex={-1} className="product-main processing-main">
      <PageHeading
        eyebrow={failed ? "Your round needs attention" : "After the round"}
        title={
          complete
            ? "Your words. A way forward."
            : session.status === "expired"
              ? "This round has timed out."
              : failed
                ? "Let’s get you back on track."
                : createdOnly
                  ? "This round hasn’t started yet."
                  : active
                    ? "Checking your round."
                    : "Turning words into a next step."
        }
      >
        {complete
          ? "Your scorecard is ready. Take a moment to see what landed."
          : failed
            ? "A missing result is not a score. Your available transcript is kept so the round can be checked."
            : createdOnly
              ? "Return to microphone check to enter the practice room when you are ready."
              : "You can leave this page. Return through your history to check the latest result."}
      </PageHeading>
      <section
        className="processing-panel"
        aria-busy={!complete && !failed && !createdOnly}
      >
        {!complete && !failed && !createdOnly ? (
          <div className="mx-auto mb-4 flex justify-center" aria-hidden="true">
            <OrbSearching
              size={140}
              speed={0.7}
              scale={0.735}
              pulse={{ amplitude: 0.035, periodSeconds: 2.4 }}
              showCaption={false}
              surface="light"
            />
          </div>
        ) : (
          <span className="processing-symbol" aria-hidden="true">
            {complete ? "✓" : "↗"}
          </span>
        )}
        <h2>{session.topic.title}</h2>
        <ol className="processing-steps">
          <li>
            <span aria-hidden="true">
              {!active && !createdOnly ? "✓" : "1"}
            </span>
            <div>
              <strong>Session closed</strong>
              <p>
                {createdOnly
                  ? "This round has not opened yet."
                  : active
                    ? "Waiting for the session to close."
                    : "The session is no longer live."}
              </p>
            </div>
          </li>
          <li>
            <span aria-hidden="true">{session.transcript ? "✓" : "2"}</span>
            <div>
              <strong>Transcript received</strong>
              <p>
                {session.transcript
                  ? "Your conversation is available."
                  : stream.data?.turnCount
                    ? `${stream.data.turnCount} turns captured so far.`
                    : "Waiting for the completed conversation."}
              </p>
            </div>
          </li>
          <li>
            <span aria-hidden="true">{complete ? "✓" : "3"}</span>
            <div>
              <strong>Feedback prepared</strong>
              <p>
                {complete
                  ? `${dimensionCount} rubric dimensions and three practice actions.`
                  : "Scores appear only after the transcript has been checked."}
              </p>
            </div>
          </li>
        </ol>
        <p role="status" className="processing-status">
          {session.error?.message ??
            (complete
              ? "Your scorecard is ready."
              : failed
                ? "This round could not be completed."
                : liveMessage || "We’ll check for updates automatically.")}
        </p>
        <div className="action-group">
          {complete ? (
            <Link
              className="button"
              href={productHref(`/report/${session.id}`, preview)}
            >
              Read your scorecard ↗
            </Link>
          ) : createdOnly ? (
            <Link
              className="button"
              href={productHref(
                `/practice/session/${session.id}/check`,
                preview,
              )}
            >
              Return to microphone check ↗
            </Link>
          ) : session.error?.retryable || active ? (
            <button
              className="button"
              disabled={busy || preview}
              onClick={() => void reconcile()}
            >
              {busy ? "Checking…" : "Check this round again"}
            </button>
          ) : failed ? (
            <Link className="button" href={productHref("/practice", preview)}>
              Start a new round ↗
            </Link>
          ) : (
            <button
              className="button secondary"
              onClick={retry}
              disabled={preview}
            >
              Check for updates
            </button>
          )}
          <Link className="text-link" href={productHref("/history", preview)}>
            Go to history ↗
          </Link>
        </div>
        {failed && session.transcript && (
          <details className="transcript-disclosure">
            <summary>Read your available transcript</summary>
            <pre className="transcript-text">{session.transcript.raw}</pre>
          </details>
        )}
        {error && (
          <p className="form-message" role="alert">
            {error}
          </p>
        )}
      </section>
    </main>
  );
}
