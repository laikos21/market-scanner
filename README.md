# MarketScanner 620

Private intraday timing scanner for bullish 620 sequences on US equities. It runs as an
independent Cloudflare Worker, stores state in its own D1 database and sends early/confirmed
signals to a fixed Telegram chat.

It intentionally does **not** generate a complete trading thesis. You select a ticker because
its Daily chart and location are already interesting; MarketScanner answers when the 5-minute
timing sequence appears.

## PBA 620 revision

The previous GitHub revision implemented the older conservative interpretation: signal period
10 by default and one global 3/4 continuation-quality gate for both the early MACD cross and the
later EMA confirmation. That gate systematically favored a later entry and could suppress the
low-risk turn PBA was trying to capture.

This revision is the new PBA-focused 620 model. It was derived from a direct review of PBA's
Planet Labs five-minute screenshot and video transcript, followed by replays of multiple rule
variants across two sessions and the 89 live MarketScanner setups. The selected policy preserves
closed-bar safety while moving early acceptance to observable base/risk geometry. TypeScript,
the Worker dry build and 27 offline tests validate the publication checkout.

## Signal contract

Default configuration:

- timeframe: 5 minutes;
- session: NYSE/Nasdaq regular trading hours only;
- MACD line: `EMA(close, 6) - EMA(close, 20)`;
- signal line: `EMA(MACD, 9)` by default for the PBA profile; period 10 remains available;
- early signal: MACD crosses bullish while EMA6 is still at/below EMA20, after a stable
  five-minute base, a rounded histogram turn and a firm micropivot recovery;
- confirmation: EMA6 crosses above EMA20 within 6 bars (configurable 1–24);
- low-risk gate: the reference close must be no more than `SCANNER_PBA_MAX_RISK_PCT`
  (default `1.25%`) above the recent base low;
- continuation quality: the existing 4-point score remains visible and filters a late EMA
  confirmation only when no PBA early alert was sent;
- evaluation: closed bars only;
- warm-up: 60 or more historical bars, always silent.

State flow:

```text
priming → waiting_macd → waiting_ema → confirmed
                         ↘ expired / invalidated → waiting_macd
confirmed → both MACD and EMA bearish → waiting_macd
```

The panel lets you add, pause, resume and remove tickers, choose signal period 9/10, set the
confirmation window and record the Daily/location context. It also supports a safe bulk import:
paste a ticker list or rich text copied from an AGU-PULSE screener, review the preview, and then
confirm the new setups. Existing symbols are skipped, duplicates are reported, and symbols are
never paused or removed automatically when they leave the screener.

The scanner keeps the raw sequence state internally. A PBA early alert requires an established
base low, three rising histogram readings into the cross, a green recovery through the previous
bar high, a close in the upper 35% of its range and risk within the configured limit. The
four-point continuation score remains diagnostic and `SCANNER_MIN_QUALITY` (default `3` of `4`)
can still admit a later EMA confirmation when the early geometry was absent. A ticker can
produce at most one accepted 620 sequence per New York session; filtered or invalidated raw
crosses no longer consume that session.

For one-click screener capture, drag the **Importar Screener PULSE con un clic** link from the
panel to Chrome's bookmarks bar. When clicked on any PULSE screener it reads the visible cards,
walks through pagination, and opens MarketScanner with the symbols in the preview. The final
import still requires the explicit confirmation button.

## Important data limitation

The free Alpaca feed is IEX, a single exchange. A TradingView chart may use consolidated SIP
data, so candle OHLCV and exact cross times can differ. Treat the scanner as an execution aid,
not an exact reproduction of every TradingView feed and not an order-execution system.

## Local verification

Requires Node.js. From PowerShell:

```powershell
npm install
npm run check
```

For local Worker execution, copy the example and fill it without committing credentials:

```powershell
Copy-Item ".dev.vars.example" ".dev.vars"
npm run db:migrate:local
npm run dev
```

Then open the local URL printed by Wrangler.

## Cloudflare deployment

These commands do not require Administrator privileges, but they create resources in your
Cloudflare account.

The D1 database ID in this checkout is already provisioned. On this workstation, the safest
completion path is the interactive helper: it reads Alpaca and `API_TOKEN` from the sibling
PriceWatch `.env`, prompts privately for the three values Cloudflare cannot export, uploads
all six secrets alongside the code, and removes its temporary secrets file.

```powershell
.\Complete-Deploy.ps1
```

Use the same Telegram bot token/chat ID as PriceWatch if both services should notify the same
conversation. Choose a new web password of at least 16 characters.

For a fresh Cloudflare account or manual deployment, use the steps below.

