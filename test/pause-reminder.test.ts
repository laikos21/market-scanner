import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runCycle } from "../src/cycle";
import { addSetup, pauseAllSetups, resumeAllSetups } from "../src/setups";
import { commitState, loadState } from "../src/storage";

const PAUSED_AT = new Date("2026-10-13T16:10:26.433Z");
const telegram = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
  Response.json({ ok: true, result: { message_id: 1 } }));

async function reminders(): Promise<string[]> {
  const rows = await env.DB.prepare(
    "SELECT message FROM scanner_events WHERE kind = 'system' ORDER BY id",
  ).all<{ message: string }>();
  return rows.results.map((row) => row.message);
}

describe("daily global pause reminder", () => {
  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM scanner_deadletter"),
      env.DB.prepare("DELETE FROM scanner_events"),
      env.DB.prepare(
        `UPDATE scanner_state SET revision = 0, commit_token = '', state_json = ? WHERE id = 1`,
      ).bind('{"schemaVersion":1,"nextSetupId":1,"setups":[],"lastCycle":null}'),
    ]);
    telegram.mockClear();
    vi.stubGlobal("fetch", telegram);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sends one line per session, only from the day after the pause", async () => {
    await addSetup(env, { symbol: "AI" });
    await pauseAllSetups(env, PAUSED_AT);

    await runCycle(env, new Date("2026-10-13T16:16:00Z"));
    expect(telegram).not.toHaveBeenCalled();

    await runCycle(env, new Date("2026-10-14T13:36:00Z"));
    await runCycle(env, new Date("2026-10-14T13:41:00Z"));
    expect(telegram).toHaveBeenCalledTimes(1);

    await runCycle(env, new Date("2026-10-15T13:36:00Z"));
    expect(telegram).toHaveBeenCalledTimes(2);
    const messages = await reminders();
    expect(messages).toHaveLength(2);
    expect(messages[0]).toBe(
      '⏸️ Alertas 620 en pausa desde el 13/10 13:10. Para reactivarlas: panel → "Reanudar todas".',
    );
  });

  it("stays silent outside the scanner window", async () => {
    await addSetup(env, { symbol: "AI" });
    await pauseAllSetups(env, PAUSED_AT);
    await runCycle(env, new Date("2026-10-14T22:00:00Z"), true);
    await runCycle(env, new Date("2026-10-17T15:00:00Z"), true);
    expect(telegram).not.toHaveBeenCalled();
  });

  it("stays silent without a global pause", async () => {
    await runCycle(env, new Date("2026-10-14T13:36:00Z"));

    await addSetup(env, { symbol: "AI" });
    const loaded = await loadState(env.DB);
    loaded.document.setups[0]!.enabled = false;
    await commitState(env.DB, loaded.row, loaded.document);
    await runCycle(env, new Date("2026-10-14T13:41:00Z"));

    await pauseAllSetups(env, PAUSED_AT);
    await resumeAllSetups(env);
    telegram.mockImplementation(async () => Response.json({ bars: {}, next_page_token: null }));
    await runCycle(env, new Date("2026-10-15T13:36:00Z"));
    expect(await reminders()).toEqual([]);
  });
});
