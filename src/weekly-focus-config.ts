import { integerSetting } from "./config";
import { FOCUS_DEFAULTS, type FocusConfig } from "./weekly-focus-engine";
import type { Env } from "./types";

export function focusConfig(env: Env): { engine: FocusConfig; delayMinutes: number; windowMinutes: number; threadId?: number } {
  let raw: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(env.WEEKLY_FOCUS_CONFIG || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    raw = parsed as Record<string, unknown>;
  } catch { throw new Error("Invalid WEEKLY_FOCUS_CONFIG JSON"); }
  const allowed = new Set([...Object.keys(FOCUS_DEFAULTS), "delayMinutes", "windowMinutes"]);
  if (Object.keys(raw).some(key => !allowed.has(key))) throw new Error("Unknown Weekly Focus setting");
  const engine = { ...FOCUS_DEFAULTS };
  for (const key of Object.keys(engine) as (keyof FocusConfig)[]) {
    const value = raw[key] ?? engine[key];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 100) throw new Error("Invalid Focus threshold");
    engine[key] = value;
  }
  if (engine.leaders > 10 || engine.actionable > 5 || engine.emerging > 5 || engine.keep > engine.enter) {
    throw new Error("Focus limits exceed compact message policy or KEEP exceeds ENTER");
  }
  return { engine,
    delayMinutes: integerSetting("delayMinutes", raw.delayMinutes === undefined ? undefined : String(raw.delayMinutes), 30, 15, 120),
    windowMinutes: integerSetting("windowMinutes", raw.windowMinutes === undefined ? undefined : String(raw.windowMinutes), 180, 5, 240),
    threadId: env.WEEKLY_FOCUS_TOPIC_ID ? integerSetting("WEEKLY_FOCUS_TOPIC_ID", env.WEEKLY_FOCUS_TOPIC_ID, 1, 1, 2147483647) : undefined,
  };
}