1. Authenticate Wrangler if necessary:

   ```powershell
   npx wrangler login
   ```

2. Create the independent D1 database:

   ```powershell
   npx wrangler d1 create market-scanner-620
   ```

   Put the returned `database_id` in `wrangler.jsonc`, replacing
   `REPLACE_WITH_D1_DATABASE_ID`.

3. Apply the schema:

   ```powershell
   npm run db:migrate:remote
   ```

4. Store secrets. The Alpaca and Telegram values may be the same ones used by PriceWatch, but
   Cloudflare stores them separately for this Worker:

   ```powershell
   npx wrangler secret put ALPACA_KEY_ID
   npx wrangler secret put ALPACA_SECRET_KEY
   npx wrangler secret put TELEGRAM_BOT_TOKEN
   npx wrangler secret put TELEGRAM_CHAT_ID
   npx wrangler secret put API_TOKEN
   npx wrangler secret put WEB_PASSWORD
   ```

   Use independently generated values of at least 16 characters for `API_TOKEN` and
   `WEB_PASSWORD`. Do not pass secrets as command-line arguments.

5. Deploy:

   ```powershell
   npm run deploy
   ```

6. Open the Worker URL, add one ticker, press **Ejecutar ahora** to prime it, then press
   **Probar Telegram**. A newly added ticker never alerts on a historical cross.

## Operations

The cron runs one minute after every 5-minute boundary on weekdays and immediately exits
outside the New York scanner window. The last 15:55 bar is processed at approximately 16:01.
Early-close sessions are included in the bundled 2026–2031 market calendar.
New or reset setups are warmed in bounded batches (`SCANNER_WARMUP_BATCH_SIZE`, default `3`)
so a large bulk import cannot exhaust a single Worker invocation. Deferred setups remain queued
and are initialized automatically by subsequent cycles without emitting historical alerts.
An explicitly forced cycle may complete this silent warm-up outside RTH; stale historical bars
may advance an already-initialized indicator silently, but they cannot create signals or leave a
pending stale sequence. The signal freshness threshold is controlled by `STALE_THRESHOLD_MIN`
and defaults to `10` minutes.
The enabled watchlist limit is controlled by `SCANNER_SETUP_LIMIT` and defaults to `120`.
The PBA entry risk limit is controlled by `SCANNER_PBA_MAX_RISK_PCT` and defaults to `1.25`.

Health states:

- **green:** credentials present, no delivery failures and fresh cycle state;
- **amber:** missing/stale market bars or an armed scanner that has not completed a cycle;
- **red:** cycle failure, overdue RTH cycle, missing credentials, pending event or Telegram
  dead letter.

Delivery attempts are bounded to three immediate tries. A failed event is retained as a dead
letter and is not silently retried forever.

## API

Every scanner endpoint accepts either the web session or `Authorization: Bearer <API_TOKEN>`.
Mutations from the web also require same-origin headers.

```text
GET    /api/scanner/health
GET    /api/scanner/setups
POST   /api/scanner/setups
POST   /api/scanner/import/preview
POST   /api/scanner/import
PATCH  /api/scanner/setups/:id
DELETE /api/scanner/setups/:id
GET    /api/scanner/events
GET    /api/scanner/deadletters
POST   /api/scanner/deadletters/:id/ack
POST   /api/scanner/run?force=1
POST   /api/scanner/test-notification
POST   /api/scanner/send-web-password
```

Example setup payload:

```json
{
  "symbol": "NVDA",
  "signalPeriod": 10,
  "confirmationWindowBars": 6,
  "note": "Pullback constructivo a EMA21 Daily"
}
```

Bulk import payloads use the same `signalPeriod`, `confirmationWindowBars`, and `note` fields,
plus `source` (for example `PULSE Leaders`) and `text` containing the copied screener content.
Call `/api/scanner/import/preview` first; the write endpoint requires the usual confirmation
header and commits all new setups atomically.

## Weekly Focus V1 — implementation and activation

**Production verified on 2026-09-23: two scheduled cycles and Telegram deliveries completed.** Weekly Focus consumes PULSE
leadership; it does not place orders, alter 620 setups or change PriceWatch/X-Relay. PULSE source
was not modified. The runtime fails closed unless enabled; wrangler.jsonc now enables it. Earlier D13-D16 handoffs in DECISIONS.md are
historical; D17 records the verified production activation.

### Inputs, policy and operation

- Published PULSE `GET /api/market`: version-1 EOD snapshot with private Sites authentication.
  The local-only `/api/briefing` remains supported but is not used in production. No duplicated leadership logic.
