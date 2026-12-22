import { describe, expect, it, vi } from "vitest";
import { fetchPulseFocusInput, parsePulseFocusInput } from "../src/weekly-focus-pulse";

const date = "2026-09-18";
function fixture() {
  const symbols = ["NET", "MU", "CRWD", "PLTR", "SNDK", "TWLO", "SNOW", "LITE", "TEM", "VRT"];
  return {
    dataQuality: { status: "HEALTHY", isFallback: false, coverageRate: 100, criticalMissing: [] as string[] },
    screenerSession: { state: "CLOSED", confirmedThrough: date },
    leadership: {
      version: 1, status: "EOD", asOf: date, universeKey: "fixture-universe", taxonomyVersion: "fixture-v1",
      stocks: symbols.map((symbol, index) => ({ symbol, primaryTheme: "Fixture theme", leaderScore: 90 - index,
        rsPercentile: 90, trendQuality: 85, structureQuality: 80, liquidity: 95,
        extension: 20, setupQuality: 85, constructive21: "FORMING", rsMomentum: 60,
        improving: true, weakening: false, above21: true, above50: true, above200: true,
        dist21: 3, relativeVolume: 1.2 })),
    },
    stocks: symbols.map(t => ({ t, confirmedThrough: date, signalIsDeveloping: false })),
  };
}

