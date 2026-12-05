import { NextResponse } from "next/server";
import { authClient } from "@/lib/server/supabase";
import { safeNext } from "@/lib/domain/safe-next";
export async function GET(r: Request) {
  const url = new URL(r.url);
  const base = process.env.APP_ORIGIN || url.origin;
  const code = url.searchParams.get("code");
  let destination = "/auth?error=link";
  if (code) {
    try {
      const { error } = await (
        await authClient()
      ).auth.exchangeCodeForSession(code);
      if (!error) destination = safeNext(url.searchParams.get("next"));
    } catch {
      /* Fail closed to link-error redirect rather than leaking an unhandled 500. */
    }
  }
  const response = NextResponse.redirect(new URL(destination, base));
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
