import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { evaluateFocus } from "../src/weekly-focus-engine";
import { claimFocusDelivery, commitFocus, finishFocusDelivery, focusHistory, loadFocus } from "../src/weekly-focus-storage";
const snapshot = (date = "2026-09-18") => evaluateFocus({ asOf: date, universeKey: "test", taxonomyVersion: "v1",
  received: 1, coverage: 100, sourceCoverage: 100, rejected: [], stocks: [{ symbol: "NET", score: 85,
    primaryTheme: "Cyber", components: { rsPercentile: 90, trendQuality: 80, structureQuality: 80, liquidity: 95 },
    extension: 20, setupQuality: 85, constructive21: "FORMING", rsMomentum: 60, improving: true,
    weakening: false, above21: true, above50: true, above200: true, dist21: 3, relativeVolume: 1.2 }] });
const now = "2026-09-18T20:30:00Z";
beforeEach(async () => { await env.DB.batch([
  env.DB.prepare("DELETE FROM weekly_focus_outbox"), env.DB.prepare("DELETE FROM weekly_focus_history"),
  env.DB.prepare("UPDATE weekly_focus_state SET revision=0,session_date=NULL,commit_token='' WHERE id=1"),
]); });
describe("Weekly Focus D1 transactions", () => {
  it("persists state, history and pending message together without changing scanner state", async () => {
    const before = await env.DB.prepare("SELECT * FROM scanner_state").first();
    const next = snapshot(); await commitFocus(env.DB, await loadFocus(env.DB), next, "Weekly Focus", now);
    expect(await loadFocus(env.DB)).toEqual({ revision: 1, snapshot: next });
    expect(await focusHistory(env.DB)).toEqual([next]);
    expect(await env.DB.prepare("SELECT status FROM weekly_focus_outbox").first()).toEqual({ status: "pending" });
    expect(await env.DB.prepare("SELECT * FROM scanner_state").first()).toEqual(before);
  });
  it("allows only one concurrent writer and no duplicate transition or message", async () => {
    const state = await loadFocus(env.DB);
    const results = await Promise.allSettled([commitFocus(env.DB, state, snapshot(), "A", now),
      commitFocus(env.DB, state, snapshot(), "B", now)]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect((await loadFocus(env.DB)).revision).toBe(1);
    expect(await focusHistory(env.DB)).toHaveLength(1);
    await expect(commitFocus(env.DB, await loadFocus(env.DB), snapshot(), "C", now)).rejects.toThrow();
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM weekly_focus_outbox").first<{ n: number }>())?.n).toBe(1);
  });
  it("rolls back state when a later statement fails", async () => {
    await env.DB.prepare("INSERT INTO weekly_focus_history VALUES (?,?,?)")
      .bind("2026-09-18", JSON.stringify(snapshot()), now).run();
    await expect(commitFocus(env.DB, await loadFocus(env.DB), snapshot(), "A", now)).rejects.toThrow();
    expect(await loadFocus(env.DB)).toEqual({ revision: 0, snapshot: null });
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM weekly_focus_outbox").first<{ n: number }>())?.n).toBe(0);
  });
  it("rejects older dates and returns bounded newest-first history", async () => {
    await commitFocus(env.DB, await loadFocus(env.DB), snapshot(), "A", now);
    await commitFocus(env.DB, await loadFocus(env.DB), snapshot("2026-09-21"), "B", now);
    expect((await focusHistory(env.DB, 1))[0].asOf).toBe("2026-09-21");
    await expect(commitFocus(env.DB, await loadFocus(env.DB), snapshot("2026-09-17"), "C", now)).rejects.toThrow();
    await expect(focusHistory(env.DB, 101)).rejects.toThrow();
  });
  it("claims once, guards ownership and never retries failed delivery", async () => {
    await commitFocus(env.DB, await loadFocus(env.DB), snapshot(), "A", now);
    const claims = await Promise.all([claimFocusDelivery(env.DB, "2026-09-18", now), claimFocusDelivery(env.DB, "2026-09-18", now)]);
    const claim = claims.find(Boolean)!; expect(claims.filter(Boolean)).toHaveLength(1);
    const result = { ok: false, attempts: 3, latencyMs: 10, error: "fixture failure" };
    await expect(finishFocusDelivery(env.DB, "2026-09-18", "wrong", result)).rejects.toThrow();
    await finishFocusDelivery(env.DB, "2026-09-18", claim.token, result);
    expect(await claimFocusDelivery(env.DB, "2026-09-18", now)).toBeNull();
    expect((await loadFocus(env.DB)).snapshot).toEqual(snapshot());
  });
  it("does not reclaim an ambiguous sending message after a crash", async () => {
    await commitFocus(env.DB, await loadFocus(env.DB), snapshot(), "A", now);
    await claimFocusDelivery(env.DB, "2026-09-18", now);
    expect(await claimFocusDelivery(env.DB, "2026-09-18", "2026-09-21T21:00:00Z")).toBeNull();
  });
  it("records successful delivery without allowing replay", async () => {
    await commitFocus(env.DB, await loadFocus(env.DB), snapshot(), "A", now);
    const claim = (await claimFocusDelivery(env.DB, "2026-09-18", now))!;
    await finishFocusDelivery(env.DB, "2026-09-18", claim.token, { ok: true, attempts: 1, latencyMs: 10, error: "" });
    expect(await env.DB.prepare("SELECT status FROM weekly_focus_outbox").first()).toEqual({ status: "delivered" });
    expect(await claimFocusDelivery(env.DB, "2026-09-18", now)).toBeNull();
  });
});
