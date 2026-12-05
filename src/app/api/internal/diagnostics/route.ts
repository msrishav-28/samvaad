import { endpoint, response } from "@/lib/server/http";
import { requireCronSecret } from "@/lib/server/internal-auth";
import { getDiagnosticsSnapshot } from "@/lib/server/observability";

export const runtime = "nodejs";
export const maxDuration = 30;

export const GET = (request: Request) =>
  endpoint(async () => {
    requireCronSecret(request);
    return response(await getDiagnosticsSnapshot());
  });
