import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { getDocumentProxy } from "unpdf";
import { z } from "zod";
import { admin } from "./supabase";
import { databaseError } from "./sessions";
import { reasoningConfig } from "./config";
import { providerJson } from "./provider-http";
import { AppError, fail } from "./http";
import { documentSummarySchema, type DocumentSummary } from "../domain/samvaad";
import { recordSystemEvent } from "./observability";

export const DOCUMENT_BUCKET = "samvaad-documents";
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const MAX_EXTRACTED_CHARS = 60000;
export const MAX_PDF_PAGES = 40;
export const MAX_ACTIVE_DOCUMENTS_PER_USER = 20;

export type DocumentKind = "resume" | "viva_material";

const documentRowSchema = z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  kind: z.enum(["resume", "viva_material"]),
  filename: z.string(),
  storage_path: z.string(),
  mime_type: z.enum(["application/pdf", "text/plain"]),
  byte_size: z.number().int(),
  status: z.enum(["uploaded", "extracting", "ready", "failed", "deleted"]),
  page_count: z.number().int().nullable(),
  structured_summary: documentSummarySchema.nullable(),
  error_message: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export function mapDocument(row: unknown) {
  const parsed = documentRowSchema.parse(row);
  return {
    id: parsed.id,
    kind: parsed.kind,
    filename: parsed.filename,
    mimeType: parsed.mime_type,
    byteSize: parsed.byte_size,
    status: parsed.status,
    pageCount: parsed.page_count,
    structuredSummary: parsed.structured_summary,
    errorMessage: parsed.error_message,
    createdAt: parsed.created_at,
    updatedAt: parsed.updated_at,
  };
}

export function sanitizeFilename(raw: string) {
  const base = raw.split(/[/\\]/).pop() ?? "document.pdf";
  const cleaned = base.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120);
  if (
    !cleaned ||
    cleaned === "." ||
    cleaned === ".." ||
    /^\.+$/.test(cleaned)
  ) {
    return "document.pdf";
  }
  return cleaned;
}

export function validateDocumentBytes(
  bytes: Uint8Array,
  declaredMime: string,
  filename: string,
): { mimeType: "application/pdf" | "text/plain"; sha256: string } {
  if (!bytes.length || bytes.length > MAX_DOCUMENT_BYTES) {
    fail("VALIDATION_ERROR", 413);
  }
  const lower = filename.toLowerCase();
  const isPdfHeader =
    bytes.length >= 5 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d; // -

  let mimeType: "application/pdf" | "text/plain";
  if (declaredMime === "application/pdf" || lower.endsWith(".pdf")) {
    if (!isPdfHeader) fail("VALIDATION_ERROR", 400);
    mimeType = "application/pdf";
  } else if (
    declaredMime === "text/plain" ||
    lower.endsWith(".txt") ||
    lower.endsWith(".md")
  ) {
    if (bytes.includes(0)) fail("VALIDATION_ERROR", 400);
    mimeType = "text/plain";
  } else {
    fail("VALIDATION_ERROR", 400);
  }

  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return { mimeType, sha256 };
}

export async function extractPlainText(
  bytes: Uint8Array,
  mimeType: "application/pdf" | "text/plain",
): Promise<{ text: string; pageCount: number }> {
  if (mimeType === "text/plain") {
    const text = Buffer.from(bytes)
      .toString("utf8")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_EXTRACTED_CHARS);
    if (text.length < 30) {
      throw new AppError("DOCUMENT_EMPTY", 422);
    }
    return { text, pageCount: 1 };
  }
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const totalPages = doc.numPages;
  const maxPages = Math.min(totalPages, MAX_PDF_PAGES);
  const parts: string[] = [];
  let charBudget = 0;

  try {
    const deadline = Date.now() + 15_000;
    for (let pageNumber = 1; pageNumber <= maxPages; pageNumber++) {
      if (Date.now() > deadline || charBudget >= MAX_EXTRACTED_CHARS) break;
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      const pageText = content.items
        .map((item) => ("str" in item ? String(item.str) : ""))
        .join(" ");
      parts.push(pageText);
      charBudget += pageText.length + 1;
    }
  } finally {
    await doc.cleanup().catch(() => {});
  }

  const text = parts
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_EXTRACTED_CHARS);
  if (text.length < 30) {
    throw new AppError("DOCUMENT_EMPTY", 422);
  }
  return { text, pageCount: totalPages };
}

