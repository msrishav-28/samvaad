import { z } from "zod";
import { authConfigured } from "@/lib/server/config";
import { endpoint, fail, response, user } from "@/lib/server/http";
import { getOwnedJob } from "@/lib/server/jobs";

export const runtime = "nodejs";
export const maxDuration = 30;

const idSchema = z.uuid();

export const GET = (
  _request: Request,
  context: { params: Promise<{ id: string }> },
) =>
  endpoint(async () => {
    if (!authConfigured()) fail("SERVICE_UNAVAILABLE", 503);
    const owner = await user();
    const { id } = await context.params;
    return response({ job: await getOwnedJob(owner.id, idSchema.parse(id)) });
  });
