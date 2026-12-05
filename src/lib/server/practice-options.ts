import "server-only";
import {
  modeSchema,
  modeLabels,
  modeDescriptions,
  practiceOptionsSchema,
} from "../practice-contracts";
import {
  samvaadConfigured,
  maxSessionDuration,
  dailySessionLimit,
} from "./config";
import { topics, databaseError, listUserTopics } from "./sessions";
import { listDocuments } from "./documents";
import { warmGatewayNonBlocking } from "./jobs";
import { admin } from "./supabase";
import { rubricVersion } from "../domain/practice-mode";

export async function practiceOptions(owner: string) {
  const configured = samvaadConfigured();
  const maxSeconds = maxSessionDuration();
  const catalogue = await topics();
  const [userTopics, userDocs, quota] = await Promise.all([
    listUserTopics(owner),
    listDocuments(owner),
    admin()
      .schema("samvaad")
      .rpc("practice_quota", { p_user: owner, p_limit: dailySessionLimit() }),
  ]);
  databaseError(quota.error);
  const gateway = warmGatewayNonBlocking();

  const parsed = practiceOptionsSchema.parse({
    contractVersion: 2,
    gateway,
    presetDurations: ([180, 300] as const).filter(
      (duration) => duration <= maxSeconds && configured,
    ),
    durationRange: { min: 120, max: maxSeconds, step: 60 as const },
    modes: modeSchema.options.map((id) => {
      const durations = ([180, 300] as const).filter(
        (duration) => duration <= maxSeconds && configured,
      );
      const available =
        configured && catalogue.topics.length > 0 && durations.length > 0;
      return {
        id,
        label: modeLabels[id],
        description: modeDescriptions[id],
        available,
        unavailableReason: !configured
          ? "Voice practice is temporarily unavailable."
          : !durations.length
            ? "This practice mode is not configured yet."
            : !catalogue.topics.length
              ? "No topics are available yet."
              : null,
        topics: catalogue.topics,
        durations,
        rubricVersion: rubricVersion(id),
        supportsCustomTopic: true,
        supportsDocument:
          id === "interview"
            ? ("resume" as const)
            : id === "viva"
              ? ("viva_material" as const)
              : null,
        supportsInterviewTrack: id === "interview",
        v2RubricVersion: rubricVersion(
          id,
          id === "interview" ? "job" : null,
          "v2",
        ),
      };
    }),
    quota: quota.data,
  });

  return {
    ...parsed,
    customTopics: userTopics,
    documents: userDocs,
  };
}
