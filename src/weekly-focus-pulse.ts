/** Consumer contract audited against PULSE e2f0433; no leadership calculations here. */
export const PULSE_INPUT_POLICY = {
  minimumCoverage: 90,
  timeoutMs: 90_000,
  maximumBytes: 8_000_000,
} as const;

export interface FocusInput {
  symbol: string;
  primaryTheme: string;
  score: number;
  components: { rsPercentile: number; trendQuality: number; structureQuality: number; liquidity: number };
  extension: number;
  setupQuality: number;
  constructive21: "CONFIRMED" | "FORMING" | "NONE";
  rsMomentum: number;
  improving: boolean;
  weakening: boolean;
  above21: boolean;
  above50: boolean;
  above200: boolean;
  dist21: number;
  relativeVolume: number;
}

export interface PulseFocusInput {
  asOf: string;
  universeKey: string;
  taxonomyVersion: string;
  stocks: FocusInput[];
  rejected: Array<{ index: number; reason: string }>;
  received: number;
  coverage: number;
  sourceCoverage: number;
}

type Row = Record<string, unknown>;
const record = (value: unknown): Row =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const score = (value: unknown): value is number => finite(value) && value >= 0 && value <= 100;
const symbolValid = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Z0-9][A-Z0-9.\-]{0,15}$/.test(value);
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0;

/** The caller supplies the expected CLOSED market session, never a date taken from the payload. */
export function parsePulseFocusInput(
  input: unknown,
  expectedSession: string,
  minimumCoverage: number = PULSE_INPUT_POLICY.minimumCoverage,
): PulseFocusInput {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expectedSession) ||
      !Number.isFinite(Date.parse(expectedSession)) ||
      new Date(expectedSession).toISOString().slice(0, 10) !== expectedSession) {
    throw new Error("Invalid expected market session");
  }
  if (!finite(minimumCoverage) || minimumCoverage < 90 || minimumCoverage > 100) {
    throw new Error("PULSE minimum coverage must be between 90 and 100");
  }
  const payload = record(input), leadership = record(payload.leadership);
  const quality = record(payload.dataQuality), session = record(payload.screenerSession);
  if (leadership.version !== 1 || leadership.status !== "EOD" || leadership.asOf !== expectedSession ||
      session.state !== "CLOSED" || session.confirmedThrough !== expectedSession ||
      !text(leadership.universeKey) || !text(leadership.taxonomyVersion)) {
    throw new Error("PULSE requires a version-1 closed snapshot for the expected session");
  }
  if (!["HEALTHY", "PARTIAL"].includes(String(quality.status)) || quality.isFallback !== false ||
      !score(quality.coverageRate) || quality.coverageRate < minimumCoverage ||
      !Array.isArray(quality.criticalMissing) || quality.criticalMissing.length > 0) {
    throw new Error("PULSE snapshot coverage is insufficient or fallback");
  }
  if (!Array.isArray(leadership.stocks) || !leadership.stocks.length || !Array.isArray(payload.stocks)) {
    throw new Error("PULSE stock universe is empty or missing");
  }
  const quotes = new Map<string, Row>();
  for (const raw of payload.stocks) {
    const quote = record(raw);
    if (!symbolValid(quote.t)) continue;
    if (quotes.has(quote.t)) throw new Error("PULSE contains duplicate quote symbols");
    quotes.set(quote.t, quote);
  }
  const seen = new Set<string>(), stocks: FocusInput[] = [];
  const rejected: PulseFocusInput["rejected"] = [];
  for (const [index, raw] of leadership.stocks.entries()) {
    const row = record(raw);
    if (!symbolValid(row.symbol)) {
      rejected.push({ index, reason: "INVALID_SYMBOL" });
      continue;
    }
    if (seen.has(row.symbol)) throw new Error("PULSE contains duplicate leadership symbols");
    seen.add(row.symbol);
    const quote = quotes.get(row.symbol);
    if (!quote || quote.confirmedThrough !== expectedSession || quote.signalIsDeveloping !== false) {
      rejected.push({ index, reason: "UNCONFIRMED_SESSION" });
      continue;
    }
    const scoreFields = ["leaderScore", "rsPercentile", "trendQuality", "structureQuality", "liquidity",
      "extension", "setupQuality", "rsMomentum"];
    const booleanFields = ["improving", "weakening", "above21", "above50", "above200"];
    if (!scoreFields.every(key => score(row[key])) ||
        !booleanFields.every(key => typeof row[key] === "boolean") ||
        !finite(row.dist21) || !finite(row.relativeVolume) || row.relativeVolume < 0 ||
        !text(row.primaryTheme) || !["CONFIRMED", "FORMING", "NONE"].includes(String(row.constructive21))) {
      rejected.push({ index, reason: "INVALID_METRICS" });
      continue;
    }
    // Validation above makes this projection safe; never clamp or invent missing observations.
    stocks.push({
      symbol: row.symbol, primaryTheme: row.primaryTheme as string, score: row.leaderScore as number,
      components: { rsPercentile: row.rsPercentile as number, trendQuality: row.trendQuality as number,
        structureQuality: row.structureQuality as number, liquidity: row.liquidity as number },
      extension: row.extension as number, setupQuality: row.setupQuality as number,
      constructive21: row.constructive21 as FocusInput["constructive21"], rsMomentum: row.rsMomentum as number,
      improving: row.improving as boolean, weakening: row.weakening as boolean,
      above21: row.above21 as boolean, above50: row.above50 as boolean, above200: row.above200 as boolean,
      dist21: row.dist21 as number, relativeVolume: row.relativeVolume as number,
    });
  }
  // Use both arrays: omission of leadership rows must not artificially improve coverage.
  const received = Math.max(leadership.stocks.length, payload.stocks.length);
  // Conservative combined coverage: do not accept 90% source coverage followed by
  // another 10% loss during validation as though the final coverage were still 90%.
  const coverage = stocks.length / received * quality.coverageRate;
  if (!stocks.length || coverage < minimumCoverage) throw new Error("PULSE valid ticker coverage is insufficient");
  stocks.sort((a, b) => a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0);
  return { asOf: expectedSession, universeKey: leadership.universeKey,
    taxonomyVersion: leadership.taxonomyVersion, stocks, rejected, received, coverage,
    sourceCoverage: quality.coverageRate };
}

