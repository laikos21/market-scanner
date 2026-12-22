# Decisions

## D1. Separate service, shared delivery channel

MarketScanner is a sibling Cloudflare Worker, not a PriceWatch feature. It has its own D1
database and state, while the deployment may reuse the same Alpaca credentials, Telegram bot
and fixed chat. This preserves PriceWatch's closed scope and failure contract.

## D2. Location remains a human input in the MVP

A raw 620 cross is timing, not a trade thesis. The scanner watches only tickers deliberately
armed by the user, with a free-text location/setup note. It does not scan the whole market.

## D3. Closed RTH bars only

Evaluation uses 5-minute Alpaca bars whose interval has fully closed and whose start is within
the NYSE/Nasdaq regular session. The cron runs one minute after each five-minute boundary. No
premarket, after-hours or forming-candle signal is accepted.

## D4. PBA 6/20/9 is the default

The default signal period is 9, matching the documented PBA chart coordinates. Period 10 remains
explicitly supported per setup for the Morales variant. Changing it
resets and re-primes the indicator so values from two formulas are never mixed.

## D5. Historical priming is silent

At least 60 closed bars initialize the recursive EMAs. Every bar in a priming batch is used
only for indicator state, even if it contains a valid historical cross. The first possible
alert must come from a later closed bar.

## D6. Strict sequence and bounded confirmation

The early event requires a bullish MACD cross while EMA6 is not already above EMA20. The
confirmation requires a later EMA6/EMA20 bullish cross, or both crosses in the same bar. The
default window is six bars. A bearish MACD cross or window expiry invalidates the pending
sequence without a Telegram message.

## D7. Commit before delivery

Setup state and event are committed together through an optimistic-revision D1 batch. Telegram
delivery happens after the commit. A crash leaves a recoverable pending event rather than a
lost signal; a bounded delivery failure becomes a visible dead letter.

## D8. Alpaca IEX is a known data limitation

The free feed represents IEX, not the consolidated SIP tape. Its OHLCV and therefore its EMA
and MACD values can differ from a TradingView chart using consolidated data. The application
does not hide or correct that difference.

## D9. Screener imports are explicit and add-only

The original integration did not have a verified server-side PULSE sync contract for this
Worker (see D13 for the later Weekly Focus audit). MarketScanner accepts pasted screener text and offers a
bookmarklet that captures the visible screener cards and pagination into the same preview-then-
confirm flow. The parser is tolerant of rich card copy, while the import only creates missing
setups; it never pauses or deletes a ticker because a later screener refresh no longer contains
it. This keeps the screener as a source of candidates and the scanner as the owner of alert state.

## D10. Continuation quality and one-accepted-sequence policy

The four-point score measures continuation evidence: EMA20 slope, a local three-bar breakout,
relative volume and MACD histogram strength. It remains visible on every alert and a score 3/4
is required by default only for a later EMA confirmation whose PBA early geometry was rejected.
After the first accepted sequence of a New York session, later re-crosses for that ticker are
suppressed until the next session. A filtered or invalidated raw cross does not consume the day.

## D11. PBA early alert is defined by risk geometry

The early Telegram alert models PBA's low-risk adaptation rather than mature trend confirmation.
It requires a bullish MACD cross with EMA6 still at/below EMA20, a recent low established at
least two bars earlier, a histogram that rose on each of the last three transitions, a green
recovery close above the prior bar high, a close in the upper 35% of the trigger candle and
distance to the base low no greater than `SCANNER_PBA_MAX_RISK_PCT` (default 1.25%). The base low,
risk per share and risk percentage are included in the alert. EMA6/EMA20 remains a follow-up
confirmation and is always reported when a PBA early alert was already delivered.

## D12. Stale bars advance state silently

The recursive indicator must consume every eligible closed bar after the persisted cursor, even
when a cycle is delayed. However, a bar more than `STALE_THRESHOLD_MIN` minutes old (default 10)
cannot emit an event or update `lastAlertAt`. Negative state transitions still apply, and any
pending sequence anchored to stale data is discarded after the batch. This preserves EMA/MACD
continuity without replaying historical alerts.

## D13. Weekly Focus audit and consumer contract (2026-09-19)

