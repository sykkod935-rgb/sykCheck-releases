import { describe, expect, it } from "vitest";
import { sanitizePoeCdnIconUrl } from "../services/urlSafety";

describe("sanitizePoeCdnIconUrl", () => {
  it("normalizes relative PoE CDN asset paths", () => {
    expect(sanitizePoeCdnIconUrl("/gen/image/WzI1LDE0XQ/icon.png")).toBe(
      "https://web.poecdn.com/gen/image/WzI1LDE0XQ/icon.png",
    );
  });

  it("accepts valid HTTPS poecdn.com and subdomain URLs", () => {
    expect(
      sanitizePoeCdnIconUrl("https://web.poecdn.com/gen/image/item.webp"),
    ).toBe("https://web.poecdn.com/gen/image/item.webp");
    expect(
      sanitizePoeCdnIconUrl("https://cdn.poecdn.com/image/currency.png"),
    ).toBe("https://cdn.poecdn.com/image/currency.png");
    expect(sanitizePoeCdnIconUrl("https://poecdn.com/icon.png")).toBe(
      "https://poecdn.com/icon.png",
    );
  });

  it("rejects untrusted schemes, spoofed domains, credentials, ports, and malformed URLs", () => {
    const invalidInputs = [
      undefined,
      null,
      "",
      "   ",
      "//evil.example/icon.png",
      "http://web.poecdn.com/icon.png",
      "https://poecdn.com.evil.example/icon.png",
      "https://evilpoecdn.com/icon.png",
      "https://web.poecdn.com@evil.example/icon.png",
      "https://user:pass@web.poecdn.com/icon.png",
      "https://web.poecdn.com:8443/icon.png",
      "javascript:alert(1)",
      "data:image/svg+xml,<svg/>",
      "https://web.poecdn.com/\nicon.png",
    ];
    for (const input of invalidInputs) {
      expect(sanitizePoeCdnIconUrl(input), `should reject ${String(input)}`).toBeUndefined();
    }
  });
});
