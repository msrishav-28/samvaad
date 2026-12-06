"use client";
import Link from "next/link";
import { useState } from "react";
import { DIMENSION_GUIDE, type ScoreDimension } from "@/lib/domain/samvaad";
import { V2_RUBRICS } from "@/lib/domain/practice-mode";
import { modeLabels } from "@/lib/practice-contracts";
import { difficultyLabels, type ProductSession } from "@/lib/product-contracts";
import { actorLabels } from "@/lib/voice/protocol";
import { productHref, setupQuery } from "./shared";

function normaliseLoose(value: string) {
  return value
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/[“”‘’]/g, "'")
    .replace(/[.,!?;:()"'-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function dimensionMeta(
  key: string,
  rubricVersion?: string,
  explicitLabel?: string,
): { label: string; description: string } {
  if (rubricVersion && rubricVersion in V2_RUBRICS) {
    const found = V2_RUBRICS[rubricVersion as keyof typeof V2_RUBRICS].find(
      (item) => item.key === key,
    );
    if (found) {
      return {
        label: explicitLabel ?? found.label,
        description: found.description,
      };
    }
  }
  if (key in DIMENSION_GUIDE) {
    const legacy = DIMENSION_GUIDE[key as ScoreDimension];
    return {
      label: explicitLabel ?? `${legacy.label}?`,
      description: legacy.description,
    };
  }
  return {
    label: explicitLabel ?? key.replaceAll("_", " "),
    description: "",
  };
}

export function Scorecard({
  session,
  preview = false,
}: {
  session: ProductSession;
  preview?: boolean;
}) {
  const result = session.scorecard;
  const [selectedKey, setSelectedKey] = useState<string>(
    () => result?.dimensions[0]?.dimension ?? "clarity",
  );
  if (!result || !session.transcript) return null;

  const dimension =
    result.dimensions.find((item) => item.dimension === selectedKey) ??
    result.dimensions[0];
  if (!dimension) return null;

  const activeKey = dimension.dimension;
  const quote = dimension.evidenceQuote;
  const looseQuote = quote ? normaliseLoose(quote) : "";
  const matches = quote
    ? session.transcript.turns.flatMap((turn, index) => {
        if (turn.speaker !== "user") return [];
        if (
          turn.text.includes(quote) ||
          (looseQuote.length >= 6 &&
            normaliseLoose(turn.text).includes(looseQuote))
        )
          return [index];
        return [];
      })
    : [];
  const referenced = matches.length === 1 ? matches[0] : null;
  const scoredDimensions = result.dimensions.filter((d) => !d.notApplicable);
  const argumentPolishes =
    session.argumentPolishes ?? result.argumentPolishes ?? [];
  const observerNotes = session.observerNotes ?? result.observerNotes ?? null;
  const mode = session.mode ?? "group_discussion";
  const again = `/practice?${setupQuery(session)}&from=${session.id}`;
  const selectedMeta = dimensionMeta(
    activeKey,
    session.rubricVersion,
    dimension.label,
  );

  return (
    <main id="main" tabIndex={-1} className="product-main report-main">
      <section className="rounded-3xl bg-manilla border border-stone p-6 sm:p-8 mb-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="flex flex-col gap-3">
          <p className="text-xs font-mono uppercase tracking-wide">
            <span className="bg-ink text-paper px-2.5 py-1 rounded mr-2">
              Session completed
            </span>
            {modeLabels[mode]} · {difficultyLabels[session.difficulty]} ·{" "}
            {session.durationSeconds / 60} min · English
          </p>
          <h1 className="font-serif text-2xl sm:text-4xl font-bold">
            {session.topic.title}
          </h1>
          <p className="text-sm text-graphite max-w-2xl">
            Explore the {result.dimensions.length} rubric dimensions and the
            grounded evidence behind them. Take your three practice actions into
            your next round.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link className="button" href={productHref(again, preview)}>
              Practise again →
            </Link>
            <Link
              className="button secondary"
              href={productHref("/history", preview)}
            >
              View history
            </Link>
          </div>
        </div>
        <div className="rounded-2xl bg-paper border border-stone p-5 text-center shrink-0">
          <p className="text-xs font-mono uppercase text-ashen">
            Overall readiness
          </p>
          <p className="font-serif text-5xl font-bold my-2">
            {result.overallScore}
            <span className="text-xl font-normal text-ashen">/100</span>
          </p>
          <p className="text-xs text-graphite">
            Calculated from {scoredDimensions.length} scored dimension
            {scoredDimensions.length === 1 ? "" : "s"}
          </p>
        </div>
      </section>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-7 min-w-0 flex flex-col gap-6">
          <section
            aria-label={`${result.dimensions.length} scored dimensions`}
            className="grid grid-cols-1 sm:grid-cols-2 gap-3.5"
          >
            {result.dimensions.map((item) => {
              const meta = dimensionMeta(
                item.dimension,
                session.rubricVersion,
                item.label,
              );
              const isSelected = activeKey === item.dimension;
              return (
                <button
                  key={item.dimension}
                  type="button"
                  aria-pressed={isSelected}
                  aria-controls="dimension-evidence"
                  onClick={() => setSelectedKey(item.dimension)}
                  className={`rounded-2xl p-5 border text-left ${isSelected ? "bg-paper border-ink ring-1 ring-ink" : "bg-paper/75 border-stone hover:bg-paper"} ${item.notApplicable ? "opacity-80" : ""}`}
                >
                  <span className="flex justify-between gap-2">
                    <span className="font-serif text-base font-semibold capitalize">
                      {item.dimension.replaceAll("_", " ")}
                    </span>
                    <span className="rounded-md bg-manilla px-2 py-1 font-mono text-xs whitespace-nowrap">
                      {item.notApplicable ? "N/A" : `${item.score} / 5`}
                    </span>
                  </span>
                  <span className="block text-xs text-ashen mt-1">
                    {meta.label}
                  </span>
                  {item.notApplicable ? (
                    <span className="block text-[11px] font-mono text-ashen my-3">
                      Not tested in this round
                    </span>
                  ) : (
                    <span className="flex gap-1 my-3" aria-hidden="true">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <span
                          key={n}
                          className={`h-1.5 flex-1 rounded-full ${n <= item.score ? "bg-ink" : "bg-stone/60"}`}
                        />
                      ))}
                    </span>
                  )}
                  <span className="block text-sm text-graphite leading-snug line-clamp-2">
                    {item.reason}
                  </span>
                </button>
              );
            })}
          </section>
          <section
            id="dimension-evidence"
            className="rounded-3xl bg-paper border border-stone p-6 flex flex-col gap-3"
            aria-live="polite"
          >
            <h2 className="text-xs font-mono uppercase">
              {activeKey.replaceAll("_", " ")} ·{" "}
              {dimension.notApplicable ? "N/A" : `${dimension.score}/5`}
            </h2>
            {selectedMeta.description && (
              <p className="text-xs text-ashen">{selectedMeta.description}</p>
            )}
            <p className="font-serif text-lg leading-relaxed">
              {dimension.reason}
            </p>
            {quote ? (
              <blockquote className="bg-manilla/70 border-l-2 border-clay p-4 rounded-r-xl">
                <p className="text-xs font-mono mb-2">
                  Grounded quote
                  {referenced !== null ? ` · Turn ${referenced + 1}` : ""}
                </p>
                <p className="font-serif italic">“{quote}”</p>
              </blockquote>
            ) : (
              <p className="text-xs text-graphite">
                {dimension.notApplicable
                  ? "This dimension was marked not applicable for this round and excluded from your score."
                  : "No reliable direct quote for this dimension."}
              </p>
            )}
          </section>
          {argumentPolishes.length > 0 && (
            <section
              aria-label="Stronger ways to say it"
              className="rounded-3xl bg-paper border border-stone p-6 flex flex-col gap-4"
            >
              <div>
                <p className="eyebrow">Concrete phrasing upgrades</p>
                <h2 className="font-serif text-xl font-semibold mt-1">
                  Stronger Ways to Say It
                </h2>
              </div>
              <div className="flex flex-col gap-4">
                {argumentPolishes.map((polish, idx) => (
                  <article
                    key={`${polish.originalClaim}-${idx}`}
                    className="rounded-2xl border border-stone bg-canvas p-4 flex flex-col gap-2.5"
                  >
                    <p className="text-xs font-mono text-ashen">
                      What you said: “{polish.originalClaim}”
                    </p>
                    <p className="text-xs text-graphite">{polish.whyWeak}</p>
                    <blockquote className="bg-manilla/65 border-l-2 border-clay p-3 rounded-r-xl font-serif text-sm leading-relaxed">
                      “{polish.elevatedArgument}”
                    </blockquote>
                    <p className="text-xs text-graphite">
                      <strong>Tip:</strong> {polish.evidenceTip}
                    </p>
                  </article>
                ))}
              </div>
            </section>
          )}
          <section aria-label="Moments from your round" className="grid gap-4">
            {[
              {
                label: "Your strongest moment",
                moment: result.strongestMoment,
              },
              { label: "Your next opportunity", moment: result.weakestMoment },
            ].map(({ label, moment }) => (
              <article
                key={label}
                className="rounded-2xl border border-stone bg-paper p-5"
              >
                <p className="eyebrow">{label}</p>
                <h2 className="font-serif text-xl font-semibold my-2">
                  {moment.title}
                </h2>
                <p className="text-sm text-graphite">{moment.reason}</p>
                {moment.quote && (
                  <blockquote className="mt-3 pl-3 border-l-2 border-clay font-serif italic">
                    “{moment.quote}”
                  </blockquote>
                )}
              </article>
            ))}
          </section>
        </div>
        <div className="lg:col-span-5 min-w-0 flex flex-col gap-6">
          <section className="practice-actions rounded-3xl bg-oat border border-stone p-6">
            <h2 className="text-xs font-mono uppercase font-semibold mb-4">
              Three actions for your next run
            </h2>
            <ol className="flex flex-col gap-3">
              {result.practiceActions.map((action, index) => (
                <li
                  key={action.title}
                  className="bg-paper border border-stone rounded-2xl p-4"
                >
                  <p className="eyebrow mb-2">0{index + 1}</p>
                  <h3 className="font-serif font-semibold mb-1">
                    {action.title}
                  </h3>
                  <p className="text-sm text-graphite leading-relaxed">
                    {action.detail}
                  </p>
                </li>
              ))}
            </ol>
          </section>
          {observerNotes && (
            <section
              aria-label="Silent reviewer notes"
              className="rounded-3xl bg-paper border border-stone p-6 flex flex-col gap-3"
            >
              <p className="eyebrow">Silent Reviewer Notes</p>
              <p className="text-sm text-graphite leading-relaxed">
                <strong>Balance:</strong> {observerNotes.participationBalance}
              </p>
              <p className="text-sm text-graphite leading-relaxed">
                <strong>Peer engagement:</strong>{" "}
                {observerNotes.buildOnPeersSummary}
              </p>
              <p className="text-sm text-graphite leading-relaxed">
                <strong>Pacing:</strong> {observerNotes.pacingNotes}
              </p>
              {observerNotes.keyObservations.length > 0 && (
                <div>
                  <p className="text-xs font-mono uppercase text-ashen mb-1.5">
                    Key observations
                  </p>
                  <ul className="list-disc pl-5 text-sm text-graphite flex flex-col gap-1">
                    {observerNotes.keyObservations.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                </div>
              )}
              {observerNotes.missedOpenings.length > 0 && (
                <div>
                  <p className="text-xs font-mono uppercase text-ashen mb-1.5">
                    Missed openings
                  </p>
                  <ul className="list-disc pl-5 text-sm text-graphite flex flex-col gap-1">
                    {observerNotes.missedOpenings.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}
          <details
            className="transcript-panel rounded-3xl bg-paper border border-stone p-6"
            open
          >
            <summary className="cursor-pointer text-xs font-mono uppercase font-semibold">
              Read your full transcript · {session.transcript.turns.length}{" "}
              turns
            </summary>
            <p className="text-xs text-graphite my-4">
              Verbatim conversation. Scores use transcript evidence, not accent
              or vocal confidence.
            </p>
            <ol className="flex flex-col gap-3">
              {session.transcript.turns.map((turn, index) => (
                <li
                  key={index}
                  className={`rounded-2xl border p-3.5 ${index === referenced ? "bg-manilla border-clay" : "bg-canvas/60 border-stone"}`}
                >
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span>
                      {turn.speaker === "user"
                        ? "You"
                        : turn.actor
                          ? actorLabels[turn.actor]
                          : "AI coach"}
                    </span>
                    <span>Turn {index + 1}</span>
                  </div>
                  <p className="font-serif text-sm leading-relaxed whitespace-pre-wrap">
                    {turn.text}
                  </p>
                </li>
              ))}
            </ol>
            {!session.transcript.parsed && (
              <pre className="whitespace-pre-wrap break-words font-serif text-sm">
                {session.transcript.raw}
              </pre>
            )}
          </details>
        </div>
      </div>
    </main>
  );
}
