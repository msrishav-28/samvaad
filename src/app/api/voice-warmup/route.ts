import { authConfigured } from "@/lib/server/config";
import { endpoint, fail, origin, response, user } from "@/lib/server/http";
import { checkGatewayWarmup, warmGatewayNonBlocking } from "@/lib/server/jobs";

export const runtime = "nodejs";
export const maxDuration = 30;

export const GET = () =>
  endpoint(async () => {
    if (!authConfigured()) fail("SERVICE_UNAVAILABLE", 503);
    await user();
    return response({ gateway: await checkGatewayWarmup() });
  });

export const POST = (request: Request) =>
  endpoint(async () => {
    origin(request);
    if (!authConfigured()) fail("SERVICE_UNAVAILABLE", 503);
    await user();
    return response({ gateway: warmGatewayNonBlocking() });
  });
