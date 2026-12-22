import { describe, it, expect } from "vitest";
import { evaluateFocus } from "../src/weekly-focus-engine";
import type { FocusInput, PulseFocusInput } from "../src/weekly-focus-pulse";
const stock = (symbol: string, score: number, patch: Partial<FocusInput> = {}): FocusInput => ({
  symbol, score, primaryTheme: "Technology", components: { rsPercentile: 90, trendQuality: 85, structureQuality: 80, liquidity: 90 },
  extension: 20, setupQuality: 85, constructive21: "FORMING", rsMomentum: 60, improving: true,
  weakening: false, above21: true, above50: true, above200: true, dist21: 3, relativeVolume: 1.2, ...patch,
});
const input = (day: number, stocks: FocusInput[]): PulseFocusInput => ({ asOf: `2026-09-${day}`, stocks,
  universeKey: "fixture", taxonomyVersion: "v1", rejected: [], received: stocks.length, coverage: 100, sourceCoverage: 100 });
describe("Weekly Focus transitions", () => {
  it("uses canonical scores, deterministic ties and configured capacity", () => {
    const stocks = [stock("NET", 85), stock("MU", 85), stock("CRWD", 74)];
    const result = evaluateFocus(input(14, stocks), undefined, { leaders: 1 });
    expect(result.leaders).toEqual(["MU"]);
    expect(evaluateFocus(input(14, stocks.reverse()), undefined, { leaders: 1 })).toEqual(result);
    expect(result.rows[0].score).toBe(85);
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });
  it("enters at 75, keeps at 70 and drops after two low observations", () => {
    const first = evaluateFocus(input(14, [stock("NET", 75)]));
    const keep = evaluateFocus(input(15, [stock("NET", 70)]), first);
    const low = evaluateFocus(input(16, [stock("NET", 69)]), keep);
    const drop = evaluateFocus(input(17, [stock("NET", 68)]), low);
    expect(first.added).toEqual(["NET"]); expect(keep.leaders).toEqual(["NET"]);
    expect(low.leaders).toEqual(["NET"]); expect(drop.dropped).toEqual(["NET"]);
    expect(drop.leaders).toEqual([]);
  });
  it("resets low streak on recovery and preserves incumbents against rank churn", () => {
    let state = evaluateFocus(input(14, [stock("NET", 80), stock("MU", 79)]), undefined, { leaders: 1 });
    state = evaluateFocus(input(15, [stock("NET", 69), stock("MU", 95)]), state, { leaders: 1 });
    state = evaluateFocus(input(16, [stock("NET", 70), stock("MU", 96)]), state, { leaders: 1 });
    expect(state.leaders).toEqual(["NET"]); expect(state.rows.find(s => s.symbol === "NET")?.belowThresholdDays).toBe(0);
  });
  it("holds missing members without signaling or advancing counters", () => {
    let state = evaluateFocus(input(14, [stock("NET", 80), stock("MU", 65)]));
    state = evaluateFocus(input(15, [stock("NET", 69), stock("MU", 65)]), state);
    const missing = evaluateFocus(input(16, [stock("MU", 66)]), state);
    const row = missing.rows.find(s => s.symbol === "NET")!;
    expect(row).toMatchObject({ stale: true, daysInFocus: 2, belowThresholdDays: 0, rank: null, reasons: ["MISSING_DATA"] });
    expect(missing.actionable).not.toContain("NET"); expect(missing.dropped).toEqual([]);
    const recovered = evaluateFocus(input(17, [stock("NET", 69), stock("MU", 66)]), missing);
    expect(recovered.leaders).toContain("NET");
    expect(recovered.rows.find(s => s.symbol === "NET")?.scoreChange).toBeNull();
  });
  it("invalidates immediately on combined severe structural deterioration", () => {
    const first = evaluateFocus(input(14, [stock("NET", 85)]));
    const next = evaluateFocus(input(15, [stock("NET", 80, { weakening: true, above50: false, above200: false,
      components: { rsPercentile: 90, trendQuality: 30, structureQuality: 10, liquidity: 90 } })]), first);
    expect(next.dropped).toEqual(["NET"]); expect(next.actionable).toEqual([]);
  });
  it("keeps extended leadership separate from entry", () => {
    const result = evaluateFocus(input(14, [stock("NET", 90, { extension: 60 }), stock("MU", 85)]));
    expect(result.leaders).toEqual(["NET", "MU"]); expect(result.actionable).toEqual(["MU"]);
    expect(result.rows[0].reasons).toContain("EXTENDED");
  });
  it("detects emerging fast risers and deteriorating leaders", () => {
    const first = evaluateFocus(input(14, [stock("NET", 90), stock("MU", 61)]));
    const next = evaluateFocus(input(15, [stock("NET", 89), stock("MU", 68)]), first);
    expect(next.emerging).toEqual(["MU"]); expect(next.fastRisers).toEqual(["MU"]);
    expect(next.rows[0].reasons).toContain("DETERIORATING");
    expect(next.rows[1]).toMatchObject({ previousScore: 61, scoreChange: 7 });
  });
  it("tracks persistence and does not double count a duplicate day", () => {
    let state = evaluateFocus(input(14, [stock("NET", 90)]));
    for (let day = 15; day <= 18; day++) state = evaluateFocus(input(day, [stock("NET", 90)]), state);
    expect(state.rows[0].reasons).toContain("PERSISTENT_LEADER");
    expect(state.rows[0].daysInFocus).toBe(5);
    expect(evaluateFocus(input(18, [stock("NET", 20)]), state)).toEqual(state);
    expect(evaluateFocus(input(21, [stock("NET", 90)]), state).rows[0].daysInFocus).toBe(6);
  });
  it("rejects empty universe, duplicates, rollback and incompatible history/config", () => {
    const source = input(14, [stock("NET", 90)]), state = evaluateFocus(source);
    expect(() => evaluateFocus(input(15, []), state)).toThrow();
    expect(() => evaluateFocus(input(15, [stock("NET", 90), stock("NET", 89)]), state)).toThrow();
    expect(() => evaluateFocus(input(13, source.stocks), state)).toThrow();
    expect(() => evaluateFocus({ ...source, universeKey: "changed" }, state)).toThrow();
    expect(() => evaluateFocus(source, undefined, { keep: 90 })).toThrow();
    expect(() => evaluateFocus(source, undefined, { leaders: NaN })).toThrow();
  });
  it("does not interpret missing peers as a rank improvement", () => {
    const previous = evaluateFocus(input(14, [stock("NET", 90), stock("MU", 70)]));
    const next = evaluateFocus(input(15, [stock("MU", 71)]), previous, { fastRank: 1 });
    expect(next.rows.find(row => row.symbol === "MU")?.rankChange).toBeNull();
    expect(next.fastRisers).not.toContain("MU");
  });
  it("supports rank-based fast risers without replacing the canonical score", () => {
    const previous = evaluateFocus(input(14, [stock("NET", 80), stock("MU", 79)]));
    const next = evaluateFocus(input(15, [stock("NET", 80), stock("MU", 81)]), previous, { fastRank: 1 });
    expect(next.fastRisers).toContain("MU");
    expect(next.rows[0]).toMatchObject({ score: 81, scoreChange: 2, rankChange: 1 });
  });
});
