import { Setup } from "@/components/product/setup";
import { difficultySchema, durationSecondsSchema } from "@/lib/domain/samvaad";
import { redirect } from "next/navigation";
export const metadata = { title: "Choose your round" };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    topic?: string;
    difficulty?: string;
    duration?: string;
    mode?: string;
    from?: string;
    view?: string;
    track?: string;
    documentId?: string;
    targetRole?: string;
    companyContext?: string;
    interviewPurpose?: string;
    stance?: string;
    audience?: string;
  }>;
}) {
  const query = await searchParams;
  if (query.view === "history") redirect("/history");
  const parsedDuration = query.duration
    ? durationSecondsSchema.safeParse(Number(query.duration))
    : null;
  return (
    <Setup
      initial={{
        topic: query.topic,
        difficulty: difficultySchema
          .catch("standard")
          .parse(query.difficulty?.toLowerCase()),
        duration: parsedDuration?.success ? parsedDuration.data : 180,
        mode: query.mode,
        from: query.from,
        track:
          query.track === "job" || query.track === "general"
            ? query.track
            : undefined,
        documentId: query.documentId,
        targetRole: query.targetRole,
        companyContext: query.companyContext,
        interviewPurpose: query.interviewPurpose,
        stance:
          query.stance === "for" ||
          query.stance === "against" ||
          query.stance === "open"
            ? query.stance
            : undefined,
        audience: query.audience,
      }}
    />
  );
}
