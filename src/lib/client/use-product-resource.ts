"use client";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { ApiError } from "./api";
import { productRequest } from "./product-api";

export function useProductResource<T>(
  path: string | null,
  schema: z.ZodType<T>,
  poll = 0,
  shouldPoll?: (data: T) => boolean,
) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{
    data: T | null;
    error: ApiError | null;
    loading: boolean;
    path: string | null;
  }>({ data: null, error: null, loading: path !== null, path });
  const schemaRef = useRef(schema);
  const shouldPollRef = useRef(shouldPoll);
  schemaRef.current = schema;
  shouldPollRef.current = shouldPoll;

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let transientFailures = 0;
    const load = async () => {
      try {
        const data = await productRequest(path, schemaRef.current, {
          signal: controller.signal,
        });
        transientFailures = 0;
        if (!controller.signal.aborted)
          setState({ data, error: null, loading: false, path });
        if (
          poll &&
          !controller.signal.aborted &&
          (!shouldPollRef.current || shouldPollRef.current(data))
        )
          timer = setTimeout(load, poll);
      } catch (error) {
        const transient =
          error instanceof ApiError &&
          (error.code === "NETWORK" ||
            [500, 502, 503, 504].includes(error.status ?? 0));
        if (
          poll &&
          transient &&
          !controller.signal.aborted &&
          transientFailures++ < 2
        ) {
          // Retry read-only status polling; never reserve or start another voice run.
          timer = setTimeout(load, poll);
          return;
        }
        if (!controller.signal.aborted)
          setState((previous) => ({
            data: previous.path === path ? previous.data : null,
            path,
            loading: false,
            error:
              error instanceof ApiError
                ? error
                : new ApiError(
                    "Please check your connection and try again.",
                    "NETWORK",
                  ),
          }));
      }
    };
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, attempt, poll]);

  if (!path) {
    return {
      data: null,
      error: null,
      loading: false,
      retry: () => setAttempt((n) => n + 1),
    };
  }

  return {
    ...(state.path === path
      ? state
      : { data: null, error: null, loading: true }),
    retry: () => {
      setState((previous) => ({
        data: previous.path === path ? previous.data : null,
        error: null,
        loading: previous.path !== path || previous.data === null,
        path,
      }));
      setAttempt((n) => n + 1);
    },
  };
}

/**
 * Subscribe to a canonical server-sent events stream (`/api/sessions/[id]/events` or `/api/jobs/[id]/events`),
 * automatically reconnecting on 55s stream timeout and stopping cleanly on `done`.
 */
export function useEventStream<T>(
  path: string | null,
  schema: z.ZodType<T>,
  enabled = true,
  onEvent?: (data: T, terminal: boolean) => void,
) {
  const [state, setState] = useState<{
    data: T | null;
    done: boolean;
    error: string | null;
    path: string | null;
  }>({ data: null, done: false, error: null, path });
  const [reconnectKey, setReconnectKey] = useState(0);
  const schemaRef = useRef(schema);
  const onEventRef = useRef(onEvent);

  useEffect(() => {
    schemaRef.current = schema;
    onEventRef.current = onEvent;
  }, [schema, onEvent]);

  useEffect(() => {
    if (!path || !enabled || typeof EventSource === "undefined") return;
    let closed = false;
    const source = new EventSource(path);

    const handlePayload = (raw: string, terminal: boolean) => {
      if (closed) return;
      try {
        const parsed = schemaRef.current.safeParse(JSON.parse(raw));
        if (!parsed.success) return;
        setState({
          data: parsed.data,
          done: terminal,
          error: null,
          path,
        });
        onEventRef.current?.(parsed.data, terminal);
        if (terminal) {
          closed = true;
          source.close();
        }
      } catch {
        /* Ignore malformed event payload safely. */
      }
    };

    source.addEventListener("update", (event) => {
      handlePayload((event as MessageEvent<string>).data, false);
    });
    source.addEventListener("done", (event) => {
      handlePayload((event as MessageEvent<string>).data, true);
    });
    source.addEventListener("timeout", () => {
      if (closed) return;
      closed = true;
      source.close();
      setReconnectKey((n) => n + 1);
    });
    source.addEventListener("error", (event) => {
      if (closed) return;
      const raw = (event as MessageEvent<string>).data;
      let msg = "Live progress stream disconnected.";
      try {
        const body = JSON.parse(raw) as { message?: string };
        if (body.message) msg = body.message;
      } catch {
        /* Browser EventSource native error without JSON data. */
      }
      closed = true;
      source.close();
      setState((prev) => ({
        data: prev.path === path ? prev.data : null,
        done: false,
        error: msg,
        path,
      }));
    });

    return () => {
      closed = true;
      source.close();
    };
  }, [path, enabled, reconnectKey]);

  return state.path === path
    ? state
    : { data: null, done: false, error: null, path };
}
