import "server-only";
import { admin } from "./supabase";
import { gatewayReady } from "./gateway-readiness";

export type EventSource = "web" | "gateway" | "worker";
export type EventLevel = "info" | "warn" | "error";

function sanitizeMeta(
  meta: Record<string, string | number | boolean | null | undefined> = {},
) {
  const clean: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (value === undefined) continue;
    clean[key.slice(0, 40)] =
      typeof value === "string" ? value.slice(0, 120) : value;
  }
  return clean;
}

/** Record a sanitized operational event to stdout and Postgres without throwing on request paths. */
export async function recordSystemEvent(input: {
  source: EventSource;
  level: EventLevel;
  event: string;
  code?: string;
  correlationId?: string;
  durationMs?: number;
  meta?: Record<string, string | number | boolean | null | undefined>;
}) {
  const safeMeta = sanitizeMeta(input.meta);
  const payload = {
    source: input.source,
    level: input.level,
    event: input.event.slice(0, 80),
    code: input.code?.slice(0, 80) ?? null,
    correlation_id: input.correlationId?.slice(0, 120) ?? null,
    duration_ms:
      typeof input.durationMs === "number" && input.durationMs >= 0
        ? Math.round(input.durationMs)
        : null,
    meta: safeMeta,
  };
  if (input.level === "error" || input.level === "warn") {
    console.warn(JSON.stringify(payload));
  }
  try {
    await admin().schema("samvaad").from("system_events").insert(payload);
  } catch {
    /* Observability writes must never break the primary user operation. */
  }
}

/** Upsert a self-hosted operational alert and optionally notify an HTTP webhook (no SMTP). */
export async function raiseSystemAlert(input: {
  alertKey: string;
  severity: "warning" | "critical";
  message: string;
}) {
  const key = input.alertKey.slice(0, 120);
  const msg = input.message.slice(0, 500);
  try {
    const db = admin().schema("samvaad");
    const { data: existing } = await db
      .from("system_alerts")
      .select("id,occurrences")
      .eq("alert_key", key)
      .maybeSingle();
    if (existing) {
      await db
        .from("system_alerts")
        .update({
          severity: input.severity,
          message: msg,
          occurrences: existing.occurrences + 1,
          resolved_at: null,
          last_seen_at: new Date().toISOString(),
        })
        .eq("id", existing.id);
    } else {
      await db.from("system_alerts").insert({
        alert_key: key,
        severity: input.severity,
        message: msg,
      });
    }
  } catch {
    /* Fail soft on alert persistence. */
  }

  const webhook = process.env.ALERT_WEBHOOK_URL;
  if (!webhook) return;
  try {
    const url = new URL(webhook);
    if (url.protocol !== "https:" || url.username || url.password) return;
    await fetch(url.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(3000),
      body: JSON.stringify({
        service: "samvaad",
        alertKey: key,
        severity: input.severity,
        message: msg,
        time: new Date().toISOString(),
      }),
    });
  } catch {
    /* Optional webhook failures never block caller. */
  }
}

/** Gather live DB, gateway, job queue, error-rate, and alert diagnostics without third-party SaaS. */
export async function getDiagnosticsSnapshot() {
  const db = admin().schema("samvaad");
  const dbStarted = performance.now();
  const dbProbe = await db.from("topics").select("id").limit(1);
  const dbLatencyMs = Math.round(performance.now() - dbStarted);

  const wsUrl = process.env.SAMVAAD_VOICE_WS_URL;
  let gatewayStatus: {
    configured: boolean;
    reachable: boolean;
    latencyMs: number | null;
  } = { configured: !!wsUrl, reachable: false, latencyMs: null };
  if (wsUrl) {
    const gwStart = performance.now();
    const ok = await gatewayReady(wsUrl);
    gatewayStatus = {
      configured: true,
      reachable: ok,
      latencyMs: Math.round(performance.now() - gwStart),
    };
  }

  const since1h = new Date(Date.now() - 3600_000).toISOString();
  const [jobsRes, eventsRes, alertsRes] = await Promise.all([
    db
      .from("jobs")
      .select("status")
      .in("status", ["queued", "running", "failed"])
      .limit(200),
    db
      .from("system_events")
      .select("level,code,duration_ms")
      .gte("created_at", since1h)
      .limit(500),
    db
      .from("system_alerts")
      .select("alert_key,severity,message,occurrences,last_seen_at")
      .is("resolved_at", null)
      .order("last_seen_at", { ascending: false })
      .limit(20),
  ]);

  const jobCounts = { queued: 0, running: 0, failed: 0 };
  for (const row of jobsRes.data ?? []) {
    if (row.status in jobCounts) {
      jobCounts[row.status as keyof typeof jobCounts]++;
    }
  }

  const events = eventsRes.data ?? [];
  const errors1h = events.filter((e) => e.level === "error").length;
  const warnings1h = events.filter((e) => e.level === "warn").length;

  await db.rpc("prune_system_logs");

  return {
    checkedAt: new Date().toISOString(),
    database: {
      healthy:
        !dbProbe.error &&
        !jobsRes.error &&
        !eventsRes.error &&
        !alertsRes.error,
      latencyMs: dbLatencyMs,
    },
    gateway: gatewayStatus,
    jobs: jobCounts,
    eventsLastHour: {
      total: events.length,
      errors: errors1h,
      warnings: warnings1h,
    },
    activeAlerts: alertsRes.data ?? [],
  };
}
