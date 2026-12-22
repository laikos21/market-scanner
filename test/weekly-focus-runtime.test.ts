import { it, expect, vi } from "vitest";
import { fetchPulseFocusInput } from "../src/weekly-focus-pulse";

it("uses native Workers-compatible Request options and rejects redirects without forwarding secrets", async () => {
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    // Construct a REAL workerd Request: a plain fetch mock missed the unsupported redirect:error mode.
    const request = new Request(String(url), init);
    expect(request.redirect).toBe("manual");
    return new Response(null, { status: 302, headers: { location: "https://other.example/" } });
  });
  await expect(fetchPulseFocusInput({ url: "https://pulse.chatgpt.site/api/market", sitesAuthorization: "fixture-secret" },
    "2026-09-22", fetcher)).rejects.toThrow("PULSE HTTP 302");
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("reports HTTP status and provider code but never raw response bodies", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("error code: 1042 fixture-secret", { status: 403 }));
  await expect(fetchPulseFocusInput({ url: "https://pulse.chatgpt.site/api/market", sitesAuthorization: "fixture-secret" },
    "2026-09-22", fetcher)).rejects.toThrow("PULSE HTTP 403; provider code 1042");
});