Status: PARTIAL. Only the PULSE consumer adapter is implemented and tested. No ranking
engine, persistence, scheduler integration, inspection routes or delivery is implemented yet.
This is the handoff at the audit/contract phase boundary, not a completed Weekly Focus V1.

Verified checks: targeted adapter suite 31/31; full `npm run check` passed with 120 tests
across 21 files, TypeScript and Wrangler dry build (4.120.1). No standalone lint script
exists. Wrangler reported absent local production secrets; tests use offline fixture bindings.
No authenticated live PULSE fetch, ranking simulation or Telegram delivery was performed.

### Observed architecture and integration choice

- MarketScanner baseline: `4a49099`; PULSE baseline: `e2f0433`. Both working trees were
  clean at the start of this audit. Neither repository has a `.codegraph` index.
- MarketScanner uses one Worker (`src/index.ts`), D1 binding `DB`, and weekday Cron
  `1-56/5 * * * MON-FRI`. No KV, Durable Objects, Queues or service bindings are configured
  in `wrangler.jsonc`. These are local configuration observations, not a production inventory.
- `src/calendar.ts` handles New York DST, holidays, and 13:00 early closes using the
  bundled 2026-2031 calendar. The current scheduled handler exits outside the 620 window;
  Weekly Focus must be dispatched separately before that exit.
- 620 consumes Alpaca IEX through `src/alpaca.ts`; `engine.ts`/`indicators.ts`/`quality.ts`
  own setup semantics. `storage.ts` batches state/events; `notify.ts` sends after commit
  with bounded retries and dead letters. Do not alter 620 semantics or reuse its state row
  for Weekly Focus. A confirmed 620 event may be supplementary actionability evidence only.
- Existing inspection routes under `/api/scanner/` use Bearer or web sessions. Structured
  cycle logs and Worker observability already exist. Follow these conventions for Focus.
- Telegram currently uses one configured bot/chat and has no `message_thread_id` support.
  Actual production destination/topics were not queried. Add optional destination/topic
  routing compatibly; no additional bot is needed.
- Existing required secrets: `ALPACA_KEY_ID`, `ALPACA_SECRET_KEY`, `TELEGRAM_BOT_TOKEN`,
  `TELEGRAM_CHAT_ID`, `API_TOKEN`, `WEB_PASSWORD`. Values were not inspected or printed.
- PULSE is a Next/React application served by vinext in `worker/index.ts`, with D1-backed
  market/leadership snapshots. `/api/market` builds the canonical server-side payload.
  `/api/briefing` reuses that builder and authenticates with `PULSE_BRIEF_API_TOKEN`.
  Choose option A: consume the existing HTTPS `/api/briefing` endpoint with Bearer auth.
  Service binding ownership/access has not been established; do not assume it can bypass
  private Sites hosting. No public unauthenticated endpoint or shared runtime import is needed.
- The briefing route's source comment says its live canary is outstanding. Its deployed
  availability, hosting access layer and service-to-service authorization remain UNVERIFIED.
  The GET handler may refresh PULSE's own caches/snapshots through its existing builder;
  “read-only interface” does not mean the builder has no internal persistence effects.

### Actual PULSE inputs and source files inspected

PULSE root: `C:\Users\Agu\Documents\Codex\2026-08-14\new-chat\work\agu-pulse-source`.

- `app/api/briefing/{route,auth}.ts`: authenticated integration and constant-time guard.
- `app/api/market/route.ts`: envelope, `stocks`, session dates, source coverage, fallback,
  leadership calculation and history. `leadership.status` derives from QQQ/SPY session state;
  it does NOT certify every constituent's freshness.
- `app/leadershipEngine.ts`: `LeadershipSnapshot` version 1, `LeadershipStockMetric`,
  `LeadershipThemeMetric`, Opportunity Map classification and existing scoring.
- `app/technicals.ts`, `app/marketSession.ts`, `app/dataQuality.ts`: technical fields,
  developing/closed daily bars, partial coverage and stored fallback semantics.
- `db/leadershipSnapshot.ts`: session/universe-keyed D1 history; `worker/index.ts`,
  `package.json`, `AGENTS.md`: runtime, scripts and contributor rules.

Reuse `leaderScore` directly (0-100). Its current PULSE formula uses RS percentile 40%,
trend quality 30%, structure quality 20%, liquidity 10%, then rounds. Components in the
payload are also rounded: do not recompute the canonical score from those rounded values.
These weights are provenance, not a second configurable scoring implementation.

