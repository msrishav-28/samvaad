export function safeNext(value: string | null) {
  if (
    !value ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    // Reject ASCII control characters (including tab/CR/LF) that URL parsers strip before resolving hosts.
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    return "/";
  }
  try {
    const resolved = new URL(value, "http://127.0.0.1");
    return resolved.origin === "http://127.0.0.1" ? value : "/";
  } catch {
    return "/";
  }
}
