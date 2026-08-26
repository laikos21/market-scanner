import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import {
  addSetup,
  deleteAllSetups,
  pauseAllSetups,
  resumeAllSetups,
} from "../src/setups";
import { commitState, loadState } from "../src/storage";

async function resetState(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM scanner_deadletter"),
    env.DB.prepare("DELETE FROM scanner_events"),
    env.DB.prepare(
      `UPDATE scanner_state SET revision = 0, commit_token = '',
       state_json = ?, updated_at = '1970-01-01T00:00:00.000Z' WHERE id = 1`,
    ).bind('{"schemaVersion":1,"nextSetupId":1,"setups":[],"lastCycle":null}'),
  ]);
}

describe("global setup controls", () => {
  beforeEach(resetState);

  it("pauses and resumes every setup as one global state", async () => {
    const first = await addSetup(env, { symbol: "AI" });
    const second = await addSetup(env, { symbol: "DELL" });
    const loaded = await loadState(env.DB);
    loaded.document.setups.find((setup) => setup.id === second.id)!.enabled = false;
    await commitState(env.DB, loaded.row, loaded.document);

    const paused = await pauseAllSetups(env, new Date("2026-08-24T12:00:00.000Z"));
    expect(paused.affected).toBe(2);
    let state = await loadState(env.DB);
    expect(state.document.setups.every((setup) => !setup.enabled)).toBe(true);
    expect(state.document.globalPause?.setupIds).toEqual([first.id, second.id]);

    const resumed = await resumeAllSetups(env);
    expect(resumed.affected).toBe(2);
    state = await loadState(env.DB);
    expect(state.document.setups.find((setup) => setup.id === first.id)?.enabled).toBe(true);
    expect(state.document.setups.find((setup) => setup.id === second.id)?.enabled).toBe(true);
    expect(state.document.globalPause).toBeUndefined();
  });

  it("adopts a legacy state where every setup was already paused", async () => {
    const first = await addSetup(env, { symbol: "AI" });
    const second = await addSetup(env, { symbol: "DELL" });
    const loaded = await loadState(env.DB);
    loaded.document.setups.forEach((setup) => {
      setup.enabled = false;
    });
    await commitState(env.DB, loaded.row, loaded.document);

    const resumed = await resumeAllSetups(env);
    expect(resumed.affected).toBe(2);
    const state = await loadState(env.DB);
    expect(state.document.setups.find((setup) => setup.id === first.id)?.enabled).toBe(true);
    expect(state.document.setups.find((setup) => setup.id === second.id)?.enabled).toBe(true);
  });

  it("keeps setups created during the global pause paused until global resume", async () => {
    await addSetup(env, { symbol: "AI" });
    await pauseAllSetups(env);
    const created = await addSetup(env, { symbol: "PANW" });
    expect(created.enabled).toBe(false);

    await resumeAllSetups(env);
    const state = await loadState(env.DB);
    expect(state.document.setups.every((setup) => setup.enabled)).toBe(true);
  });

  it("deletes every setup and clears the pause snapshot", async () => {
    await addSetup(env, { symbol: "AI" });
    await addSetup(env, { symbol: "PANW" });
    await pauseAllSetups(env);

    const result = await deleteAllSetups(env);
    expect(result.affected).toBe(2);
    const state = await loadState(env.DB);
    expect(state.document.setups).toEqual([]);
    expect(state.document.globalPause).toBeUndefined();
  });
});