export class PulseRequestError extends Error {}

export async function fetchPulseFocusInput(
  config: { url: string; token?: string; sitesAuthorization?: string },
  expectedSession: string,
  fetcher: typeof fetch = fetch,
): Promise<PulseFocusInput> {
  let url: URL;
  try { url = new URL(config.url); } catch { throw new Error("Invalid PULSE endpoint configuration"); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
      !((url.pathname === "/api/briefing" && config.token?.trim()) ||
        (url.pathname === "/api/market" && url.hostname.endsWith(".chatgpt.site") && config.sitesAuthorization?.trim()))) {
    throw new Error("PULSE requires an authenticated supported HTTPS endpoint");
  }
  let payload: unknown;
  let phase = "request";
  try {
    const response = await fetcher(url.toString(), {
      headers: { ...(config.token ? { authorization: `Bearer ${config.token}` } : {}), accept: "application/json",
        ...(config.sitesAuthorization ? { "OAI-Sites-Authorization": `Bearer ${config.sitesAuthorization}` } : {}) },
      redirect: "manual", signal: AbortSignal.timeout(PULSE_INPUT_POLICY.timeoutMs),
    });
    if (!response.ok) {
      const reader = response.body?.getReader();
      let code = "";
      if (reader) {
        try {
          const chunk = await reader.read();
          const excerpt = new TextDecoder().decode(chunk.value?.slice(0, 2048));
          code = excerpt.match(/(?:error code:|Error)\s*(\d{4})\b/i)?.[1] ?? "";
        } finally { await reader.cancel(); }
      }
      throw new PulseRequestError(`PULSE HTTP ${response.status}${code ? `; provider code ${code}` : ""}`);
    }
    if (!response.headers.get("content-type")?.includes("application/json") || !response.body) {
      throw new PulseRequestError("PULSE returned a non-JSON response");
    }
    phase = "body";
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let raw = "", bytes = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > PULSE_INPUT_POLICY.maximumBytes) throw new Error("Response too large");
        raw += decoder.decode(chunk.value, { stream: true });
      }
      raw += decoder.decode();
    } finally { await reader.cancel(); }
    phase = "json";
    payload = JSON.parse(raw);
  } catch (error) {
    if (error instanceof PulseRequestError) throw error;
    const message = error instanceof Error ? error.message : "";
    const providerCode = message.match(/\b(10\d\d|11\d\d)\b/)?.[1];
    if (providerCode) throw new PulseRequestError(`PULSE transport provider code ${providerCode}`);
    if (/header/i.test(message)) throw new PulseRequestError("PULSE transport rejected request headers");
    if (/worker|cross.account/i.test(message)) throw new PulseRequestError("PULSE transport rejected Worker-to-Worker request");
    // Never propagate provider bodies, URLs, tokens or transport exceptions to logs/API responses.
    const kind = error instanceof Error && ["Error", "TypeError", "AbortError", "TimeoutError", "SyntaxError"].includes(error.name) ? error.name : "Error";
    throw new PulseRequestError(`PULSE ${phase} failed (${kind})`);
  }
  return parsePulseFocusInput(payload, expectedSession);
}

