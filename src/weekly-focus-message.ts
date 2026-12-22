import type { FocusSnapshot } from "./weekly-focus-engine";

export function renderFocus(snapshot: FocusSnapshot): string {
  const bySymbol = new Map(snapshot.rows.map(row => [row.symbol, row]));
  const names = (symbols: string[]) => symbols.length ? symbols.slice(0, 10).join(", ") : "—";
  const section = (title: string, body: string) => `${title}\n${body}`;
  const leaders = snapshot.leaders.map((symbol, i) => {
    const row = bySymbol.get(symbol)!;
    return `${i + 1}. ${symbol}  ${row.score}${row.stale ? " · dato anterior" : ""}`;
  }).join("\n") || "Sin líderes confirmados";
  const changes = snapshot.fastRisers.slice(0, 5).map(symbol => {
    const row = bySymbol.get(symbol)!; return `${symbol} ${row.previousScore} → ${row.score}`;
  }).join("\n") || "—";
  const message = [
    `🔥 WEEKLY FOCUS — ${snapshot.asOf}`,
    ...(snapshot.coverage < 100 ? [`Cobertura validada: ${snapshot.coverage.toFixed(1)}%`] : []),
    section("LEADERS", leaders), section("🎯 ACTIONABLE", names(snapshot.actionable)),
    section("🌱 EMERGING", names(snapshot.emerging)), section("⬆ AGREGADOS", names(snapshot.added)),
    section("⬇ REMOVIDOS", names(snapshot.dropped)), section("🚀 FAST RISERS", changes),
    section("⚠ EXTENDIDOS", names(snapshot.rows.filter(row => row.inFocus && !row.stale && row.reasons.includes("EXTENDED")).map(row => row.symbol))),
    section("PERSISTENTES", names(snapshot.rows.filter(row => row.inFocus && row.reasons.includes("PERSISTENT_LEADER")).map(row => row.symbol))),
    section("EN DETERIORO", names(snapshot.rows.filter(row => row.inFocus && row.reasons.includes("DETERIORATING")).map(row => row.symbol))),
    section("620 OBSERVADO HOY", names(snapshot.rows.filter(row => row.inFocus && row.reasons.includes("620_OBSERVED_TODAY")).map(row => row.symbol))),
    "Datos al cierre · ejecución manual. Actionable requiere revisión del gráfico.",
  ].join("\n\n");
  if (message.length > 4096) throw new Error("Focus message exceeds Telegram limit");
  return message;
}