describe("Weekly Focus PULSE contract", () => {
  it("preserves the canonical score and components without recomputation", () => {
    const result = parsePulseFocusInput(fixture(), date);
    expect(result.stocks.find(s => s.symbol === "NET")).toMatchObject({ score: 90,
      components: { rsPercentile: 90, trendQuality: 85, structureQuality: 80, liquidity: 95 } });
    expect(result.coverage).toBe(100);
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });
  it("orders exact symbols deterministically regardless of source order", () => {
    const input = fixture(), original = parsePulseFocusInput(input, date);
    input.leadership.stocks.reverse(); input.stocks.reverse();
    expect(parsePulseFocusInput(input, date)).toEqual(original);
  });
  it.each([NaN, Infinity, -1, 101, undefined, null, "90"])("rejects invalid score %s without clamping", value => {
    const input = fixture(); Object.assign(input.leadership.stocks[0], { leaderScore: value });
    const result = parsePulseFocusInput(input, date);
    expect(result.stocks).toHaveLength(9);
    expect(result.rejected).toEqual([{ index: 0, reason: "INVALID_METRICS" }]);
  });
  it.each([" net", "net", "NET\n", "<NET>", ""])("never repairs malformed ticker %s", symbol => {
    const input = fixture(); input.leadership.stocks[0].symbol = symbol;
    expect(parsePulseFocusInput(input, date).rejected[0].reason).toBe("INVALID_SYMBOL");
  });
  it.each(["2026-09-17", "2026-09-21"])("isolates ticker with wrong session %s", session => {
    const input = fixture(); input.stocks[0].confirmedThrough = session;
    expect(parsePulseFocusInput(input, date).rejected[0].reason).toBe("UNCONFIRMED_SESSION");
  });
  it("rejects open ticker even when global status is EOD", () => {
    const input = fixture(); input.stocks[0].signalIsDeveloping = true;
    expect(parsePulseFocusInput(input, date).stocks).toHaveLength(9);
  });
  it("fails closed below coverage and on omitted leadership rows", () => {
    const input = fixture(); input.leadership.stocks.splice(0, 2);
    expect(() => parsePulseFocusInput(input, date)).toThrow("coverage");
  });
  it("accepts explicitly partial data only at configured adequate coverage", () => {
    const input = fixture(); input.dataQuality.status = "PARTIAL"; input.dataQuality.coverageRate = 90;
    expect(parsePulseFocusInput(input, date).sourceCoverage).toBe(90);
    expect(() => parsePulseFocusInput(input, date, 95)).toThrow("coverage");
    input.stocks[0].signalIsDeveloping = true;
    expect(() => parsePulseFocusInput(input, date)).toThrow("coverage");
  });
  it.each(["FALLBACK", "UNRELIABLE", "UNKNOWN"])("rejects quality %s", status => {
    const input = fixture(); input.dataQuality.status = status;
    expect(() => parsePulseFocusInput(input, date)).toThrow("coverage");
  });
  it("rejects critical missing symbols and disguised fallback", () => {
    const input = fixture(); input.dataQuality.criticalMissing = ["SPY"];
    expect(() => parsePulseFocusInput(input, date)).toThrow();
    input.dataQuality.criticalMissing = []; input.dataQuality.isFallback = true;
    expect(() => parsePulseFocusInput(input, date)).toThrow();
  });
  it("rejects stale, live, empty, duplicate and unsupported snapshots", () => {
    const variants = [fixture(), fixture(), fixture(), fixture(), fixture(), fixture()];
    variants[0].leadership.asOf = "2026-09-17";
    variants[1].leadership.status = "LIVE";
    variants[2].leadership.stocks = [];
    variants[3].leadership.stocks.push(variants[3].leadership.stocks[0]);
    variants[4].stocks.push(variants[4].stocks[0]);
    variants[5].leadership.version = 2;
    for (const input of variants) expect(() => parsePulseFocusInput(input, date)).toThrow();
  });
  it("rejects missing envelope fields and invalid caller policy", () => {
    for (const input of [null, [], {}, { leadership: {} }]) {
      expect(() => parsePulseFocusInput(input, date)).toThrow();
    }
    expect(() => parsePulseFocusInput(fixture(), "2026-02-30")).toThrow();
    expect(() => parsePulseFocusInput(fixture(), date, NaN)).toThrow();
    expect(() => parsePulseFocusInput(fixture(), date, 0)).toThrow();
  });
  it("uses the existing authenticated route without following redirects", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(fixture()));
    await fetchPulseFocusInput({ url: "https://pulse.example/api/briefing", token: "fixture-secret" }, date, fetcher);
    expect(fetcher).toHaveBeenCalledWith("https://pulse.example/api/briefing", expect.objectContaining({
      redirect: "manual", headers: { authorization: "Bearer fixture-secret", accept: "application/json" },
    }));
  });
  it.each(["http://pulse.example/api/briefing", "https://pulse.example/api/market",
    "https://user:password@pulse.example/api/briefing", "https://pulse.example/api/briefing?token=secret"])(
    "rejects unsafe configuration %s before sending credentials", async url => {
      const fetcher = vi.fn<typeof fetch>();
      await expect(fetchPulseFocusInput({ url, token: "fixture-secret" }, date, fetcher)).rejects.toThrow();
      expect(fetcher).not.toHaveBeenCalled();
    });
  it("sanitizes HTTP bodies and transport errors", async () => {
    for (const fetcher of [vi.fn<typeof fetch>().mockRejectedValue(new Error("fixture-secret")),
      vi.fn<typeof fetch>().mockResolvedValue(new Response("fixture-secret", { status: 401 })),
      vi.fn<typeof fetch>().mockResolvedValue(new Response("login page", { headers: { "content-type": "text/html" } }))]) {
      await expect(fetchPulseFocusInput({ url: "https://pulse.example/api/briefing", token: "fixture-secret" },
        date, fetcher)).rejects.toThrow("PULSE");
    }
  });
  it("consumes the published private Sites market route without application auth", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(fixture()));
    const result = await fetchPulseFocusInput({ url: "https://pulse.chatgpt.site/api/market", sitesAuthorization: "fixture-gateway" }, date, fetcher);
    expect(result.stocks).toHaveLength(10);
    expect(fetcher).toHaveBeenCalledWith("https://pulse.chatgpt.site/api/market", expect.objectContaining({
      headers: { accept: "application/json", "OAI-Sites-Authorization": "Bearer fixture-gateway" }, redirect: "manual",
    }));
    await expect(fetchPulseFocusInput({ url: "https://untrusted.example/api/market", sitesAuthorization: "fixture-gateway" }, date, fetcher)).rejects.toThrow();
  });
});