Other existing fields: `primaryTheme`, `themes`, `rsMomentum`, `rsChange`, `extension`,
`constructive21`, `setupQuality`, `improving`, `weakening`, `above21/50/200`,
`dist21/50/200`, `relativeVolume`, `liquidity`. Theme metrics expose strength, opportunity,
breadth, setup density, trajectory and state. Relative volume is not a separate certified
“volume quality” score; theme labels are not necessarily standard sectors/industries.
The relevant leadership and technical metrics are server-side; no frontend scraping is needed.

### Implemented adapter and safety contract

`src/weekly-focus-pulse.ts` consumes and validates the existing payload, without PULSE edits.
It preserves exact symbols, canonical score and component values; sorts symbols deterministically;
joins `leadership.stocks[].symbol` to `stocks[].t` for per-ticker `confirmedThrough` and
`signalIsDeveloping`; requires version 1, EOD, matching session, non-fallback quality,
no critical missing symbols, and at least 90% conservative combined coverage.
Malformed ticker/metrics or unconfirmed bars are isolated with indexed reason codes.
Duplicate symbols, empty universe, unsupported contracts or inadequate coverage fail closed.
HTTP uses HTTPS, fixed route, Bearer, no redirects, 30-second timeout, an 8 MB streamed limit,
and sanitized transport errors. No runtime env variables/bindings were added yet.

Caller MUST supply the expected closed session using the market calendar. The adapter alone
is not a market-hours gate. It preserves international symbols present in PULSE; the V1
universe policy must be explicit, never infer replacement tickers or exchange identity.
No current ranking is produced by this adapter.

### Remaining implementation decisions and next action

Implement Weekly Focus in MarketScanner only, using this contract and realistic fixtures:

1. Add the pure state transition engine. Defaults: Leaders 10, Actionable 5, Emerging 5;
   ENTER 75, KEEP 70, two consecutive eligible evaluations below 70 to DROP. Retained
   incumbents reserve slots so a tiny rank change cannot evict them. Missing/rejected
   observations never count as deterioration; define carry-forward handling and label stale
   state. Preserve continuity across weeks rather than reset membership every Monday.
2. Separate leadership from entry. Reuse PULSE extension/setup fields, centralize and test
   thresholds. Persist previous score/rank, days in focus, streaks, dates and reasons.
   Define fast-riser and strong-invalidation rules explicitly before coding. Leave X-Relay
   as a documented optional input with zero V1 score contribution; PriceWatch is out of scope.
3. Add isolated Focus tables in the existing D1 database, date-keyed idempotency and an
   atomic state/history/outbox commit. Prevent overlapping cron transitions. Never replay
   dead letters automatically. Telegram has no exactly-once send guarantee: an ambiguous
   delivery/crash must be visible and must not silently trigger unlimited replay.
4. Dispatch after close plus a configurable availability margin (initial target 30 minutes).
   Reuse the existing UTC Cron and calendar rather than hardcode ART/UTC. Retry data readiness
   within a bounded post-close window, but commit/send only once per New York market date.
   Winter regular close implies later than 17:30 ART. Include early-close and holiday tests.
5. Add authenticated read-only Focus/status/history routes, compact Spanish Telegram rendering,
   optional topic routing, and useful run/delivery metrics. Keep feature disabled until configured.
6. Run targeted tests then `npm run check`; there is no standalone lint script. Simulate
   ranking and Telegram locally. Verify live PULSE access before production enablement.

No migrations, production calls, deployment, messages, credential changes, commits or pushes
were performed in this phase. PULSE MODIFIED: NO. PriceWatch and X-Relay were not modified.

Deployment later: follow the existing `db:migrate:remote` and `deploy` scripts only after
reviewing the concrete migration/configuration. Require a configured PULSE endpoint and
matching secret, then a delivery destination/topic if desired. Rollback should disable Focus
and restore the prior Worker while preserving additive Focus tables and all 620 state.

Official API references checked for the existing Wrangler 4/D1 surface:
https://developers.cloudflare.com/d1/worker-api/d1-database/
https://developers.cloudflare.com/workers/configuration/cron-triggers/
https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/

## D14. Weekly Focus selection engine handoff (2026-09-19)