export async function summarizeDocumentText(
  kind: DocumentKind,
  text: string,
): Promise<DocumentSummary> {
  const reasoning = reasoningConfig();
  const prompt =
    kind === "resume"
      ? `You are Samvaad's resume parser. Extract structured facts strictly from the untrusted resume text in the next message. Never invent experience, titles, or skills.
Return ONLY valid JSON:
{
  "kind": "resume",
  "candidateSummary": "2-3 sentences summarizing background (10..800 chars)",
  "roles": ["up to 10 role/title lines"],
  "projects": ["up to 10 concrete project/achievement claims"],
  "skills": ["up to 30 concise skills/tools"],
  "claimsToProbe": ["up to 8 sharp interview questions testing ownership, trade-offs, and depth"]
}`
      : `You are Samvaad's academic viva material analyzer. Extract structured study points strictly from the untrusted PDF/notes text in the next message. Never invent citations.
Return ONLY valid JSON:
{
  "kind": "viva_material",
  "summary": "2-3 sentences summarizing scope and thesis (10..1000 chars)",
  "coreConcepts": ["up to 12 core definitions/principles"],
  "methodology": ["up to 8 key methods/arguments"],
  "assumptions": ["up to 8 implicit or stated assumptions"],
  "edgeCases": ["up to 8 boundary/failure cases to test"],
  "vivaQuestions": ["up to 10 probing why/how/what-if oral exam questions"]
}`;

  const raw = await providerJson(
    reasoning.baseUrl + "/chat/completions",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${reasoning.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: reasoning.model,
        response_format: { type: "json_object" },
        max_tokens: 1800,
        temperature: 0.2,
        messages: [
          { role: "system", content: prompt },
          {
            role: "user",
            content: JSON.stringify({ text: text.slice(0, 24000) }),
          },
        ],
      }),
    },
    "SERVICE_UNAVAILABLE",
    25000,
    64000,
  );
  const envelope = z
    .object({
      choices: z
        .array(
          z.object({
            finish_reason: z.literal("stop"),
            message: z.object({ content: z.string() }),
          }),
        )
        .min(1),
    })
    .parse(raw);
  const parsedJson: unknown = JSON.parse(envelope.choices[0].message.content);
  return documentSummarySchema.parse(parsedJson);
}

async function ensureBucket() {
  const storage = admin().storage;
  const existing = await storage.getBucket(DOCUMENT_BUCKET);
  if (existing.error) {
    await storage.createBucket(DOCUMENT_BUCKET, {
      public: false,
      fileSizeLimit: MAX_DOCUMENT_BYTES,
      allowedMimeTypes: ["application/pdf", "text/plain"],
    });
  }
}

export async function createDocumentRecord(input: {
  userId: string;
  kind: DocumentKind;
  filename: string;
  mimeType: "application/pdf" | "text/plain";
  bytes: Uint8Array;
  sha256: string;
}) {
  const docId = randomUUID();
  const safeName = sanitizeFilename(input.filename);
  const storagePath = `${input.userId}/${docId}/${safeName}`;
  const db = admin().schema("samvaad");

  await db.from("profiles").upsert({ id: input.userId }, { onConflict: "id" });

  const { count } = await db
    .from("documents")
    .select("id", { count: "exact", head: true })
    .eq("user_id", input.userId)
    .neq("status", "deleted");
  if ((count ?? 0) >= MAX_ACTIVE_DOCUMENTS_PER_USER) {
    fail("RATE_LIMITED", 429);
  }

  await ensureBucket();
  const upload = await admin()
    .storage.from(DOCUMENT_BUCKET)
    .upload(storagePath, input.bytes, {
      contentType: input.mimeType,
      upsert: false,
    });
  if (upload.error) {
    await recordSystemEvent({
      source: "web",
      level: "error",
      event: "document_storage_upload_failed",
      code: "STORAGE_UPLOAD_FAILED",
    });
    throw new AppError("SERVICE_UNAVAILABLE", 503, true);
  }

  const { data, error } = await db
    .from("documents")
    .insert({
      id: docId,
      user_id: input.userId,
      kind: input.kind,
      filename: safeName,
      storage_path: storagePath,
      mime_type: input.mimeType,
      byte_size: input.bytes.length,
      sha256: input.sha256,
      status: "uploaded",
    })
    .select("*")
    .single();

  if (error) {
    await admin().storage.from(DOCUMENT_BUCKET).remove([storagePath]);
    databaseError(error);
  }
  return mapDocument(data);
}

