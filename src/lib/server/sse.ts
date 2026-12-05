import "server-only";

export interface SseOptions<T> {
  signal: AbortSignal;
  pollIntervalMs?: number;
  maxDurationMs?: number;
  fetchSnapshot: () => Promise<T>;
  isTerminal: (snapshot: T) => boolean;
}

/**
 * Create a clean, cancellable Server-Sent Events stream for real-time setup and scoring progress.
 * Sends an initial event immediately, emits updates only when the serialized state changes,
 * emits periodic keepalives, and tears down timers safely on disconnect or terminal state.
 */
export function createSseResponse<T>(options: SseOptions<T>): Response {
  const pollIntervalMs = options.pollIntervalMs ?? 900;
  const maxDurationMs = options.maxDurationMs ?? 55_000;
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      let lastSerialized = "";
      let lastPingAt = Date.now();
      const startedAt = Date.now();
      let timer: ReturnType<typeof setTimeout> | null = null;

      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        options.signal.removeEventListener("abort", onAbort);
        try {
          controller.close();
        } catch {
          /* Stream already closed. */
        }
      };

      const onAbort = () => cleanup();
      options.signal.addEventListener("abort", onAbort, { once: true });

      const push = (chunk: string): boolean => {
        if (closed) return false;
        try {
          controller.enqueue(encoder.encode(chunk));
          return true;
        } catch {
          cleanup();
          return false;
        }
      };

      const tick = async () => {
        if (closed) return;
        try {
          const snapshot = await options.fetchSnapshot();
          if (closed) return;
          const serialized = JSON.stringify(snapshot);
          if (serialized !== lastSerialized) {
            lastSerialized = serialized;
            lastPingAt = Date.now();
            if (!push(`event: update\ndata: ${serialized}\n\n`)) return;
          } else if (Date.now() - lastPingAt >= 10_000) {
            lastPingAt = Date.now();
            if (!push(": keepalive\n\n")) return;
          }

          if (options.isTerminal(snapshot)) {
            push(`event: done\ndata: ${serialized}\n\n`);
            cleanup();
            return;
          }

          if (Date.now() - startedAt >= maxDurationMs) {
            push(
              `event: timeout\ndata: ${JSON.stringify({ reconnect: true })}\n\n`,
            );
            cleanup();
            return;
          }
        } catch {
          push(
            `event: error\ndata: ${JSON.stringify({ message: "Stream interrupted" })}\n\n`,
          );
          cleanup();
          return;
        }

        if (!closed) {
          timer = setTimeout(() => {
            void tick();
          }, pollIntervalMs);
        }
      };

      await tick();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
