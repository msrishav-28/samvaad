import Link from "next/link";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { Setup } from "@/components/product/setup";
import { History } from "@/components/product/history";
import { MicrophoneCheck } from "@/components/product/microphone-check";
import LiveRoom from "@/components/product/live-room";
import { Processing } from "@/components/product/processing";
import { Scorecard } from "@/components/product/scorecard";
import { Account } from "@/components/product/account";
import { AuthForm } from "@/components/auth-form";
import { QuietRoomOrb } from "@/components/product/quiet-room-orb";
import { OrbSearching } from "@/components/ui/thinking-orb";
import { difficultySchema, durationSecondsSchema } from "@/lib/domain/samvaad";
import { modeSchema } from "@/lib/practice-contracts";
import { PageHeading } from "@/components/product/shared";
export const metadata = {
  title: "Design review",
  robots: { index: false, follow: false },
};
const screens = [
  "setup",
  "check",
  "live",
  "processing",
  "report",
  "history",
  "account",
  "auth",
  "orbs",
];
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    screen?: string;
    state?: string;
    topic?: string;
    difficulty?: string;
    duration?: string;
    mode?: string;
  }>;
}) {
  await connection();
  if (process.env.UI_PREVIEW_ENABLED !== "true") notFound();
  const { previewSession, previewHistory, previewTopics } =
    await import("@/lib/server/preview-data");
  const query = await searchParams;
  const selectedTopic =
    previewTopics.find((topic) => topic.id === query.topic) ?? previewTopics[0];
  const difficulty = difficultySchema.catch("standard").parse(query.difficulty);
  const parsedDuration = query.duration
    ? durationSecondsSchema.safeParse(Number(query.duration))
    : null;
  const duration = parsedDuration?.success ? parsedDuration.data : 180;
  const mode = modeSchema.catch("group_discussion").parse(query.mode);
  const screen = screens.includes(query.screen ?? "") ? query.screen! : "setup";
  const history =
    query.state === "empty"
      ? {
          sessions: [],
          nextCursor: null,
          stats: { completed: 0, averageScore: null, focus: null, trend: [] },
        }
      : previewHistory;
  const session: typeof previewSession = {
    ...previewSession,
    mode,
    topic: selectedTopic,
    difficulty,
    durationSeconds: duration,
    status: (screen === "check"
      ? "created"
      : screen === "processing"
        ? query.state === "failed"
          ? "failed"
          : query.state === "expired"
            ? "expired"
            : "processing"
        : "completed") as typeof previewSession.status,
    ...(screen === "processing"
      ? {
          scorecard: null,
          overallScore: null,
          error:
            query.state === "failed"
              ? {
                  code: "SCORING_FAILED",
                  message:
                    "We couldn’t prepare feedback for this round. Your transcript is preserved.",
                  retryable: false,
                }
              : null,
        }
      : {}),
  };
  return (
    <>
      <aside className="preview-banner" aria-label="Design review controls">
        <div>
          <strong>Design preview · Synthetic examples</strong>
          <span>
            No real sessions, scores or provider calls. Disabled by default for
            release.
          </span>
        </div>
        <nav aria-label="Preview screens">
          {screens.map((name) => (
            <Link
              key={name}
              href={`/preview?screen=${name}`}
              aria-current={screen === name ? "page" : undefined}
            >
              {name}
            </Link>
          ))}
        </nav>
        <div className="preview-states">
          {screen === "history" && (
            <Link href={`/preview?screen=${screen}&state=empty`}>
              Empty state
            </Link>
          )}
          {screen === "processing" && (
            <>
              <Link href="/preview?screen=processing&state=failed">
                Scoring failure
              </Link>
              <Link href="/preview?screen=processing&state=expired">
                Expired
              </Link>
            </>
          )}
        </div>
      </aside>
      {screen === "setup" ? (
        <Setup
          sample={previewTopics}
          initial={{ topic: query.topic, difficulty, duration }}
        />
      ) : screen === "check" ? (
        <MicrophoneCheck session={session} preview />
      ) : screen === "live" ? (
        <LiveRoom session={session} preview />
      ) : screen === "processing" ? (
        <Processing session={session} preview />
      ) : screen === "report" ? (
        <Scorecard session={previewSession} preview />
      ) : screen === "history" ? (
        <History sample={history} />
      ) : screen === "account" ? (
        <Account preview />
      ) : screen === "orbs" ? (
        <main id="main" tabIndex={-1} className="product-main">
          <PageHeading
            eyebrow="5-State Globe Dynamics"
            title="Idle · Connecting · Listening · Speaking · Processing"
          >
            All five states share the 3D dotted-globe aesthetic, differentiated
            purely by rotation speed and expansion/contraction rhythm.
          </PageHeading>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            <section className="rounded-3xl bg-paper border border-stone p-6 flex flex-col items-center gap-3">
              <span className="tag">1 · Idle</span>
              <h2 className="font-serif text-xl font-semibold">
                7s gentle breath
              </h2>
              <QuietRoomOrb active={false} volume={0} />
            </section>
            <section className="rounded-3xl bg-paper border border-stone p-6 flex flex-col items-center gap-3">
              <span className="tag">2 · Connecting</span>
              <h2 className="font-serif text-xl font-semibold">
                2.4s warmup pulse
              </h2>
              <QuietRoomOrb active={false} volume={0} connecting />
            </section>
            <section className="rounded-3xl bg-paper border border-stone p-6 flex flex-col items-center gap-3">
              <span className="tag">3 · Listening</span>
              <h2 className="font-serif text-xl font-semibold">
                4s open breath
              </h2>
              <QuietRoomOrb active volume={0} />
            </section>
            <section className="rounded-3xl bg-paper border border-stone p-6 flex flex-col items-center gap-3">
              <span className="tag">4 · Speaking</span>
              <h2 className="font-serif text-xl font-semibold">
                Volume-driven expand
              </h2>
              <QuietRoomOrb active volume={0.65} />
            </section>
            <section className="rounded-3xl bg-paper border border-stone p-6 flex flex-col items-center gap-3">
              <span className="tag">5 · Processing</span>
              <h2 className="font-serif text-xl font-semibold">
                2.4s analytical sweep
              </h2>
              <div className="rounded-3xl bg-manilla/60 border border-stone p-4">
                <OrbSearching
                  size={220}
                  speed={0.7}
                  scale={0.735}
                  pulse={{ amplitude: 0.035, periodSeconds: 2.4 }}
                  showCaption={false}
                  surface="light"
                />
              </div>
            </section>
          </div>
        </main>
      ) : (
        <main id="main" tabIndex={-1} className="product-main">
          <PageHeading
            eyebrow="Your account"
            title="A place to find your voice."
          />
          <div className="auth-panel preview-auth">
            <AuthForm
              next="/practice"
              flow="signup"
              linkError={false}
              preview
            />
          </div>
        </main>
      )}
    </>
  );
}
