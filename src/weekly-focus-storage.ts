import type { FocusSnapshot } from "./weekly-focus-engine";

export interface FocusStoredState { revision: number; snapshot: FocusSnapshot | null }
export class FocusConflictError extends Error {
  constructor() { super("Weekly Focus state changed or session already committed; reload before evaluating"); }
}
export async function loadFocus(db: D1Database): Promise<FocusStoredState> {
  const row = await db.prepare(`SELECT s.revision, s.session_date, h.snapshot_json
    FROM weekly_focus_state s LEFT JOIN weekly_focus_history h ON h.session_date=s.session_date WHERE s.id=1`)
    .first<{ revision: number; session_date: string | null; snapshot_json: string | null }>();
  if (!row || (row.session_date && !row.snapshot_json)) throw new Error("Weekly Focus state missing or inconsistent");
  const snapshot = row.snapshot_json ? JSON.parse(row.snapshot_json) as FocusSnapshot : null;
  if (snapshot && (snapshot.version !== 1 || snapshot.asOf !== row.session_date || !Array.isArray(snapshot.rows))) {
    throw new Error("Unsupported Weekly Focus snapshot");
  }
  return { revision: row.revision, snapshot };
}

/** Atomically save the transition and its notification. Conflict losers write nothing. */
export async function commitFocus(db: D1Database, previous: FocusStoredState,
  snapshot: FocusSnapshot, message: string, createdAt: string): Promise<void> {
  const encoded = JSON.stringify(snapshot);
  if (new TextEncoder().encode(encoded).length > 500_000) throw new Error("Weekly Focus snapshot exceeds 500 KB");
  if (snapshot.version !== 1 || !/^\d{4}-\d{2}-\d{2}$/.test(snapshot.asOf) ||
      !Number.isFinite(Date.parse(snapshot.asOf)) || new Date(snapshot.asOf).toISOString().slice(0, 10) !== snapshot.asOf ||
      !Number.isFinite(Date.parse(createdAt))) throw new Error("Invalid Weekly Focus version/date");
  if (!message.trim() || message.length > 4096) throw new Error("Invalid Weekly Focus message length");
  const token = crypto.randomUUID();
  const result = await db.batch([
    db.prepare(`UPDATE weekly_focus_state SET revision=revision+1, session_date=?, commit_token=?
      WHERE id=1 AND revision=? AND (session_date IS NULL OR session_date < ?)`)
      .bind(snapshot.asOf, token, previous.revision, snapshot.asOf),
    db.prepare(`INSERT INTO weekly_focus_history(session_date,snapshot_json,created_at)
      SELECT ?,?,? WHERE (SELECT commit_token FROM weekly_focus_state WHERE id=1)=?`)
      .bind(snapshot.asOf, encoded, createdAt, token),
    db.prepare(`INSERT INTO weekly_focus_outbox(session_date,message)
      SELECT ?,? WHERE (SELECT commit_token FROM weekly_focus_state WHERE id=1)=?`)
      .bind(snapshot.asOf, message, token),
  ]);
  if (result[0].meta.changes !== 1) throw new FocusConflictError();
}

export async function focusHistory(db: D1Database, limit = 20): Promise<FocusSnapshot[]> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("History limit must be 1-100");
  const rows = await db.prepare("SELECT snapshot_json FROM weekly_focus_history ORDER BY session_date DESC LIMIT ?")
    .bind(limit).all<{ snapshot_json: string }>();
  return rows.results.map(row => JSON.parse(row.snapshot_json) as FocusSnapshot);
}

/** Never automatically reclaim sending: a crash after Telegram accepts is ambiguous. */
export async function claimFocusDelivery(db: D1Database, session: string, claimedAt: string) {
  const token = crypto.randomUUID();
  const row = await db.prepare(`UPDATE weekly_focus_outbox SET status='sending',claim_token=?,claimed_at=?
    WHERE session_date=? AND status='pending' RETURNING message`)
    .bind(token, claimedAt, session).first<{ message: string }>();
  return row ? { token, message: row.message } : null;
}
export async function finishFocusDelivery(db: D1Database, session: string, token: string,
  result: { ok: boolean; attempts: number; latencyMs: number; error: string }): Promise<void> {
  const update = await db.prepare(`UPDATE weekly_focus_outbox SET status=?,delivery_json=?
    WHERE session_date=? AND claim_token=? AND status='sending'`)
    .bind(result.ok ? "delivered" : "failed", JSON.stringify(result), session, token).run();
  if (update.meta.changes !== 1) throw new Error("Weekly Focus delivery claim no longer matches");
}
