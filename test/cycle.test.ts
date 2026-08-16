import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fetchStart, runCycle } from "../src/cycle";
import { emptyRuntimeState, processClosedBars } from "../src/engine";
import { commitState, loadState } from "../src/storage";
import type { Bar, Env, ScannerSetup } from "../src/types";

const runtimeEnv = env as unknown as Env;

function bars(closes: number[], day: number, startIndex = 0): Bar[] {
  return closes.map((close, index) => ({
    symbol: "NVDA",
    ts: new Date(Date.UTC(2026, 7, day, 13, 30 + (startIndex + index) * 5)).toISOString(),
    open: close - 0.05,
    high: close,
    low: close - 0.05,
    close,
    volume: 1000,
  }));
}

function setupWithState(state: ScannerSetup["state"]): ScannerSetup {
  return {
    id: 1,
    symbol: "NVDA",
    enabled: true,
    signalPeriod: 10,
    confirmationWindowBars: 6,
    note: "EMA21 Pullback",
    createdAt: "2026-08-13T13:00:00Z",
    state,
  };
}

async function resetDatabase(): Promise<void> {
  await runtimeEnv.DB.batch([
    runtimeEnv.DB.prepare("DELETE FROM scanner_deadletter"),
    runtimeEnv.DB.prepare("DELETE FROM scanner_events"),
    runtimeEnv.DB
      .prepare(
        `UPDATE scanner_state SET revision = 0, commit_token = '', updated_at = ?,
         state_json = ? WHERE id = 1`,
      )
      .bind(
        "1970-01-01T00:00:00.000Z",
        '{"schemaVersion":1,"nextSetupId":1,"setups":[],"lastCycle":null}',
      ),
  ]);
}

describe("cycle freshness guards", () => {
  beforeEach(resetDatabase);

  it("caps incremental fetches at the configured lookback floor", () => {
    const candidate = setupWithState(emptyRuntimeState());
    candidate.state.indicator.initialized = true;
    candidate.state.indicator.lastBarTs = "2026-07-01T13:30:00Z";
    const now = new Date("2026-08-14T13:36:00Z");

    expect(fetchStart([candidate], now, 7).toISOString()).toBe(
      "2026-08-07T13:36:00.000Z",
    );
  });

  it("advances an overnight gap without creating historical Telegram events", async () => {
    const primed = processClosedBars(
      setupWithState(emptyRuntimeState()),
      bars(Array(60).fill(100), 13),
      new Date("2026-08-13T18:30:00Z"),
    ).setup;
    const delayedBars = bars([99, 99, 99, 99.2, 99.4, 99.6, 99.8, 100, 100.2], 13, 60);
    const currentBar = bars([100, 100.2], 14, 0);
    const fetched = [...delayedBars, ...currentBar];
    const alpacaBars = fetched.map((bar) => ({
      t: bar.ts,
      o: bar.open,
      h: bar.high,
      l: bar.low,
      c: bar.close,
      v: bar.volume,
    }));

    const loaded = await loadState(runtimeEnv.DB);
    loaded.document.setups = [primed];
    loaded.document.nextSetupId = 2;
    await commitState(runtimeEnv.DB, loaded.row, loaded.document);

    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({ bars: { NVDA: alpacaBars }, next_page_token: null }),
    );
    vi.stubGlobal("fetch", fetcher);
    try {
      const result = await runCycle(runtimeEnv, new Date("2026-08-14T13:41:00Z"));
      const state = await loadState(runtimeEnv.DB);
      const events = await runtimeEnv.DB
        .prepare("SELECT id FROM scanner_events")
        .all<{ id: number }>();

      expect(result.result).toBe("ok");
      expect(result.barsFetched).toBeGreaterThan(0);
      expect(result.barsProcessed).toBeGreaterThan(0);
      expect(result.earlySignals).toBe(0);
      expect(result.confirmedSignals).toBe(0);
      expect(events.results).toEqual([]);
      expect(state.document.setups[0].state.indicator.lastBarTs).toBe(currentBar[1].ts);
      expect(state.document.setups[0].state.phase).toBe("waiting_macd");
      expect(fetcher).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