Implemented `src/weekly-focus-engine.ts` and `test/weekly-focus-engine.test.ts` on top of
D13's adapter. D13's implementation-status paragraph describes the preceding phase;
the pure selection engine is now implemented, but D1/Cron/Telegram integration is still pending.

Rules are centralized in `FOCUS_DEFAULTS`: 10 Leaders / 5 Actionable / 5 Emerging,
ENTER 75, KEEP 70, two low evaluations to DROP, persistence at five observed focus days.
Incumbents reserve capacity. New candidates fill free slots by descending canonical PULSE
score with exact-symbol tie breaks. Weekly boundaries do not reset membership. Reducing
capacity below current membership or changing universe/taxonomy requires explicit rebaseline.
The engine consumes validated adapter inputs; it does not recalculate or normalize leadership.

Strong invalidation requires PULSE weakening AND below both 50/200 averages AND trend
quality <=30. This configurable conservative conjunction bypasses DROP confirmation.
Actionable requires score >=70, constructive21 FORMING/CONFIRMED, setupQuality >=70,
no weakening/invalidation and extension <60. Extension >=60 never removes leadership alone.
Fast riser means score delta >=7 OR rank improvement >=5 with a positive score delta.
Emerging means non-member, score >=60, PULSE improving, no weakening/invalidation and fast riser.
These are selection-policy defaults, not empirically calibrated trading claims.

Missing members retain their last observation and slot with stale=true, rank=null and
MISSING_DATA only. They cannot be actionable or fast risers. Days/streaks do not advance;
missing data breaks the below-threshold streak and disables next-observation daily deltas.
Stale membership is deliberately not auto-deleted. Operational resolution/expiry remains
an explicit policy decision for the integration phase. Focus days count valid observations,
not elapsed calendar days. Rank/score comparisons are against the prior successful evaluation.

The snapshot carries score components, previous values, deltas, dates, counters, membership
and reason codes. It round-trips through JSON. Same-date evaluation returns the saved snapshot;
older dates fail. This does not replace database uniqueness/concurrency protection.

Simulation evidence (offline fixtures, not real market rankings): NET 75 ->70 ->69 ->68
enters, stays twice, then drops; NET extension 60 remains Leader but is not Actionable;
MU 61 ->68 becomes Emerging/Fast Riser; NET 90 over five observations is Persistent.
Nine engine tests cover these transitions, missing observations, ordering, capacity,
invalidations, duplicate dates, incompatible history and serialization.

Next phase: add isolated Focus D1 tables with atomic state/history/outbox and date-key
concurrency protection, then calendar-gated Cron dispatch, authenticated inspection routes
and compact Spanish Telegram output. Do not change 620 or deploy. Preserve all D13/D14 WIP.
No new runtime dependencies, migrations, bindings, secrets or cron changes in this phase.

Validation: `npm run check` completed: TypeScript passed, 129 tests across 22 files passed,
and Wrangler 4.120.1 dry build passed. `git diff --check` passed. No standalone lint script
is configured. Production credentials/live access were not validated; offline tests use fixtures.
The engine is not yet imported by the Worker entrypoint, so dry build verifies existing
runtime compatibility, while TypeScript and direct tests verify the new module.

## D15. Weekly Focus D1 persistence handoff

Implemented `migrations/0002_weekly_focus.sql`, `src/weekly-focus-storage.ts` and
`test/weekly-focus-storage.test.ts`. This supersedes the persistence-pending status in D14;
scheduler, API inspection and Telegram integration remain pending.

Three isolated tables reuse existing DB: `weekly_focus_state` holds revision/current date,
`weekly_focus_history` stores full immutable JSON snapshots by session date, and
`weekly_focus_outbox` holds one message/delivery status per session. No scanner tables change.
A revision/date-guarded update and token-conditioned history/outbox inserts share one D1 batch.
Concurrent losers write nothing; SQL failure rolls back the whole batch. Same/older dates
cannot commit again. History queries are bounded to 1-100 snapshots (default 20).

Delivery claims use a unique token and pending -> sending transition. Only the owner may
complete as delivered/failed. No automatic reclaim of sending or failed records: a crash
between remote acceptance and local acknowledgement is ambiguous and needs human review.
This prioritizes duplicate prevention over automatic crash recovery. The next phase must
expose sending/failed status, sanitize delivery errors before persistence, and use the existing
bounded immediate Telegram attempts. The storage layer does not send anything itself.

