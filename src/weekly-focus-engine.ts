import type { FocusInput, PulseFocusInput } from "./weekly-focus-pulse";

export const FOCUS_DEFAULTS = {
  leaders: 10, actionable: 5, emerging: 5,
  enter: 75, keep: 70, dropDays: 2, persistentDays: 5,
  fastScore: 7, fastRank: 5, emergingMinimum: 60,
  extension: 60, setupMinimum: 70, invalidTrendMaximum: 30,
};
export type FocusConfig = typeof FOCUS_DEFAULTS;
export interface FocusRow extends FocusInput {
  rank: number | null;
  previousScore: number | null;
  previousRank: number | null;
  scoreChange: number | null;
  rankChange: number | null;
  inFocus: boolean;
  stale: boolean;
  daysInFocus: number;
  belowThresholdDays: number;
  firstSeenAt: string;
  lastSeenAt: string;
  reasons: string[];
}
export interface FocusSnapshot {
  version: 1;
  asOf: string;
  universeKey: string;
  taxonomyVersion: string;
  coverage: number;
  config: FocusConfig;
  rows: FocusRow[];
  leaders: string[];
  actionable: string[];
  emerging: string[];
  added: string[];
  dropped: string[];
  fastRisers: string[];
}
const alphabetical = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

/** Pure transition over validated PULSE inputs; persistence must also enforce date-key uniqueness. */
export function evaluateFocus(input: PulseFocusInput, previous?: FocusSnapshot,
  overrides: Partial<FocusConfig> = {}): FocusSnapshot {
  const config = { ...FOCUS_DEFAULTS, ...overrides };
  for (const [key, value] of Object.entries(config)) {
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < 1 || value > 100) {
      throw new Error(`Invalid Focus setting: ${key}`);
    }
  }
  if (config.keep > config.enter) throw new Error("KEEP cannot exceed ENTER");
  if (previous) {
    if (previous.version !== 1 || previous.universeKey !== input.universeKey ||
        previous.taxonomyVersion !== input.taxonomyVersion) throw new Error("Focus universe/schema changed; explicit rebaseline required");
    if (input.asOf < previous.asOf) throw new Error("Focus cannot process an older session");
    if (input.asOf === previous.asOf) return structuredClone(previous);
    if (previous.leaders.length > config.leaders) throw new Error("Reducing Focus capacity requires explicit rebaseline");
  }
  if (!input.stocks.length) throw new Error("Focus universe is empty");
  const old = new Map(previous?.rows.map(row => [row.symbol, row]) ?? []);
  const rankComparable = !!previous && input.stocks.length === previous.rows.filter(row => !row.stale).length &&
    input.stocks.every(stock => old.has(stock.symbol) && !old.get(stock.symbol)!.stale);
  const sorted = [...input.stocks].sort((a, b) => b.score - a.score || alphabetical(a.symbol, b.symbol));
  if (new Set(sorted.map(row => row.symbol)).size !== sorted.length) throw new Error("Duplicate Focus symbols");
  const rows: FocusRow[] = sorted.map((stock, index) => {
    const prior = old.get(stock.symbol);
    const comparable = prior && !prior.stale;
    const below = stock.score < config.keep ? (prior?.belowThresholdDays ?? 0) + 1 : 0;
    const invalid = stock.weakening && !stock.above50 && !stock.above200 &&
      stock.components.trendQuality <= config.invalidTrendMaximum;
    const retained = !!prior?.inFocus && below < config.dropDays && !invalid;
    const row: FocusRow = { ...structuredClone(stock), rank: index + 1,
      previousScore: comparable ? prior.score : null, previousRank: comparable ? prior.rank : null,
      scoreChange: comparable ? stock.score - prior.score : null,
      rankChange: comparable && rankComparable && prior.rank !== null ? prior.rank - index - 1 : null,
      inFocus: retained, stale: false, daysInFocus: retained ? prior!.daysInFocus + 1 : 0,
      belowThresholdDays: below, firstSeenAt: prior?.firstSeenAt ?? input.asOf,
      lastSeenAt: input.asOf, reasons: [] };
    if (invalid) row.reasons.push("INVALIDATED");
    if (stock.extension >= config.extension) row.reasons.push("EXTENDED");
    if (stock.weakening || (row.scoreChange !== null && row.scoreChange < 0) || below > 0) row.reasons.push("DETERIORATING");
    if ((row.scoreChange !== null && row.scoreChange >= config.fastScore) ||
        (row.rankChange !== null && row.rankChange >= config.fastRank && (row.scoreChange ?? 0) > 0)) row.reasons.push("FAST_RISER");
    return row;
  });
  const observed = new Set(rows.map(row => row.symbol));
  // Missing observations reserve membership but cannot create actionable signals or streak days.
  for (const prior of old.values()) if (prior.inFocus && !observed.has(prior.symbol)) {
    rows.push({ ...structuredClone(prior), stale: true, rank: null, previousRank: null,
      previousScore: null, scoreChange: null, rankChange: null, belowThresholdDays: 0,
      reasons: ["MISSING_DATA"] });
  }
  let available = config.leaders - rows.filter(row => row.inFocus).length;
  for (const row of rows) {
    if (available > 0 && !row.inFocus && !row.stale && row.score >= config.enter && !row.reasons.includes("INVALIDATED")) {
      row.inFocus = true; row.daysInFocus = 1; row.reasons.push("NEW_LEADER"); available--;
    }
    if (!row.stale && row.inFocus && row.daysInFocus >= config.persistentDays) row.reasons.push("PERSISTENT_LEADER");
  }
  const actionable = rows.filter(row => !row.stale && row.score >= config.keep &&
    !row.weakening && !row.reasons.includes("INVALIDATED") && row.extension < config.extension &&
    row.setupQuality >= config.setupMinimum && row.constructive21 !== "NONE").slice(0, config.actionable);
  const emerging = rows.filter(row => !row.stale && !row.inFocus && row.score >= config.emergingMinimum &&
    !row.weakening && !row.reasons.includes("INVALIDATED") && row.improving &&
    row.reasons.includes("FAST_RISER")).slice(0, config.emerging);
  actionable.forEach(row => row.reasons.push("ACTIONABLE"));
  emerging.forEach(row => row.reasons.push("EMERGING"));
  return { version: 1, asOf: input.asOf, universeKey: input.universeKey, taxonomyVersion: input.taxonomyVersion, coverage: input.coverage,
    config, rows, leaders: rows.filter(row => row.inFocus).map(row => row.symbol),
    actionable: actionable.map(row => row.symbol), emerging: emerging.map(row => row.symbol),
    added: rows.filter(row => row.inFocus && !old.get(row.symbol)?.inFocus).map(row => row.symbol),
    dropped: rows.filter(row => !row.inFocus && old.get(row.symbol)?.inFocus).map(row => row.symbol),
    fastRisers: rows.filter(row => row.reasons.includes("FAST_RISER")).map(row => row.symbol) };
}