- Score = canonical PULSE leaderScore, 0-100. Provenance weights: RS 40%, trend 30%, structure 20%,
  liquidity 10%. Do not independently recalculate it from rounded component values. Relative volume,
  theme label, momentum, setup and extension remain inspectable inputs, not extra score bonuses.
- Leaders 10 / Actionable 5 / Emerging 5 maximum. ENTER >=75, KEEP >=70, DROP after two evaluated
  low observations. Incumbents retain slots; no weekly reset. Severe invalidation: weakening,
  below both 50/200 averages and trend quality <=30. Missing members reserve slots but are labeled
  stale, never actionable, and do not advance counters. Human review is needed for prolonged missing
  constituents or explicit universe/taxonomy changes; no inferred ticker substitution.
- Actionable: score >=70, setupQuality >=70, constructive21 FORMING/CONFIRMED, no weakening and
  extension <60. Emerging: non-member, score >=60, improving and fast rising. Fast riser: score +7
  or rank improvement >=5 with a positive score delta. Rank deltas require the same observed cohort.
- Uses the full canonical PULSE universe, including international symbols where present. No exchange
  inference or conversion into 620 setups. Per-ticker session-date and developing-bar checks apply.
- X-Relay/PriceWatch are not inputs in V1. Future X confirmation should be optional, provenance-dated,
  and <=5% only after an explicit scoring change; it must never replace canonical leadership.
- 620 confirmed events from the same date are annotated as "observed today", not current entry signals.
  They do not change leadership scores or override the extension filter.
- Existing Cron `1-56/5 * * * MON-FRI` remains unchanged. The separate Focus branch runs only after
  close +30 minutes and for a further 180 minutes, using America/New_York and the existing calendar.
  First typical run: 16:31 New York (17:31 ART in US summer, 18:31 ART in winter). Early closes use
  13:00. Data can be retried within that window, but date uniqueness permits one committed result.
- Four new tables in the existing DB: weekly_focus_state/history/outbox/runs. State, snapshot and
  message commit atomically. Revision guards reject overlapping writers. History uses one snapshot
  per successful session; diagnostic runs record each eligible attempt. Retention is currently manual.
- One Telegram send attempt per outbox claim prevents automatic replay after ambiguous acceptance.
  Failed/sending deliveries require manual review. Pending committed messages can recover during the
  same session window. Older pending messages are visible in status but are not sent automatically.
  The existing 620 retry policy is unchanged. Telegram cannot guarantee exactly-once remote delivery.

### Configuration

| Name | Purpose / default |
| --- | --- |
| WEEKLY_FOCUS_ENABLED | Currently `true`; only literal `true` activates |
| PULSE_BRIEF_URL | Published PULSE HTTPS `/api/market` URL in wrangler.jsonc |
| PULSE_BRIEF_API_TOKEN | Only needed for optional `/api/briefing`; not configured or used in production |
| PULSE_SITES_AUTHORIZATION | Configured production secret for private Sites gateway Bearer authentication |
| WEEKLY_FOCUS_CHAT_ID | Optional destination override; defaults to existing TELEGRAM_CHAT_ID |
| WEEKLY_FOCUS_TOPIC_ID | Optional positive integer Telegram topic ID |
| WEEKLY_FOCUS_CONFIG | Optional JSON object; unknown keys rejected |

Config keys/defaults: leaders=10, actionable=5, emerging=5, enter=75, keep=70, dropDays=2,
persistentDays=5, fastScore=7, fastRank=5, emergingMinimum=60, extension=60, setupMinimum=70,
invalidTrendMaximum=30, delayMinutes=30, windowMinutes=180. Counts are capped at 10/5/5 for
compact delivery. Thresholds are deterministic policy defaults, not empirically proven trade rules.
No new packages, bots, Workers, databases, KV namespaces or service bindings are required.

### Inspection

Existing Bearer/session authentication protects all three read-only routes:

- GET /api/scanner/weekly-focus — current snapshot, components, reasons, flags and counters.
- GET /api/scanner/weekly-focus/history?limit=20 — newest-first snapshots, limit 1-100.
- GET /api/scanner/weekly-focus/status — enablement, recent run outcomes and delivery states.

Run logs include start/completion, counts, duration and bounded safe error details. Provider bodies,
URLs with credentials and transport errors are not stored in Focus diagnostics. Missing migrations or
storage failure return an explicit 503 on inspection. No force-run or public mutation endpoint exists.

### Verified locally, 2026-09-20

