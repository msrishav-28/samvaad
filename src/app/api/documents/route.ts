import { after } from "next/server";
import { z } from "zod";
import { authConfigured } from "@/lib/server/config";
import {
  MAX_DOCUMENT_BYTES,
  createDocumentRecord,
  listDocuments,
  validateDocumentBytes,
} from "@/lib/server/documents";
import { endpoint, fail, origin, response, user } from "@/lib/server/http";
import { enqueueJob, runSpecificJob } from "@/lib/server/jobs";

export const runtime = "nodejs";
export const maxDuration = 60;

const kindSchema = z.enum(["resume", "viva_material"]);

export const GET = () =>
  endpoint(async () => {
    if (!authConfigured()) fail("SERVICE_UNAVAILABLE", 503);
    const owner = await user();
    return response({ documents: await listDocuments(owner.id) });
  });

export const POST = (request: Request) =>
  endpoint(async () => {
    origin(request);
    if (!authConfigured()) fail("SERVICE_UNAVAILABLE", 503);
    const owner = await user();

    const maxBodyBytes = MAX_DOCUMENT_BYTES + 1024 * 1024;
    const rawLength = request.headers.get("Content-Length");
    if (rawLength !== null) {
      const contentLength = Number(rawLength);
      if (!Number.isFinite(contentLength) || contentLength > maxBodyBytes) {
        fail("VALIDATION_ERROR", 413);
      }
    }

    // Stream-bound the request body so missing/chunked Content-Length cannot bypass 11 MB limit.
    let form: FormData;
    try {
      if (request.body) {
        const reader = request.body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          total += chunk.value.byteLength;
          if (total > maxBodyBytes) {
            await reader.cancel();
            fail("VALIDATION_ERROR", 413);
          }
          chunks.push(chunk.value);
        }
        const bounded = new Request(request.url, {
          method: "POST",
          headers: request.headers,
          body: Buffer.concat(chunks),
        });
        form = await bounded.formData();
      } else {
        form = await request.formData();
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AppError") throw err;
      fail("VALIDATION_ERROR", 400);
    }

    const kind = kindSchema.parse(form.get("kind"));
    const uploaded = form.get("file");
    if (!(uploaded instanceof File)) {
      fail("VALIDATION_ERROR", 400);
    }

    const bytes = new Uint8Array(await uploaded.arrayBuffer());
    const { mimeType, sha256 } = validateDocumentBytes(
      bytes,
      uploaded.type,
      uploaded.name,
    );

    const document = await createDocumentRecord({
      userId: owner.id,
      kind,
      filename: uploaded.name,
      mimeType,
      bytes,
      sha256,
    });

    const job = await enqueueJob({
      userId: owner.id,
      jobType: "document_extract",
      targetId: document.id,
      stage: "extracting_document",
      progressMessage:
        kind === "resume"
          ? "Reading your resume PDF and extracting text"
          : "Reading your viva PDF and extracting study material",
    });
    const jobId = job.id;
    after(() => runSpecificJob(jobId));

    return response({ document, job }, 201);
  });
