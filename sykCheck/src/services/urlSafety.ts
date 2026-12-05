/**
 * Validates and normalizes Path of Exile CDN icon URLs using the standard WHATWG URL parser.
 * Accepts relative asset paths (resolved against https://web.poecdn.com) or strict HTTPS URLs
 * on poecdn.com / *.poecdn.com with no credentials or custom ports.
 */
export function sanitizePoeCdnIconUrl(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) return undefined;

  let parsed: URL;
  try {
    if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
      parsed = new URL(trimmed, "https://web.poecdn.com");
    } else {
      parsed = new URL(trimmed);
    }
  } catch {
    return undefined;
  }

  if (parsed.protocol !== "https:") return undefined;
  if (parsed.username || parsed.password) return undefined;
  if (parsed.port) return undefined;

  const host = parsed.hostname.toLowerCase();
  if (host !== "poecdn.com" && !host.endsWith(".poecdn.com")) {
    return undefined;
  }

  return parsed.toString();
}
