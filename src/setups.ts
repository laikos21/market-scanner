import { integerSetting } from "./config";
import { emptyRuntimeState } from "./engine";
import { commitState, findSetup, loadState, StateConflictError } from "./storage";
import type { Env, ScannerSetup } from "./types";

export interface SetupInput {
  symbol: string;
  signalPeriod?: 9 | 10;
  confirmationWindowBars?: number;
  note?: string;
  source?: string;
}

function enabledLimit(env: Env): number {
  return integerSetting("SCANNER_SETUP_LIMIT", env.SCANNER_SETUP_LIMIT, 120, 1, 200);
}

function plannedEnabledCount(document: { setups: ScannerSetup[]; globalPause?: { setupIds: number[] } }): number {
  return isGloballyPaused(document)
    ? document.setups.length
    : document.setups.filter((setup) => setup.enabled).length;
}

export function isGloballyPaused(document: {
  setups: ScannerSetup[];
  globalPause?: { setupIds: number[] };
}): boolean {
  return (
    document.globalPause !== undefined ||
    (document.setups.length > 0 && document.setups.every((setup) => !setup.enabled))
  );
}

export async function addSetup(
  env: Env,
  input: SetupInput,
  now = new Date(),
): Promise<ScannerSetup> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const loaded = await loadState(env.DB);
    if (loaded.document.setups.some((setup) => setup.symbol === input.symbol)) {
      throw new Error(`${input.symbol} already has a 620 setup`);
    }
    if (plannedEnabledCount(loaded.document) >= enabledLimit(env)) {
      throw new Error(`enabled setup limit reached (${enabledLimit(env)})`);
    }
    const globallyPaused = isGloballyPaused(loaded.document);
    const setup: ScannerSetup = {
      id: loaded.document.nextSetupId,
      symbol: input.symbol,
      enabled: !globallyPaused,
      signalPeriod: input.signalPeriod ?? 9,
      confirmationWindowBars: input.confirmationWindowBars ?? 6,
      note: input.note ?? "",
      source: input.source?.trim() || undefined,
      createdAt: now.toISOString(),
      state: emptyRuntimeState(),
    };
    if (globallyPaused) {
      setup.state.detail = "created during global pause; waiting for global resume";
      if (!loaded.document.globalPause) {
        loaded.document.globalPause = {
          setupIds: loaded.document.setups.map((candidate) => candidate.id),
          pausedAt: now.toISOString(),
        };
      }
      loaded.document.globalPause.setupIds.push(setup.id);
    }
    loaded.document.nextSetupId += 1;
    loaded.document.setups.push(setup);
    try {
      await commitState(env.DB, loaded.row, loaded.document);
      return setup;
    } catch (error) {
      if (!(error instanceof StateConflictError) || attempt === 2) throw error;
    }
  }
  throw new StateConflictError();
}

export interface SetupPatch {
  enabled?: boolean;
  signalPeriod?: 9 | 10;
  confirmationWindowBars?: number;
  note?: string;
}

export async function updateSetup(
  env: Env,
  id: number,
  patch: SetupPatch,
): Promise<ScannerSetup> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const loaded = await loadState(env.DB);
    const source = findSetup(loaded.document, id);
    const index = loaded.document.setups.findIndex((setup) => setup.id === id);
    if (patch.enabled === true && isGloballyPaused(loaded.document)) {
      throw new Error("all alerts are globally paused; use global resume");
    }
    if (
      patch.enabled === true &&
      !source.enabled &&
      loaded.document.setups.filter((setup) => setup.enabled).length >= enabledLimit(env)
    ) {
      throw new Error(`enabled setup limit reached (${enabledLimit(env)})`);
    }
    const setup = structuredClone(source);
    const formulaChanged =
      patch.signalPeriod !== undefined && patch.signalPeriod !== setup.signalPeriod;
    const resumed = patch.enabled === true && !setup.enabled;
    if (patch.enabled !== undefined) setup.enabled = patch.enabled;
    if (patch.signalPeriod !== undefined) setup.signalPeriod = patch.signalPeriod;
    if (patch.confirmationWindowBars !== undefined) {
      setup.confirmationWindowBars = patch.confirmationWindowBars;
    }
    if (patch.note !== undefined) setup.note = patch.note;
    if (formulaChanged || resumed) {
      setup.state = emptyRuntimeState();
      setup.state.detail = formulaChanged
        ? "indicator formula changed; re-priming from closed bars"
        : "resumed; re-priming from closed bars";
    } else if (!setup.enabled) {
      setup.state.detail = "paused by user";
    }
    loaded.document.setups[index] = setup;
    try {
      await commitState(env.DB, loaded.row, loaded.document);
      return setup;
    } catch (error) {
      if (!(error instanceof StateConflictError) || attempt === 2) throw error;
    }
  }
  throw new StateConflictError();
}

