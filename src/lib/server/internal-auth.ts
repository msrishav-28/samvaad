import "server-only";
import { required } from "./config";
import { fail } from "./http";
import { secretMatches } from "./secrets";

/** Enforce a minimum-32-char bearer CRON_SECRET on internal operational endpoints. */
export function requireCronSecret(request: Request) {
  const secret = required("CRON_SECRET");
  if (secret.length < 32) throw new Error("CONFIGURATION");
  if (
    !secretMatches(request.headers.get("Authorization"), `Bearer ${secret}`)
  ) {
    fail("FORBIDDEN", 403);
  }
}
