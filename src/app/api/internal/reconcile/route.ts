import { endpoint, response } from "@/lib/server/http";
import { requireCronSecret } from "@/lib/server/internal-auth";
import { recoverDueSessions } from "@/lib/server/workflow";
import { drainPendingJobs } from "@/lib/server/jobs";
import { warmGatewayNonBlocking } from "@/lib/server/jobs";

export const runtime = "nodejs";
export const maxDuration = 120;

export const GET = (request: Request) =>
  endpoint(async () => {
    requireCronSecret(request);
    warmGatewayNonBlocking();
    const sessions = await recoverDueSessions();
    const jobsProcessed = await drainPendingJobs(
      ["document_extract", "topic_research", "session_review"],
      6,
    );
    return response({ ...sessions, jobsProcessed });
  });