export async function deleteSetup(env: Env, id: number): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const loaded = await loadState(env.DB);
    findSetup(loaded.document, id);
    loaded.document.setups = loaded.document.setups.filter((setup) => setup.id !== id);
    if (loaded.document.globalPause) {
      loaded.document.globalPause.setupIds = loaded.document.globalPause.setupIds.filter(
        (setupId) => setupId !== id,
      );
    }
    try {
      await commitState(env.DB, loaded.row, loaded.document);
      return;
    } catch (error) {
      if (!(error instanceof StateConflictError) || attempt === 2) throw error;
    }
  }
  throw new StateConflictError();
}

export interface GlobalSetupActionResult {
  affected: number;
  total: number;
  globallyPaused: boolean;
}

export async function pauseAllSetups(
  env: Env,
  now = new Date(),
): Promise<GlobalSetupActionResult> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const loaded = await loadState(env.DB);
    if (loaded.document.globalPause) {
      return {
        affected: 0,
        total: loaded.document.setups.length,
        globallyPaused: true,
      };
    }
    const setupIds = loaded.document.setups.map((setup) => setup.id);
    loaded.document.setups = loaded.document.setups.map((source) => {
      const setup = structuredClone(source);
      setup.enabled = false;
      setup.state.detail = "paused globally by user";
      return setup;
    });
    loaded.document.globalPause = { setupIds, pausedAt: now.toISOString() };
    try {
      await commitState(env.DB, loaded.row, loaded.document);
      return { affected: setupIds.length, total: loaded.document.setups.length, globallyPaused: true };
    } catch (error) {
      if (!(error instanceof StateConflictError) || attempt === 2) throw error;
    }
  }
  throw new StateConflictError();
}

export async function resumeAllSetups(env: Env): Promise<GlobalSetupActionResult> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const loaded = await loadState(env.DB);
    if (!isGloballyPaused(loaded.document)) throw new Error("alerts are not globally paused");
    let affected = 0;
    loaded.document.setups = loaded.document.setups.map((source) => {
      const setup = structuredClone(source);
      setup.enabled = true;
      setup.state = emptyRuntimeState();
      setup.state.detail = "resumed globally; re-priming from closed bars";
      affected += 1;
      return setup;
    });
    delete loaded.document.globalPause;
    try {
      await commitState(env.DB, loaded.row, loaded.document);
      return { affected, total: loaded.document.setups.length, globallyPaused: false };
    } catch (error) {
      if (!(error instanceof StateConflictError) || attempt === 2) throw error;
    }
  }
  throw new StateConflictError();
}

export async function deleteAllSetups(env: Env): Promise<GlobalSetupActionResult> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const loaded = await loadState(env.DB);
    const affected = loaded.document.setups.length;
    loaded.document.setups = [];
    delete loaded.document.globalPause;
    try {
      await commitState(env.DB, loaded.row, loaded.document);
      return { affected, total: 0, globallyPaused: false };
    } catch (error) {
      if (!(error instanceof StateConflictError) || attempt === 2) throw error;
    }
  }
  throw new StateConflictError();
}
