import { content } from "@/lib/content";

export class ApiError extends Error {
  constructor(
    message: string,
    public code: string,
    public status?: number,
    public retryable?: boolean,
  ) {
    super(message);
  }
}
export async function request<T = Record<string, unknown>>(
  url: string,
  body?: unknown,
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
): Promise<T> {
  const effectiveMethod = method ?? (body === undefined ? "GET" : "POST");
  const isFormData =
    typeof FormData !== "undefined" && body instanceof FormData;
  const r = await fetch(url, {
    method: effectiveMethod,
    headers:
      body === undefined || isFormData
        ? {}
        : { "Content-Type": "application/json" },
    body:
      body === undefined ? undefined : isFormData ? body : JSON.stringify(body),
    cache: "no-store",
  });
  type ApiPayload = {
    error?: { message?: string; code?: string; retryable?: boolean };
  } | null;
  let data: ApiPayload = null;
  try {
    data = (await r.json()) as ApiPayload;
  } catch {
    throw new ApiError(
      content.auth.responseError,
      "INVALID_RESPONSE",
      r.status,
    );
  }
  const errorBody = data?.error;
  if (!r.ok)
    throw new ApiError(
      errorBody?.message ?? content.auth.responseError,
      errorBody?.code ?? "NETWORK",
      r.status,
      errorBody?.retryable,
    );
  return data as T;
}
export const errorText = (e: unknown) =>
  e instanceof ApiError ? e.message : content.auth.networkError;
