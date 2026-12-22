import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { focusSession } from "../src/calendar";
import { runFocus } from "../src/weekly-focus-cycle";
import { loadFocus, commitFocus } from "../src/weekly-focus-storage";
import { parsePulseFocusInput } from "../src/weekly-focus-pulse";
import { evaluateFocus } from "../src/weekly-focus-engine";
import { renderFocus } from "../src/weekly-focus-message";
import { focusConfig } from "../src/weekly-focus-config";
import type { Env } from "../src/types";
const now = new Date("2026-09-18T20:31:00Z");
const runtime = (): Env => ({ ...env, WEEKLY_FOCUS_ENABLED: "true", PULSE_BRIEF_URL: "https://pulse.example/api/briefing",
  PULSE_BRIEF_API_TOKEN: "fixture-pulse-secret", WEEKLY_FOCUS_CHAT_ID: "-123", WEEKLY_FOCUS_TOPIC_ID: "42" });
function payload(date = "2026-09-18") {
  const symbols = ["NET", "MU", "CRWD", "PLTR", "SNDK", "TWLO", "SNOW", "LITE", "TEM", "VRT"];
  return { dataQuality: { status: "HEALTHY", coverageRate: 100, isFallback: false, criticalMissing: [] },
    screenerSession: { state: "CLOSED", confirmedThrough: date },
    leadership: { version: 1, status: "EOD", asOf: date, universeKey: "fixtures", taxonomyVersion: "v1",
      stocks: symbols.map((symbol, i) => ({ symbol, primaryTheme: "Technology", leaderScore: 91-i*2,
        rsPercentile: 90, trendQuality: 85, structureQuality: 80, liquidity: 95,
        extension: symbol === "SNDK" ? 75 : 20, setupQuality: 85, constructive21: "FORMING",
        rsMomentum: 60, improving: true, weakening: false, above21: true, above50: true, above200: true,
        dist21: 3, relativeVolume: 1.2 })) },
    stocks: symbols.map(t => ({ t, confirmedThrough: date, signalIsDeveloping: false })) };
}
beforeEach(async () => {
  await env.DB.batch([env.DB.prepare("DELETE FROM weekly_focus_outbox"), env.DB.prepare("DELETE FROM weekly_focus_history"),
    env.DB.prepare("DELETE FROM weekly_focus_runs"),
    env.DB.prepare("UPDATE weekly_focus_state SET revision=0,session_date=NULL,commit_token='' WHERE id=1")]);
});
describe("Weekly Focus integrated cycle", () => {
  it.each([
    ["2026-09-18T20:29:00Z", null], ["2026-09-18T20:31:00Z", "2026-09-18"],
    ["2026-01-06T20:31:00Z", null], ["2026-01-06T21:31:00Z", "2026-01-06"],
    ["2026-11-27T18:31:00Z", "2026-11-27"], ["2026-11-26T21:31:00Z", null],
    ["2026-09-19T20:31:00Z", null], ["2026-09-18T23:36:00Z", null],
  ])("calendar %s -> %s", (date, expected) => expect(focusSession(new Date(date))).toBe(expected));
  it("fails closed outside calendar coverage", () => expect(() => focusSession(new Date("2035-01-08T21:31:00Z"))).toThrow());
  it("skips disabled/intraday cycles without network or state changes", async () => {
    const fetcher = vi.fn<typeof fetch>();
    expect(await runFocus({ ...runtime(), WEEKLY_FOCUS_ENABLED: "false" }, now, fetcher)).toEqual({ result: "disabled" });
    expect(await runFocus(runtime(), new Date("2026-09-18T18:00:00Z"), fetcher)).toEqual({ result: "outside_window" });
    expect(fetcher).not.toHaveBeenCalled(); expect((await loadFocus(env.DB)).revision).toBe(0);
  });
  it("persists before sending, routes topic, and cannot send or increment twice", async () => {
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (String(url).includes("pulse.example")) return Response.json(payload());
      expect((await loadFocus(env.DB)).revision).toBe(1);
      const body = JSON.parse(String(init?.body));
      expect(body.chat_id).toBe("-123"); expect(body.message_thread_id).toBe(42);
      expect(body.text).toContain("WEEKLY FOCUS"); expect(body.text.length).toBeLessThan(4096);
      return Response.json({ ok: true });
    });
    expect(await runFocus(runtime(), now, fetcher)).toMatchObject({ result: "completed", delivery: "delivered", successful: 10 });
    expect(await runFocus(runtime(), now, fetcher)).toMatchObject({ result: "already_committed" });
    expect(fetcher).toHaveBeenCalledTimes(2);
    const state = (await loadFocus(env.DB)).snapshot!;
    expect(state.leaders[0]).toBe("NET"); expect(state.actionable).not.toContain("SNDK");
    console.log("SIMULATED_WEEKLY_FOCUS_MESSAGE\n" + renderFocus(state));
  });
  it("concurrent cycles produce one state transition and one send", async () => {
    let sends = 0;
    const fetcher = vi.fn<typeof fetch>(async url => {
      if (String(url).includes("pulse.example")) return Response.json(payload());
      sends++; return Response.json({ ok: true });
    });
    await Promise.all([runFocus(runtime(), now, fetcher), runFocus(runtime(), now, fetcher)]);
    expect(sends).toBe(1); expect((await loadFocus(env.DB)).revision).toBe(1);
  });
  it("does not publish stale, fallback or low coverage responses", async () => {
    const variants = [payload("2026-09-17"), payload(), payload()];
    variants[1].dataQuality.isFallback = true; variants[2].dataQuality.coverageRate = 60;
    for (const data of variants) {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(data));
      expect(await runFocus(runtime(), now, fetcher)).toMatchObject({ result: "error", error: "WEEKLY_FOCUS_PULSE_FAILED" });
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
    expect((await loadFocus(env.DB)).revision).toBe(0);
  });
  it("isolates an invalid ticker at adequate coverage", async () => {
    const data = payload(); data.leadership.stocks[0].leaderScore = NaN;
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(data)).mockResolvedValueOnce(Response.json({ ok: true }));
    expect(await runFocus(runtime(), now, fetcher)).toMatchObject({ successful: 9, failed: 1, delivery: "delivered" });
    expect((await loadFocus(env.DB)).snapshot!.leaders).not.toContain("NET");
  });
  it("retains committed state after Telegram failure and does not replay", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(payload())).mockRejectedValue(new Error("fixture-secret"));
    expect(await runFocus(runtime(), now, fetcher)).toMatchObject({ delivery: "failed_or_unknown" });
    expect((await loadFocus(env.DB)).revision).toBe(1);
    expect(await runFocus(runtime(), now, fetcher)).toMatchObject({ result: "already_committed", delivery: "failed" });
    expect(fetcher).toHaveBeenCalledTimes(2);
    const record = await env.DB.prepare("SELECT delivery_json FROM weekly_focus_outbox").first<{ delivery_json: string }>();
    expect(record!.delivery_json).not.toContain("fixture-secret");
  });
  it("recovers a committed pending message without refetching or reevaluating", async () => {
    const next = evaluateFocus(parsePulseFocusInput(payload(), "2026-09-18"));
    await commitFocus(env.DB, await loadFocus(env.DB), next, renderFocus(next), now.toISOString());
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true }));
    expect(await runFocus(runtime(), now, fetcher)).toMatchObject({ delivery: "delivered" });
    expect(fetcher).toHaveBeenCalledTimes(1); expect((await loadFocus(env.DB)).revision).toBe(1);
  });
  it("keeps inspection private and validates history bounds", async () => {
    const base = "https://scanner.example/api/scanner/weekly-focus";
    expect((await worker.fetch(new Request(base), runtime())).status).toBe(401);
    const get = (path: string) => worker.fetch(new Request(base + path, { headers: { authorization: `Bearer ${env.API_TOKEN}` } }), runtime());
    expect((await get("")).status).toBe(200); expect((await get("/status")).status).toBe(200);
    expect((await get("/history?limit=101")).status).toBe(400);
    expect((await get("/history?limit=5")).status).toBe(200);
  });
  it("rejects malformed configuration before execution", () => {
    for (const config of ["[]", "{", '{"leaders":11}', '{"unknown":2}', '{"keep":90}']) {
      expect(() => focusConfig({ ...runtime(), WEEKLY_FOCUS_CONFIG: config })).toThrow();
    }
  });
  it("requires authentication and confirmation for a run without bypassing enablement", async () => {
    const url = "https://scanner.example/api/scanner/weekly-focus/run";
    expect((await worker.fetch(new Request(url, { method: "POST" }), runtime())).status).toBe(401);
    const headers = { authorization: `Bearer ${env.API_TOKEN}` };
    expect((await worker.fetch(new Request(url, { method: "POST", headers }), runtime())).status).toBe(400);
    const response = await worker.fetch(new Request(url, { method: "POST", headers: { ...headers, "x-market-scanner": "confirm" } }),
      { ...runtime(), WEEKLY_FOCUS_ENABLED: "false" });
    expect(await response.json()).toEqual({ result: "disabled" });
  });
  it("does not send or advance state when atomic persistence fails", async () => {
    const broken = new Proxy(env.DB, { get(target, key) {
      if (key === "batch") return async () => { throw new Error("fixture storage failure"); };
      const value = Reflect.get(target, key); return typeof value === "function" ? value.bind(target) : value;
    } });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(payload()));
    expect(await runFocus({ ...runtime(), DB: broken }, now, fetcher)).toMatchObject({ result: "error", error: "WEEKLY_FOCUS_COMMIT_FAILED" });
    expect(fetcher).toHaveBeenCalledTimes(1); expect((await loadFocus(env.DB)).revision).toBe(0);
  });
  it("retries unavailable source inside the window without consuming the daily transition", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
      .mockResolvedValueOnce(Response.json(payload())).mockResolvedValueOnce(Response.json({ ok: true }));
    expect(await runFocus(runtime(), now, fetcher)).toMatchObject({ result: "error" });
    expect(await runFocus(runtime(), new Date("2026-09-18T20:36:00Z"), fetcher)).toMatchObject({ delivery: "delivered" });
    expect((await loadFocus(env.DB)).revision).toBe(1);
  });
  it("supports both private Sites and application auth without exposing credentials", async () => {
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (String(url).includes("pulse.example")) {
        expect(new Headers(init?.headers).get("OAI-Sites-Authorization")).toBe("Bearer fixture-sites-token");
        expect(new Headers(init?.headers).get("authorization")).toBe("Bearer fixture-pulse-secret");
        return Response.json(payload());
      }
      return Response.json({ ok: true });
    });
    await runFocus({ ...runtime(), PULSE_SITES_AUTHORIZATION: "fixture-sites-token" }, now, fetcher);
    const runs = await env.DB.prepare("SELECT summary_json FROM weekly_focus_runs").all();
    expect(JSON.stringify(runs.results)).not.toContain("fixture-sites-token");
  });
});