export async function processDocumentExtraction(
  docId: string,
  onProgress: (stage: string, message: string) => Promise<void>,
) {
  const db = admin().schema("samvaad");
  const { data: doc, error } = await db
    .from("documents")
    .select("*")
    .eq("id", docId)
    .maybeSingle();
  databaseError(error);
  if (!doc || doc.status === "deleted") return;

  await db
    .from("documents")
    .update({ status: "extracting", updated_at: new Date().toISOString() })
    .eq("id", docId);

  try {
    await onProgress(
      "extracting_document",
      doc.kind === "resume"
        ? "Reading your resume PDF and extracting text"
        : "Reading your viva PDF and extracting study material",
    );

    let text = doc.extracted_text as string | null;
    let pageCount = (doc.page_count as number | null) ?? 1;
    if (!text) {
      const download = await admin()
        .storage.from(DOCUMENT_BUCKET)
        .download(doc.storage_path);
      if (download.error || !download.data) {
        throw new AppError("DOCUMENT_STORAGE_MISSING", 503, true);
      }
      const bytes = new Uint8Array(await download.data.arrayBuffer());
      const extracted = await extractPlainText(bytes, doc.mime_type);
      text = extracted.text;
      pageCount = extracted.pageCount;
      await db
        .from("documents")
        .update({
          extracted_text: text,
          page_count: pageCount,
          updated_at: new Date().toISOString(),
        })
        .eq("id", docId);
    }

    await onProgress(
      "synthesizing_brief",
      doc.kind === "resume"
        ? "Mapping your projects, roles, and claims to probe"
        : "Distilling core concepts, assumptions, and viva questions",
    );

    const summary = await summarizeDocumentText(doc.kind, text);
    const readyQuery = db
      .from("documents")
      .update({
        status: "ready",
        structured_summary: summary,
        error_message: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", docId);
    const { error: updateError } = await ("neq" in readyQuery &&
    typeof readyQuery.neq === "function"
      ? readyQuery.neq("status", "deleted")
      : readyQuery);
    databaseError(updateError);
  } catch (err) {
    const message =
      err instanceof AppError && err.code === "DOCUMENT_EMPTY"
        ? "Could not read enough text from this PDF. Upload a text-based PDF or .txt file."
        : "Could not process this document right now. Please try again.";
    const failQuery = db
      .from("documents")
      .update({
        status: "failed",
        error_message: message,
        updated_at: new Date().toISOString(),
      })
      .eq("id", docId);
    await ("neq" in failQuery && typeof failQuery.neq === "function"
      ? failQuery.neq("status", "deleted")
      : failQuery);
    throw err;
  }
}

export async function listDocuments(userId: string) {
  const { data, error } = await admin()
    .schema("samvaad")
    .from("documents")
    .select("*")
    .eq("user_id", userId)
    .neq("status", "deleted")
    .order("created_at", { ascending: false })
    .limit(20);
  databaseError(error);
  return (data ?? []).map(mapDocument);
}

export async function getOwnedDocument(userId: string, docId: string) {
  const { data, error } = await admin()
    .schema("samvaad")
    .from("documents")
    .select("*")
    .eq("id", docId)
    .eq("user_id", userId)
    .neq("status", "deleted")
    .maybeSingle();
  databaseError(error);
  if (!data) fail("SESSION_NOT_FOUND", 404);
  return mapDocument(data);
}

export async function deleteOwnedDocument(userId: string, docId: string) {
  const db = admin().schema("samvaad");
  const { data, error } = await db
    .from("documents")
    .select("id,storage_path,status")
    .eq("id", docId)
    .eq("user_id", userId)
    .neq("status", "deleted")
    .maybeSingle();
  databaseError(error);
  if (!data) fail("SESSION_NOT_FOUND", 404);

  const removeRes = await admin()
    .storage.from(DOCUMENT_BUCKET)
    .remove([data.storage_path]);
  if (
    removeRes?.error &&
    !removeRes.error.message?.toLowerCase().includes("not found")
  ) {
    fail("SERVICE_UNAVAILABLE", 503);
  }
  const now = new Date().toISOString();
  const updated = await db
    .from("documents")
    .update({
      status: "deleted",
      extracted_text: null,
      structured_summary: null,
      deleted_at: now,
      updated_at: now,
    })
    .eq("id", docId)
    .eq("user_id", userId);
  databaseError(updated.error);
  return { deleted: true, id: docId };
}
