import { focusSession } from "./calendar";
import { focusConfig } from "./weekly-focus-config";
import { evaluateFocus } from "./weekly-focus-engine";
import { renderFocus } from "./weekly-focus-message";
import { fetchPulseFocusInput } from "./weekly-focus-pulse";
import { claimFocusDelivery, commitFocus, finishFocusDelivery, FocusConflictError, loadFocus } from "./weekly-focus-storage";
import { sendTelegram } from "./notify";
import type { Env } from "./types";

export async function runFocus(env: Env, now: Date, fetcher: typeof fetch = fetch) {
  if (env.WEEKLY_FOCUS_ENABLED !== "true") return { result: "disabled" };
  const config = focusConfig(env);
  const session = focusSession(now, config.delayMinutes, config.windowMinutes);
  if (!session) return { result: "outside_window" };
  const stored = await loadFocus(env.DB);
  if (stored.snapshot && stored.snapshot.asOf > session) return { result: "older_session" };
  if (stored.snapshot?.asOf === session) {
    const outbox = await env.DB.prepare("SELECT status FROM weekly_focus_outbox WHERE session_date=?")
      .bind(session).first<{ status: string }>();
    if (outbox?.status !== "pending") return { result: "already_committed", delivery: outbox?.status ?? "missing" };
  }
  const started = performance.now(), id = crypto.randomUUID();
  let stage = "configuration";
  const summary = { result: "started", session, universe: 0, evaluated: 0, successful: 0, failed: 0,
    leaders: 0, actionable: 0, emerging: 0, added: 0, dropped: 0, durationMs: 0,
    delivery: "not_attempted", error: "", detail: "" };
  console.log("weekly_focus_started", { id, session });
  await env.DB.prepare("INSERT INTO weekly_focus_runs VALUES (?,?,?,?)")
    .bind(id, session, now.toISOString(), JSON.stringify(summary)).run();
  try {
    if (!env.PULSE_BRIEF_URL || (!env.PULSE_BRIEF_API_TOKEN && !env.PULSE_SITES_AUTHORIZATION) || !env.TELEGRAM_BOT_TOKEN ||
        !(env.WEEKLY_FOCUS_CHAT_ID || env.TELEGRAM_CHAT_ID)) throw new Error("missing configuration");
    if (stored.snapshot?.asOf !== session) {
      stage = "pulse";
      const input = await fetchPulseFocusInput({ url: env.PULSE_BRIEF_URL, token: env.PULSE_BRIEF_API_TOKEN,
        sitesAuthorization: env.PULSE_SITES_AUTHORIZATION }, session, fetcher);
      summary.universe = input.received; summary.evaluated = input.received;
      summary.successful = input.stocks.length; summary.failed = input.rejected.length;
      stage = "engine";
      const snapshot = evaluateFocus(input, stored.snapshot ?? undefined, config.engine);
      // Evidence only: an intraday confirmed event is not a fresh EOD entry trigger.
      const timing = await env.DB.prepare(`SELECT DISTINCT symbol FROM scanner_events
        WHERE kind='confirmed' AND substr(bar_ts_utc,1,10)=?`).bind(session).all<{ symbol: string }>();
      const symbols = new Set(timing.results.map(row => row.symbol));
      snapshot.rows.filter(row => !row.stale && symbols.has(row.symbol)).forEach(row => row.reasons.push("620_OBSERVED_TODAY"));
      summary.leaders = snapshot.leaders.length; summary.actionable = snapshot.actionable.length;
      summary.emerging = snapshot.emerging.length; summary.added = snapshot.added.length; summary.dropped = snapshot.dropped.length;
      stage = "commit";
      await commitFocus(env.DB, stored, snapshot, renderFocus(snapshot), now.toISOString());
    }
    stage = "delivery";
    const claim = await claimFocusDelivery(env.DB, session, now.toISOString());
    if (claim) {
      // One bounded attempt: Telegram has no idempotency key, so ambiguous transport failures must not be replayed.
      const delivery = await sendTelegram(claim.message, { ...env,
        TELEGRAM_CHAT_ID: env.WEEKLY_FOCUS_CHAT_ID || env.TELEGRAM_CHAT_ID, NOTIFY_MAX_ATTEMPTS: "1" }, fetcher,
        async () => {}, { threadId: config.threadId });
      delivery.error = delivery.ok ? "" : "Telegram delivery failed or acceptance is unknown; manual review required";
      await finishFocusDelivery(env.DB, session, claim.token, delivery);
      summary.delivery = delivery.ok ? "delivered" : "failed_or_unknown";
    } else summary.delivery = "claimed_elsewhere";
    summary.result = summary.delivery === "failed_or_unknown" ? "completed_with_delivery_failure" : "completed";
  } catch (error) {
    summary.result = error instanceof FocusConflictError ? "conflict" : "error";
    summary.error = `WEEKLY_FOCUS_${stage.toUpperCase()}_FAILED`;
    if ((stage === "pulse" || stage === "engine") && error instanceof Error) summary.detail = error.message;
  }
  summary.durationMs = Math.round(performance.now() - started);
  await env.DB.prepare("UPDATE weekly_focus_runs SET summary_json=? WHERE id=?").bind(JSON.stringify(summary), id).run();
  console.log("weekly_focus_completed", summary);
  return summary;
}