Seven D1 tests verify atomic persistence, concurrent writers, duplicate/older dates, rollback,
scanner isolation, bounded history, delivery ownership, success/failure and ambiguous crash.
Migration was exercised only through the offline test database; no production migration,
new binding, cron, secret, message, commit or deployment was performed.

Next action: integrate the engine and storage into a disabled-by-default cycle, render the
Spanish summary before committing, add calendar-gated scheduling and authenticated read-only
status/history endpoints, then wire delivery. Validate with an offline end-to-end simulation.
Production enablement still requires verified PULSE authentication and explicit deploy approval.
Rollback: disable the future feature/restore previous Worker; retain additive Focus tables.
Do not drop or alter scanner data. Preserve all D13-D15 files already in the working tree.

D15 validation: full npm run check passed (136 tests / 23 files, TypeScript, Wrangler dry build). git diff --check passed. No standalone lint script. New storage is tested directly but not yet wired to the Worker. Missing local production-secret warnings do not validate live access.

## D16. Weekly Focus integrated V1 (2026-09-20)

Supersedes phase-status statements in D13-D15. Adapter, selection engine, D1 persistence,
post-close scheduled cycle, compact Spanish Telegram output and authenticated read-only inspection
are implemented locally. Entry point invokes Focus independently of the 620 RTH branch. Disabled
by default; existing Cron retained. Config in weekly-focus-config.ts, renderer in
weekly-focus-message.ts, orchestrator in weekly-focus-cycle.ts. README contains the current
configuration, source contract, deployment inventory, simulation, limitations and rollback.

New integration files: src/weekly-focus-config.ts, src/weekly-focus-cycle.ts,
src/weekly-focus-message.ts, test/weekly-focus-cycle.test.ts. Existing calendar/index/notify/types,
wrangler.jsonc and .dev.vars.example changed compatibly. Previous new engine/adapter/storage files
remain part of the same uncommitted feature. Migration 0002 now adds weekly_focus_runs as well as
state/history/outbox; no version of migration 0002 was applied to production by this task.

159 tests / 24 files, tsc and Wrangler dry build passed. Integration tests inject HTTP fixtures;
actual D1 transactions run locally. Independent node execution generated the README simulation.
PULSE, PriceWatch and X-Relay unchanged. Scanner regression checks passed. No standalone lint
script exists. No live trading data ranking or Telegram delivery is claimed.

Reliability refinements: rank deltas disabled if the observed cohort changes; partial coverage
printed in the message. Intraday 620 confirmation is evidence-only, never scored. Missing
constituents reserve membership without fresh signals. Outbox sends use exactly one bounded
attempt, overriding retry count only for Focus. This supersedes D15's anticipated immediate
multi-attempt send: ambiguous Telegram acceptance has no idempotency guarantee. Existing 620
behavior is preserved. Stage-specific safe diagnostics expose failures without credentials.

Production access audit (read-only): Sites project from PULSE hosting.json is active/custom-access;
unauthenticated GET /api/briefing returns 401 HTML. MarketScanner's remote secret list contains
only the original six secrets, no PULSE credentials. Adapter supports the Sites-issued Bearer
header OAI-Sites-Authorization separately from PULSE's application Authorization. Neither a
working machine credential nor its lifetime/renewal has been verified. Preserve private access;
a human must establish an authorized unattended access arrangement before activation.

Remaining work is operational: provision/verify both authentication layers, approve/apply migration,
deploy disabled, check endpoints, enable after confirming destination. No production writes or
messages were performed. No new Worker/KV/DO/Queue/service binding or dependency is introduced.

Final read-only access audit: Sites metadata contains an existing service-access credential
(only its presence was reported; never its value). No token generation/rotation was called.
PULSE production environment-variable listing is empty: PULSE_BRIEF_API_TOKEN is not configured.
Thus activation specifically needs a new shared application secret in PULSE and MarketScanner,
plus authorized reuse of the existing private Sites credential in MarketScanner. This requires
persistent credential writes and production deployment approval under AGENTS.md Boundaries.
Recommended destination is the existing Telegram bot/chat, with no topic override unless selected.

## D17. Production activation and corrected integration

