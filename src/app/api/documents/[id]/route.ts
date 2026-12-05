import { z } from "zod";
import { authConfigured } from "@/lib/server/config";
import { deleteOwnedDocument, getOwnedDocument } from "@/lib/server/documents";
import { endpoint, fail, origin, response, user } from "@/lib/server/http";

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
    return response({
      document: await getOwnedDocument(owner.id, idSchema.parse(id)),
    });
  });

export const DELETE = (
  request: Request,
  context: { params: Promise<{ id: string }> },
) =>
  endpoint(async () => {
    origin(request);
    if (!authConfigured()) fail("SERVICE_UNAVAILABLE", 503);
    const owner = await user();
    const { id } = await context.params;
    return response(await deleteOwnedDocument(owner.id, idSchema.parse(id)));
  });