`npm run check`: 159 tests across 24 files, TypeScript and Wrangler 4.120.1 dry build passed.
The repo has no standalone lint script. Tests include real local D1 transactions and mocked HTTP,
concurrency, rollback, source failure/recovery, partial/malformed inputs, DST, holiday/early close,
private inspection, topic routing, send-before/after-commit ordering and duplicate prevention.
The 620 regression suite passed; PriceWatch/X-Relay and PULSE were not modified.
No real Telegram message was sent. The current D1 migration has only run in offline test databases.

Observed activation blockers: the live PULSE URL responds HTTP 401 HTML without authentication
(private Sites gateway). Sites metadata reports custom access. Wrangler's read-only secret listing
shows the six existing MarketScanner secrets and no PULSE secret. A successful authenticated
server-to-server response has NOT been verified. Do not make PULSE public as a workaround. Do not
assume an interactive/short-lived Sites credential is suitable for unattended production; verify its
supported lifetime and renewal before installing it. No credentials were printed or persisted.

### Original deployment checklist (historical; see activation record below)

1. Establish authorized unattended access through private Sites AND the PULSE application guard.
   Verify a genuine EOD response including constituent dates, not merely HTTP 200 or an HTML login.
   Configure matching secrets through Cloudflare's secret UI or interactive `npx wrangler secret put
   PULSE_BRIEF_API_TOKEN` and, if appropriate, `npx wrangler secret put PULSE_SITES_AUTHORIZATION`.
   Never paste secret values into chat, commit them, or pass them in command arguments.
2. Review/apply additive `migrations/0002_weekly_focus.sql`: `npm run db:migrate:remote`.
   New tables only; no deletion/migration of scanner state. If an earlier D15 draft was applied
   manually outside this task, reconcile migration history first: D16 adds weekly_focus_runs.
3. Deploy disabled: `npm run deploy`. Use the ordinary deploy flow after verifying existing secrets;
   the six-secret Complete-Deploy helper is not the Focus credential setup path.
4. Verify private GET endpoints, then enable WEEKLY_FOCUS_ENABLED in wrangler.jsonc, configure the
   desired chat/topic and deploy the reviewed configuration. Activation/deploy still needs authorization.
5. Observe the first post-close cycle through status and confirm delivery once. If delivery is sending
   or failed, check Telegram before any manual recovery. Do not reset it automatically.

Rollback: deploy the prior Worker or disable Weekly Focus and redeploy. Preserve additive tables,
Focus history and all scanner state. Do not drop the database or reverse unrelated migrations.
No commit, push, deployment, production migration or credential changes have been performed.

### Simulated example (synthetic fixtures, not market recommendations)

A two-session simulation on 2026-09-17/18 produced:

```text
🔥 WEEKLY FOCUS — 2026-09-18
LEADERS
1. SNDK 91
2. PLTR 88
3. NET 86
4. MU 84
5. CRWD 82
6. TWLO 80
ACTIONABLE: NET, MU, CRWD, TWLO, LITE
EMERGING: LITE
AGREGADOS: MU, TWLO
FAST RISERS: MU 74 → 84; TWLO 72 → 80; LITE 61 → 70
EXTENDIDOS: SNDK, PLTR
```

Official runtime references: [D1 transactions](https://developers.cloudflare.com/d1/worker-api/d1-database/),
[Cron UTC semantics](https://developers.cloudflare.com/workers/configuration/cron-triggers/),
[Telegram topics](https://core.telegram.org/bots/api#sendmessage).

### Complete cross-repository change inventory

MarketScanner modified: `.dev.vars.example`, `DECISIONS.md`, `README.md`, `src/calendar.ts`,
`src/index.ts`, `src/notify.ts`, `src/types.ts`, `wrangler.jsonc`.
MarketScanner added: `migrations/0002_weekly_focus.sql`, `src/weekly-focus-config.ts`,
`src/weekly-focus-cycle.ts`, `src/weekly-focus-engine.ts`, `src/weekly-focus-message.ts`,
`src/weekly-focus-pulse.ts`, `src/weekly-focus-storage.ts`, `test/weekly-focus-cycle.test.ts`,
`test/weekly-focus-engine.test.ts`, `test/weekly-focus-pulse.test.ts`,
`test/weekly-focus-storage.test.ts`.
PULSE MODIFIED: NO. Relevant inspected PULSE files and exact field mappings are recorded in D13;
reused endpoint is `/api/briefing`, backed by `/api/market` and `buildLeadershipSnapshot`.
Cross-repository type contract mirrors `LeadershipSnapshot`/`LeadershipStockMetric` via a validated
consumer projection; there are no runtime imports from the sibling repository.

Final authentication audit: an existing private Sites service credential is available; no rotation
is needed or was attempted. PULSE's production environment listing is empty, so its application
PULSE_BRIEF_API_TOKEN must be newly configured on both sides. This is the concrete remaining
activation gate, together with migration/deployment approval. No credential values were disclosed.


### Production activation — 2026-09-20 (authoritative)

User explicitly authorized credential configuration, migration and activation. The deployed PULSE
version 176 (e30e435617ba55ee2bcb63d20a5fcd108edb0133) differs from the locally audited source:
`/api/briefing` is absent and returns fallback HTML. Published `/api/market` exposes the same
leadership contract and works through the existing Sites private gateway credential.
The adapter now supports this authenticated route on *.chatgpt.site, without application Bearer.
Its timeout is 90 seconds after observing the live cold snapshot response. Neither anonymity nor
an HTML HTTP 200 is treated as a valid snapshot.

The shared application secret was briefly configured on PULSE, then removed when found unnecessary.
The original saved PULSE version was redeployed to apply/revert that configuration; final environment
entries are empty as before, code version 176 is unchanged, and custom/private access is preserved.
The existing Sites credential was reused, not rotated, and stored only as MarketScanner's
PULSE_SITES_AUTHORIZATION. No PULSE_BRIEF_API_TOKEN is installed on MarketScanner.

Live authenticated source check: HTTP 200 JSON, session 2026-09-18, HEALTHY, 267 valid tickers,
99% combined coverage, zero rejected rows. Local evaluation of that real snapshot generated
Leaders DELL, TEAM, VLO, FTNT, HPE, MPC, RNG, CRWD, HNGE, OKTA; Actionable FTNT, RNG, HNGE,
TWLO, PANW. This validation was not persisted as a production run and was not sent to Telegram.

Migration 0002 applied successfully to remote D1. Disabled deploy:
ff41276b-6934-4d0a-afdc-3a8250fdf16a. Enabled deploy:
7c3c2442-6d84-4e5b-966f-90427342e6db. Worker URL:
https://market-scanner-620.agu-tools.workers.dev

Authenticated live checks: /weekly-focus HTTP 200 revision 0, /weekly-focus/status HTTP 200
with enabled=true and runs=0, scanner health HTTP 200 green. Scanner revision 2137, state size
19332 bytes and 15 setups remained unchanged. Existing bot/chat retained; no topic override.
Full check passed after adapter change: 160 tests / 24 files, TypeScript and dry build.
First scheduled run expected 2026-09-21 from 17:31 ART, only after current EOD inputs pass validation.
Actual scheduled fetch and Telegram acceptance remain unverified until that run; none was forced.

To roll back activation, set WEEKLY_FOCUS_ENABLED=false and deploy. Preserve the additive tables
and credential. Prior pre-Focus Worker version: 58f710bd-7dfe-4636-9145-e401023403e3; restoring it
also removes Focus routes. Source changes remain uncommitted; no Git push was performed.


### Production incident resolved — 2026-09-23

The initial implementation used fetch redirect:error. Node accepted it, but the Cloudflare
Workers native Request constructor throws TypeError before any network request: only follow
and manual are supported. Plain fetch mocks did not exercise this runtime constraint.
Corrected to redirect:manual; non-2xx responses, including redirects, fail closed without
forwarding credentials. No routing compatibility flag or credential rotation was needed.
Added a native workerd Request regression and safe status/provider-code diagnostics.

Authenticated GET /api/scanner/weekly-focus/source-status checks source availability without
writing state or sending messages. POST /api/scanner/weekly-focus/run requires existing auth,
session-origin checks where applicable and x-market-scanner:confirm; it still enforces enablement,
calendar/window and date idempotency. It does not bypass the schedule guard or replay messages.

Live verification on 2026-09-23: cycle 2026-09-22 21:11:05Z completed (267 evaluated, 264 valid,
3 rejected) and Telegram accepted one send attempt. Cycle 2026-09-23 20:31:05Z also completed
(267 evaluated, 264 valid, 3 rejected), with 10 Leaders / 5 Actionable / 5 Emerging and one
accepted send attempt. Both outbox dates are delivered; latest Focus revision is 2. Today's
membership changes: zero added, zero dropped. Scanner health HTTP 200 green, revision 2378.
No manual duplicate summary was sent. Acceptance is confirmed by Telegram's API, not human read status.

Fix deployment: 38862d6f-777d-426e-93c0-f8b496203f4c. The earlier generic error is retained
only in historical failed run records. Full check after the fix passed 162 tests / 25 files,
TypeScript and build; the subsequent run-endpoint guard test passed with the 22-test cycle suite
(163 total test cases now present). Source changes remain uncommitted. PULSE was not changed
for this repair. The earlier Wrangler D1 administrative error did not block Worker deployment;
verification used the authenticated production inspection API.