User authorization covered credentials, migration and deployment. All operational actions completed
on 2026-09-20. This supersedes D16's application-secret blocker: published PULSE version 176 lacks
/api/briefing, but its /api/market returns the canonical leadership payload behind Sites private auth.
Reused existing gateway credential without rotation. Only MarketScanner now stores
PULSE_SITES_AUTHORIZATION. PULSE's temporary application secret was removed and its original saved
version redeployed; final PULSE environment entries are empty and privacy/code remain unchanged.

Adapter supports /api/market only on *.chatgpt.site with gateway auth; /api/briefing still requires
application auth. Increased timeout to 90 seconds based on real source response. 160 tests,
typecheck and build passed. Live source validated 267 tickers / 99% coverage for 2026-09-18.

Remote migration 0002 succeeded. Disabled deployment ff41276b-6934-4d0a-afdc-3a8250fdf16a then
active deployment 7c3c2442-6d84-4e5b-966f-90427342e6db. Live private endpoints report enabled=true,
revision=0, runs=0. Existing scanner remains green, revision 2137, 15 setups, 19332 state bytes.
URL https://market-scanner-620.agu-tools.workers.dev . No forced run or Telegram test was sent.
First eligible run: Monday 2026-09-21 from 17:31 ART; actual delivery awaits that scheduled run.
No source edits to PULSE/PriceWatch/X-Relay, no commits or pushes. README activation section
contains exact operational state and rollback, superseding earlier pending-deployment notes.

## D18. Weekly Focus runtime repair verified end-to-end (2026-09-23)

Root cause reproduced in real workerd Request: redirect:error is unsupported and throws
TypeError before fetch; Node plus plain mocks hid it. Use redirect:manual and explicitly reject
non-2xx (including 3xx), preserving no-credential-forwarding behavior. Keep the native Request
regression, safe HTTP/provider-code diagnostics, authenticated source-status and guarded run route.
No compatibility flag, privacy change or credential rotation was required.

Production deployment 38862d6f-777d-426e-93c0-f8b496203f4c is the fix. On 2026-09-23 the private
status API confirmed delivered for both 2026-09-22 (21:11:05Z) and 2026-09-23 (20:31:05Z),
one Telegram attempt each. Both evaluated 267 and accepted 264 tickers, rejecting 3 safely.
Latest state revision 2; today 10 Leaders / 5 Actionable / 5 Emerging, no membership churn.
Scanner health remains green (revision 2378). No manual duplicate notification was sent.
This closes the first-delivery and Worker-to-PULSE verification gaps from D17.

Validation: full check 162 tests, typecheck and build; added run-guard test then passed the
22-test integration suite (163 cases in total). Diff check clean. No Git commit/push. README
contains the current inspection routes, evidence and limits; older failure notes are historical.

## D19. Silent 620 outage was a forgotten global pause (2026-12-22)

620 alerts stopped because "Pausar todas" was applied on 2026-10-13T16:10:26Z (`globalPause`
in `scanner_state`, 26 setups, detail `paused globally by user`). Who pressed it is not recorded.
From then on every cycle ended as `skipped_no_setups` and health stayed green, since a paused
scanner is not treated as a problem. Weekly Focus has its own data path and kept delivering.
Filters, calendar, cron and code were not the cause: the last sessions produced 6-11 early alerts
per day with the same thresholds.

Repair: `resumeAllSetups` (the function behind "Reanudar todas") was run against remote D1 at
2026-12-22T21:04:39Z, revision 7257. No strategy, threshold, code or deployment change. The
previous state row is saved outside the repo, in `D:\Diagnostics\market-scanner`.

Commit 59d15fe is the deployed source: the downloaded production script of version
38862d6f-777d-426e-93c0-f8b496203f4c is byte-identical to its build. This supersedes the
"no Git commit/push" remarks in D16-D18.

## D20. Daily reminder while globally paused (2026-12-22)

Requested by the user after D19. While `globalPause` exists, the first in-window cycle of each
session commits one `system` event with a single line, from the day after the pause was applied.
`globalPause.remindedOn` (New York date) is committed with the event, so it cannot repeat, and
disappears on resume. It lives in the no-enabled-setups branch: signal evaluation and Weekly Focus
do not reach it. Setups disabled one by one, without the global marker, do not trigger it.
Deployed as version 4cf6e64a-6bd7-4ec3-a7b8-802efeb3e374 from commit 6a19114.
