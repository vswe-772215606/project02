@STATE.md
@docs/UI_UX_RULES.md

<!-- The two files above are IMPORTED, not referenced: they are in context on
     every turn. STATE.md is where this project currently stands. UI_UX_RULES.md
     is the source of truth for every visual and interaction decision — when a
     screenshot looks wrong, name the rule it breaks, and if no rule covers it,
     ADD ONE to that file before changing code.

     Reference docs, read on demand (too large to carry every turn):
       docs/CURRENT_WORKFLOW.md  - what the system actually does. Read this
                                   before answering any "how does X work".
       docs/AUDIT_FINDINGS.md    - 145 open findings, 11 BLOCKER / 18 CRITICAL.
       docs/POS_STANDARDS.md     - the audit rubric; cite its IDs in findings. -->

# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Work in flight — read this first (2026-11-29)

**Several branches are live at once.** Know which one you are on before changing anything.

| Branch | What it is | State |
|---|---|---|
| `feat/auto-update` | v0.1.4, the build the **customer runs** (money rules spec, "Base") | Not pushed while the update feed is down (`docs/UPDATE_FEED_RUNBOOK.md` §2.5). |
| `fix/server-money-guards` | Slice 1, PRD 14 | Built; `feat/money-rules` is built on it. |
| `feat/money-rules` | The money rules programme (`docs/superpowers/specs/2026-09-30-money-rules-design.md` §7) | Wave 1 is P7 discount-qaytim, P1 guards-2, P2 trading-day, merged in that order; the plans are `docs/superpowers/plans/2026-10-02-money-*.md`. |
| `feat/web-platform` | Electron → web migration | Unchanged: `apps/master` deliberately does not build there; the demo runs from `../project02-demo`. |
| `feat/money-rules-build` | All seven money packages built on one branch (P7, P1, P2, P3, P4, P6, P5; the sibling branches `-p2` and `-p3` are its working lanes) | Built and gated; not merged to `main`. Not built: the printed bill's new layout (needs a Windows build of `receipt.exe`). Closing the day (P5) and the final whole-branch review's fixes are described in `docs/CURRENT_WORKFLOW.md` §5 and §9; the version is 0.2.0, built by hand (`docs/UPDATE_FEED_RUNBOOK.md` §3.3), with release notes in `docs/RELEASE_NOTES_0.2.0.md`. |
| `main` | Do not target | The same commit as `feat/money-rules` (`09441a3`, fast-forwarded 2026-10-06); `feat/money-rules-build` is ahead of both. |

The money plans are built package by package on one branch, `feat/money-rules-build`, in the merge
order above; `STATE.md`, the ledger in `.superpowers/sdd/<plan>/progress.md` and `git log` say what
is built.

⚠ **A stale Prisma client fakes a 50th type error.** `node_modules/.prisma/client` is shared across
branches and `feat/web-platform` generates it from a **PostgreSQL** schema. After any branch switch,
run `pnpm exec prisma generate --schema prisma/schema.prisma` from `apps/master` before trusting a
typecheck count. The floor here is **42** (45 when the money rules build started, 47 until
2026-10-20, when `fix/money-walkthrough` gave the receipt builder a structural input type; 49 until
2026-08-18, when a real `DiscountCreateInput` error in `discount.service.ts` was fixed while
removing percent discounts, and 48 until `fix/server-money-guards` removed the `loginPin` argument
error).

**The demo runs from its own worktree.** `../project02-demo` is pinned to `feat/web-platform` and
runs as its own compose project (`docker compose -f compose.dev.yaml -p chayxana-demo up -d`), so
the demo and this branch cannot break each other. Do not run the demo from this directory.

### The hardware, corrected

Site photographs from 2026-08-16 disproved the constraint the whole design was argued from. What is
actually true:

- **Every till has a full physical keyboard**, at least one with a numeric pad, and a mouse cursor
  is on screen. A typed amount, Enter to confirm, Escape to cancel — all fair game, and as of
  2026-08-18 amounts on the confirm ticket accept typing.
- **The panel is smaller than 1366×768** and the app runs windowed, so the usable viewport is
  smaller still. A browser audit at 1236×623 found real clipping the 1366 gallery frame hides.
- **Still true:** touch is a primary input, the operator stands, the reader is often an older
  owner. The 48/56/66px targets and 12/13/17px type floors stay.
- **Still a rule:** hover must never be the *only* route to anything. There is no tooltip in this
  renderer and there should not be one.

`docs/design/BLOCKS_C1.md` was corrected on 2026-08-18. `docs/design/RENDERER_REBUILD.md` still
carries the old "no keyboard" line — distrust that file on hardware.

## Project

Chayxana POS — single-location Uzbek chayxana (teahouse). pnpm monorepo with three apps: a Windows Electron admin/server (`master`), an Electron desktop waiter app (`order`), and an Expo React Native waiter app (`mobile`). There is no separate kitchen app — the admin on the master desktop is the single point of order approval and payment. LAN-only; the master is the API + Socket.io server at a static IP (e.g. `192.168.1.50:4000`). All user-facing strings are in Uzbek.

Source-of-truth docs (read these before non-trivial changes):
- **`docs/superpowers/specs/2026-09-30-money-rules-design.md` — the money rules Barkamol settled on 2026-09-30 (D9–D21, D3 and D4 confirmed), mostly built on `feat/money-rules-build`.** Cash-only Kassa, a 05:00 trading day closed by a cash count, one vocabulary (Sotuv, Kirim, Chiqim, Xarajat, Foyda). Read it before changing any money figure; where it disagrees with an older doc, it wins. Its §4 server guards (slice 1, `docs/prd/14-server-money-guards.md`) are built on `fix/server-money-guards`; the 05:00 trading day (D11) is built on `feat/money-rules-build-p2` (`server/lib/time.ts`: every day, month and "today" goes through `tradingDay*`); the ledger (P3: one vocabulary, cash-only Kassa, ADMIN sees profit — except the printed bill's new layout, which needs a Windows build of `receipt.exe`), the expense form and corrections (P4) and waiter payouts and write-offs (P6) and closing the day with a cash count, with the owner's report at the close (P5), are built on `feat/money-rules-build`.
- **`docs/CURRENT_WORKFLOW.md` — START HERE.** Code-verified snapshot of what the system actually does: the money path, order state machine, count-based inventory/COGS, finance formulas, API surface, socket wiring, ranked known defects, and an explicit list of which other docs to distrust. Where any doc disagrees with it, it wins.
- **`docs/AUDIT_FINDINGS.md` — 145 open findings (11 BLOCKER / 18 CRITICAL), audited 2026-08-03 against `docs/POS_STANDARDS.md`. §8 is a live remediation tracker — a fix pass is IN PROGRESS; read §8 before starting work so you don't redo or skip a step.** §1 explains the systemic issue (no detective controls) that ties the top findings together.
- `docs/POS_STANDARDS.md` — the audit rubric: 60 ID'd requirements from the Keurmerk POS reliability standard, Uzbek fiscal law (КМ РУз №943), and WCAG 2.2. Cite these IDs in any new finding.
- `docs/PRD_FOUNDATION.md` — scoping input for a forthcoming PRD over four areas: inventory, finance, calculations, UI/UX. Groups the audit findings by subsystem into numbered requirements (`INV-*`, `FIN-*`, `CALC-*`, `UX-*`). **§7 is the handoff — start there; its top note now says §1 (inventory, including §1.9/§1.10 and `O-1`…`O-4`) is superseded by the count-based inventory design (`docs/superpowers/specs/2026-08-13-count-based-inventory-design.md`)** — don't design inventory or costing from §1 anymore. §2–§4 (finance, calculations, UI/UX) remain live inputs. **§8 lists constraints that must not be "fixed"** — read it before changing any finance formula.
- `docs/agent-plans/00-shared/decisions.md` — product/domain intent (roles, order lifecycle, bill math) and v1 scope exclusions. Labelled "locked", but **several claims have drifted from the code** — see `CURRENT_WORKFLOW.md` §12 before relying on it. Don't change it without explicit instruction.
- **`docs/design/RENDERER_REBUILD.md` — START HERE for any work in `apps/master/src/renderer`.** Status and handoff for the Blocks C1 rebuild on branch `feat/c1-design-system`: what the renderer is now, how to view it without Windows, which typecheck commands are real and which pass vacuously, and the open items that need a decision rather than a fix.
- `docs/design/BLOCKS_C1.md` — the renderer design system and the authority on it. No borders, radius, shadows, accent bars or hover; separation is a 2px seam and state is the fill. Type floors: 12px labels / 13px text / 17px money. Target hardware is a **1366×768 touchscreen — no mouse, no hover, no keyboard in normal use**; any change assuming a pointer is wrong for this product.
- `docs/UI_UX_LAYOUT_AUDIT.md` — 158 findings against the **pre-rebuild** renderer. Rationale for the rebuild, not a live tracker; its counts are stale and it has not been re-run.
- `docs/agent-plans/00-shared/conventions.md` — code style and naming. Current.
- `docs/FINANCE_IMPLEMENTATION_SPEC.md` — finance module spec. Current.
- `docs/PROJECT_TECHNICAL_OVERVIEW.md` — system overview; partly historical, verify before relying.
- **`docs/UPDATE_FEED_RUNBOOK.md` — read before cutting a release.** The master app auto-updates
  from an HTTPS feed on avtobron. Covers the one-time server setup, how to cut and publish a
  release, how to roll one back, and how to test the feed without touching the server.

## Commands

Run from repo root unless noted. Node ≥20, pnpm 9, packageManager pinned.

```bash
pnpm dev:master      # Electron-vite dev for master (admin UI + API server on :4000)
pnpm dev:order       # Electron-vite dev for the desktop waiter app
pnpm dev:mobile      # expo start (use tunnel mode — see "Mobile dev" below)
pnpm build:master    # production build (runs prepare-prisma-package first)
pnpm build:order
pnpm typecheck       # tsc -b — the ONLY command that checks apps/master/src/main.
                     # `tsc -p tsconfig.json` there compiles nothing (solution-style
                     # config: files:[] + references), so a green run from it is vacuous.
                     # Currently 42 errors, all in src/main, all pre-existing. (Was 51;
                     # feat/remove-walkout dropped it deleting markWalkout out of
                     # orders.controller.ts and the walkout table out of pdf-report.ts;
                     # fix/server-money-guards dropped it to 47 when the loginPin rewrite
                     # removed a `User | undefined` argument error in auth.service.ts;
                     # fix/money-walkthrough dropped it to 45 on 2026-10-20 when the
                     # receipt builder took a structural input type.)
pnpm lint            # noop in most packages today
```

Master-specific (run inside `apps/master/`):
```bash
pnpm prisma:generate                       # regenerate Prisma client
pnpm exec prisma migrate dev --name <name> # create + apply a migration
pnpm exec tsx prisma/seed.ts               # seed dev.db
pnpm exec tsx scripts/smoke-e2e-flow.ts    # end-to-end flow — HTTP against a running server
pnpm exec tsx scripts/smoke-stock-count.ts # count-based stock invariants — same (HTTP)
pnpm exec tsx scripts/smoke-finance-pnl.ts # P&L + cash-drawer math — same (HTTP)
pnpm run typecheck:renderer                # renderer only
pnpm run typecheck:gallery                 # gallery fixtures vs the real API types
pnpm gallery:page                          # browser preview of all 15 screens at 1366×768
pnpm exec electron-vite build              # production renderer + main build
pnpm package:win                           # NSIS installer (Windows) — UPGRADES an existing install
pnpm package:win:next                      # side-by-side installer — installs BESIDE one (see below)
pnpm build:printer                         # cross-build receipt.exe via mingw (Linux)
pnpm build:printer:win                     # build receipt.exe via MSVC (Windows)
```

Single-file typecheck: `pnpm --filter @chayxana/<app> typecheck`.

**Vitest is configured** (`pnpm test` / `pnpm test:watch` in `apps/master`) — added on
`fix/customer-feedback`, currently **1147 tests over 104 files** (on `feat/salary-range`; 1133 before it) (the waiter apps' pure tests included; the list below is the original core, not every file): `format`, `payment-legs`,
`server-port`, `navigation`, `updater-view`, `updater.store` and `confirm-result` in the renderer,
plus `updater-state`, `updater-messages`, `money-input`, `pin-lockout`, `sqlite-url`,
`errorHandler` and `alert.service` (Telegram mocked) in the main process, and since 2026-10-20
(`fix/money-walkthrough`) `expense-contribution`, `debt-ledger-row`, `client-order-line`,
`trading-day-schema` and `receipt-builder` — the pure rules behind the money fixes. `vitest.config.ts`
includes `src/main/**/*.test.ts` as well as `src/renderer/**/*.test.ts` — added on
`feat/auto-update`, which put the first testable pure logic in `src/main`.
It covers pure modules only; there is no component testing.

**The finance e2e suite** (`apps/master/e2e/`, its own `vitest.e2e.config.ts`, 604 tests in 38
files, 620 in 39 on `feat/salary-range`, whose `31` is waiter pay for a range of days: 613 pass and the same 7 fail; 621 on `feat/cancel-service-charge`, where `08` gained the admin taking Xizmat haqi off a sent bill; `29` holds the guards from the 2026-12 production audit; `90`–`93` are the 2026-10-20 money walkthrough, a hand model with round numbers for every
money action) is separate from `pnpm test`: each file boots the real Express app in-process on its own copy of a
freshly migrated SQLite and drives it over HTTP. Run it in the Docker harness (`NO_COLOR` because the
image sets `CI=1` and vitest colours the summary):

```bash
docker compose -f compose.dev.yaml -f compose.e2e.yaml -p <project> up -d
# the first start installs dependencies; wait until the container says it is ready
until docker exec <project>-master-dev-1 test -f /tmp/ready 2>/dev/null; do sleep 5; done
docker exec -e NO_COLOR=1 -w /app/apps/master <project>-master-dev-1 \
  pnpm exec vitest run --config vitest.e2e.config.ts
```

Every project binds host ports 4020 and 5199, so only one runs at a time: bring the other down
first.

**7 of the 604 fail on purpose** (at the time of writing, 2026-11-29, on
`feat/money-rules-build-p3`; each lane measured 7 failing, the merged branch's full run is not recorded):
the four "whole so'm as JSON numbers" tests (money goes out as strings), the 403 on cancelling a closed
bill, the "portions per bill" rounding pin and the `[issue 14]` bill-register sum (Naqd + Karta + Qarz
against Sof) — so judge a change by which tests flip, never by a green run. The names are in
`.superpowers/gates/e2e-floor-failed.txt`. `e2e/prod-forensics.ts` is the read-only diagnostic for a
copy of the till's database (STATE.md).

Everything else is verified by the `scripts/smoke-*.ts` family (some run in-process against a throwaway SQLite; the three above, plus `smoke-summary-report.ts`, drive a **running** server over HTTP instead — see the Docker harness below) plus manual flows. Note: `tsc -b` does not typecheck anything under `scripts/` (`npx tsc --listFiles -p tsconfig.main.json | grep -c "/scripts/"` → `0`) — every script here is entirely untypechecked; running it is the only check it gets.

⚠ Not all scripts are live. Several `simulate-*.ts` scripts carry pre-v0.1.3 expectations and fail against current behaviour. **`scripts/smoke-cashflow-reversal.ts` is destructive and unguarded** — it runs in-process against whatever `DATABASE_URL` points at (not HTTP, despite sitting next to the HTTP-driven smokes above), and its cleanup step is `deleteMany({})` with no `where` clause against `Payment`, `Expense`, `Order`, `ExpenseCategory` and `User` — every row in each. Its header comment assumes a dedicated throwaway SQLite file; nothing in the code enforces that. Never run it against `dev.db` or the Docker harness's shared database. It also currently fails outright against the live schema, independent of this hazard — see `docs/CURRENT_WORKFLOW.md` §13. Read a script before trusting a green run.

### Build variants — where the database lives

`src/main/app-identity.ts` is the single place that decides what a build calls itself. It matters
because **Electron derives `userData` from `app.getName()`, and the SQLite database is
`<userData>/data/master.sqlite`** — so the app's name *is* the database path.

That name is **`@chayxana/master`**, the `name` field of `package.json`. It is **not**
`build.productName` ("Chayxana Master"): `productName` under `build` is electron-builder config,
read only when packaging, and Electron never sees it (there is no top-level `productName`).
Verified against `app-builder-lib/out/appInfo.js` — electron-builder does not rewrite the packaged
`package.json`. So the live database is at `%APPDATA%\@chayxana\master\data\master.sqlite`.

⚠ Two consequences. First, **renaming `build.productName` alone does not separate two installs** —
it moves the install directory and the Start Menu entry while leaving both builds on the same
database. Second, **`installer.nsh`'s database-wipe prompt cannot fire**: it tests
`$APPDATA\${PRODUCT_NAME}\data\master.sqlite`, i.e. `%APPDATA%\Chayxana Master\...`, which no build
has ever written. `AUDIT_FINDINGS.md` `C-2` overstates the risk on that basis; the prompt is dead
code, not a live hazard. Third, **electron-builder's own uninstaller knows the production data
directory by name**: it is handed `APP_PACKAGE_NAME` = package.json `name` with `/` as `\`, i.e.
`@chayxana\master`, and runs `RMDir /r "$APPDATA\${APP_PACKAGE_NAME}"` when app data is to be
deleted (`nsis.deleteAppDataOnUninstall`, or `--delete-app-data` on the uninstaller). Both are off,
`electron-builder.next.js` refuses to build if the first is turned on, and `installer.next.nsh`
redefines `APP_PACKAGE_NAME` to the trial's own userData name so the trial's uninstaller cannot
name the till's directory at all.

**Which install an installer upgrades is decided by the Uninstall registry key, a GUID derived
from `appId`.** A re-run of the `next` installer finds and replaces only a previous `next` install;
production sits under another key and is never addressed. Its "Failed to uninstall old application
files … 2" (seen on the till on 2026-10-21) means the previous *trial* copy could not be renamed
away — exit code 2 is electron-builder's uninstaller aborting on a busy file — usually because the
trial app, an Explorer window on its folder, or an antivirus scan still held a file. Close the
trial (or uninstall it from Apps & features, which removes only the trial) and run the installer
again.

| | `production` (default) | `next` (`pnpm package:win:next`) |
|---|---|---|
| app name → userData | untouched (`@chayxana/master`) | `chayxana-master-next` |
| appId | `com.chayxana.master` | `com.chayxana.master.next` |
| productName / shortcut / Apps & features | Chayxana Master | Chayxana Master (Yangi) |
| executable / install dir | `Chayxana Master.exe` in `C:\Program Files\Chayxana Master` | `Chayxana Master Yangi.exe` in `C:\Program Files\Chayxana Master Yangi` (`executableName`, 2026-10-21; the first trial build landed in `@chayxanamaster`, and a till that still has it keeps that directory until the trial is uninstalled once) |
| Uninstall registry key | GUID of `com.chayxana.master` | GUID of `com.chayxana.master.next` |
| port | 4000 | 4100 |
| firewall rule | `Chayxana Master (TCP 4000)` | `Chayxana Master (Yangi) (TCP 4100)` |
| NSIS hooks | `installer.nsh` | `installer.next.nsh` (no wipe prompt) |

`production` deliberately does **not** call `app.setName()` at all — the call is dead-code
eliminated from that bundle, so its behaviour is byte-identical to the shipped v0.1.x builds and an
upgrade cannot lose the existing database. Only `next` renames itself.

The variant is a **build-time** choice (`CHAYXANA_VARIANT=next`, baked in by
`electron.vite.config.ts`), never a runtime setting — a toggle that can move the database is a
toggle that can lose it. The CI workflow takes it as a `workflow_dispatch` input; tag pushes always
build `production`.

Waiter clients default to `:4000`, so a `next` master needs the order app and mobile pointed at
`:4100` by hand.

### Shipping a release

The master app auto-updates. `docs/UPDATE_FEED_RUNBOOK.md` is the authority; the short version:

1. Bump `version` in `apps/master/package.json` and merge it. A tag whose binary carries the
   old version updates nothing and reports no error — CI fails the tag build rather than allow it.
2. `git tag v0.1.4 && git push origin v0.1.4`. `.github/workflows/build-windows.yml` builds on
   Windows and attaches `.exe`, `.exe.blockmap` and `latest.yml` to the GitHub Release.
3. `deploy/publish-update.sh 0.1.4` — a person runs this, by hand, to push the Release to
   `https://updates.mutallib.uz/chayxana/master/production/` on avtobron. Nothing in CI touches
   the server: the electron-updater `generic` provider is download-only.

Rollback is one command against the feed (runbook §4) and stops the spread; it does not revert a
till that already updated. The `next` variant deliberately has **no** feed — see
`src/main/app-identity.ts` and `electron-builder.next.js` before changing anything near it.

### Headless dev server (Docker)

Non-Windows dev hosts don't run Electron, so `dev:master` can't provide the server the HTTP smokes
above need. `compose.dev.yaml` builds a container that installs, migrates, and runs
`scripts/serve-headless.ts` — the same Express + Socket.io server `main/index.ts` starts, minus the
Electron shell, Telegram bot, mDNS, scheduler, and printer init — on `localhost:4000`.

```bash
docker compose -f compose.dev.yaml up -d
# fresh seed:
docker compose -f compose.dev.yaml exec master-dev bash -lc \
  "rm -f apps/master/prisma/dev.db && pnpm --filter @chayxana/master exec prisma migrate deploy && pnpm --filter @chayxana/master exec tsx prisma/seed.ts"
docker compose -f compose.dev.yaml restart master-dev
docker compose -f compose.dev.yaml exec master-dev pnpm --filter @chayxana/master exec tsx scripts/smoke-stock-count.ts
docker compose -f compose.dev.yaml down
```

## Architecture

### Master (`apps/master/`)
Electron app where the **main process hosts the Express + Socket.io server**, and the renderer is the admin desktop UI. The same binary serves API clients from the order desktop app and mobile.

- `src/main/index.ts` — Electron bootstrap. Acquires single-instance lock, sets up Prisma runtime (`prisma-runtime.ts`), bootstraps packaged SQLite (`sqlite-bootstrap.ts`), then starts the HTTP server before opening the BrowserWindow. Heavy startup logging into `userData/`.
- `src/main/server/` — backend in layered style:
  - `routes/*.routes.ts` → `controllers/` → `services/*.service.ts` → `repositories/` (only place that touches Prisma).
  - `socket.ts` — Socket.io rooms `admin`, `waiter:{userId}`, and `all` (every authenticated socket joins `all`, for menu/availability broadcasts). There is no `kitchen` room. Notification-only pattern: server emits minimal IDs; clients re-fetch via REST and use the event to invalidate TanStack Query caches.
  - `lib/prisma.ts` — the one `PrismaClient`, opened through **one SQLite connection**: `lib/sqlite-url.ts` adds `connection_limit=1` to `DATABASE_URL`, and `transactionOptions.maxWait` is 10 s because a `$transaction` now waits for that connection (PRD 14 G7). The client logs `[prisma] client created: one SQLite connection (…)` once (`runtime.log` on a till). Never call `getPrisma()` inside a `$transaction` callback — use `tx`: the query waits for the connection its own transaction holds and fails as P2028 at the transaction's timeout. `printBill` takes no transaction for the same reason, and `requireAuth`'s session touch writes at most once a minute, since on one connection every write's disk sync holds up the reads behind it.
  - `middleware/` — auth (Bearer token, single-device sessions), error handler that maps `AppError` (see `lib/errors.ts`) to `{ error: { code, message, details } }` and a failed zod schema to a 400 `VALIDATION`.
  - `printer/` + `print.service.ts` — spawns `resources/bin/receipt.exe` (C++/Win32 ESC/POS) via `execFile`, serialized through a `p-queue` mutex so concurrent jobs don't collide on the physical printer. Only `BILL` / `BILL_REPRINT` types remain. Confirm prints after its transaction commits, never inside one.
- `prisma/schema.prisma` — SQLite-backed schema. Core models: `User`, `Session`, `Category`, `MenuItem`, `Combo`, `Table`, `Order`, `OrderLine`, `StockEntry`, `Payment`, `Expense`, `Debt`, `AuditLog`, `PrintJob`. `Ingredient`/`Recipe`/`Purchase`/`Stocktake`/`Waste` models remain in the schema for historical data but have no live code paths — inventory is count-based on `MenuItem` (see `docs/superpowers/specs/2026-08-13-count-based-inventory-design.md`). "One active order per table" is enforced **in the service, not the database**: migration `20260607041034` rebuilt the `Order` table and did not recreate the partial unique index, so since `fix/production-audit-2026-12` `createDraft` and `transfer` check `tableRepo.findActiveOrderId` inside their own transaction (one SQLite connection, so nothing runs between the check and the write) and answer 409 "Bu stolda ochiq buyurtma bor". The index (`one_active_order_per_table`) is put back by `ensureOpenOrderIndex` (`repositories/order-index.repo.ts`) at every packaged start and in the e2e harness — not by a migration, because Prisma cannot declare a partial index and the next rebuild of `Order` would drop it again; it is skipped, and logged, while two open orders share a table. **Taking something off a SENT order is the admin's** (`decisions.md`): a waiter's cancel, line removal or quantity cut on a SENT order answers 403 unless the owner-only setting `waiter_sent_edits` is `true` (`lib/sent-order-rule.ts`; the waiter apps read `GET /api/me/rules`).
- `src/renderer/` — React 19 + Vite + Tailwind, React Router, TanStack Query for server state, Zustand for local UI state. (Root `pnpm.overrides` pins react/react-dom to 19.1.0 workspace-wide; `apps/order/package.json` still *declares* ^18.3.0 but the override wins.) Rebuilt on the **Blocks C1** design system — `components/blocks/` holds the primitives, `components/layout/` the `Screen` + `Panel` + `NavRail` shell. Every app page composes `Screen`; a `Panel`'s `foot` sits outside the scroll so a primary action can never fall below the fold. See `docs/design/RENDERER_REBUILD.md`.
- `gallery/` — browser preview of the real renderer against a stubbed `window.fetch`, since the app itself only runs in Electron on Windows. Fixtures are one module per domain under `gallery/fixtures/`; `mock-server.ts` only composes them.

### Order (`apps/order/`)
Electron desktop waiter app — the keyboard/touchscreen equivalent of the mobile app. PIN login, create/edit drafts, send orders. Connects to master via REST + Socket.io using a `MasterUrlProvider` that persists the server URL in `userData`. Same renderer style as master (sidebar shell, shadcn primitives, TanStack Query).

### Mobile (`apps/mobile/`)
Expo React Native (SDK 54, RN 0.81, React 19). Waiter app: PIN login, take/send orders. Talks to master over REST + Socket.io at `extra.MASTER_URL` (set by `app.config.js`, defaults to `http://192.168.1.50:4000`).

## Mobile dev (pnpm + Expo + monorepo)

This setup is fragile — three invariants must hold (kept in [[project_mobile_setup]] memory):

1. **`.npmrc` at repo root** must contain `node-linker=hoisted` + `shamefully-hoist=true` (already set). Required for Metro to resolve hoisted RN packages.
2. **`apps/mobile/index.js`** is the entry (`registerRootComponent(App)`). Do not rename — `package.json` `"main": "./index.js"` and `app.json` rely on it.
3. **`apps/mobile/metro.config.js`** pins `react`, `react-native`, `react-dom` via `extraNodeModules` to the workspace-root copies. Two RN copies → invariant-violation crash. Do not edit without verifying.

Use **Expo tunnel mode** (`npx expo start --tunnel`) when developing — direct LAN tends to fail on the dev box.

## Conventions (from `docs/agent-plans/00-shared/conventions.md`)

- TypeScript `strict: true`, `noUncheckedIndexedAccess: true`. No `any`; use `unknown` and narrow.
- 2-space indent, single quotes, semicolons, trailing commas.
- Files: `kebab-case.ts`, `PascalCase.tsx` for React components.
- Master backend uses **CommonJS** in main process; everywhere else is ES modules.
- All Prisma calls live in `repositories/`. Services orchestrate; controllers stay thin.
- Errors: throw `AppError` / `Errors.*` from `src/main/server/lib/errors.ts`. The central error middleware serializes it.
- All user-facing text is in **Uzbek**. No i18n library.

## Domain rules to respect

- **Order state machine** is enforced server-side; do not bypass it from the renderer. The graph is `DRAFT → SENT → CLOSED`, with `DRAFT|SENT → CANCELED` as the only terminal branch. There is no `WALKOUT` — an unpaid bill closes as nasiya, with the admin picking the debtor from the debt ledger on the confirm ticket (`OrderTicket.tsx`; see `docs/CURRENT_WORKFLOW.md` §2 "Closing an unpaid order"), or as a full discount. **A discount is always a whole so'm amount** — the PERCENT variant and the `Discount.type` column were dropped on 2026-08-18, so anything describing a percent discount is stale. A 100% food discount still leaves the service charge owed — that is the waiter's pay and is meant to survive a comped meal; nasiya settles the remainder. There is no `BILL_REQUESTED` and no `PENDING_PAYMENT`. See `decisions.md`.
- **Single confirm action**: `POST /api/orders/:id/confirm` is the only path from `SENT` to `CLOSED`. One transaction claims the order (a conditional SENT→CLOSED update, so a second confirm writes nothing), computes the totals and checks the payments again on the bill re-read after the claim (a bill that changed answers `PAYMENT_MISMATCH` and stays SENT), snapshots totals, inserts `Payment`/`Debt` rows and writes the audit row. After the commit, in this order: `order:closed` goes out, the bill prints, the owner alerts fire (last, and each waits at most 5 s for Telegram). A failed print leaves the bill CLOSED and paid with `billPrinted: false` in the response, and the Tasdiqlash screen offers "Qayta chop etish" (PRD 14 G1, G6).
- **Stock moves at line-add time, not at any status transition.** `send` and `confirm` touch no inventory. Adding a line atomically decrements the item's `stockCount` and is rejected (`OUT_OF_STOCK`) if the count is 0 or `NULL` ("sanoq kiritilmagan" — never counted). Cancelling or decreasing a line restores stock from **both `DRAFT` and `SENT`** (deliberate — commit `000e540`); every cancellation restores — except portions the item's latest Sanoq already counted (`OrderLine.countedQty`, money rules D26), which never return; nothing consumes without a way back. `decisions.md` still says "SENT does not restore" and is stale on this point. See `docs/CURRENT_WORKFLOW.md` §4 for the full count/cost model.
- **Stale drafts are cancelled, never deleted.** The scheduler (at start-up and every 6 h) cancels drafts unsent for 12 hours through the cancel path: a conditional DRAFT→CANCELED claim, every live line restored through `stockService.restore`, and an `ORDER_CANCELED` audit row with `automatic: true` whose actor is the draft's own waiter (`orderService.cancelStaleDraft`; PRD 14 G4). Those cancels are left out of every cancelled count — Buyurtmalar, the day report, the waiter's `ordersCanceled` — and stay in Amallar tarixi (money rules D27).
- **Money is whole so'm.** Payment legs (0 allowed), expenses, avans returns, repayments and menu prices are validated by `lib/money-input.ts` (`somAmount` > 0, `somAmountOrZero` ≥ 0), and a bill has at most one Nasiya leg, never of 0 (PRD 14 G3). Tan narx (`costPrice`) is the exception: Keldi stores paid ÷ qty unrounded and the Menyu form sends it back on every save.
- **Roles**: OWNER and ADMIN may both see finance, including profit, tan narx totals and per-dish margins — the owner-only profit rule was dropped on 2026-09-30 (D18 in `docs/superpowers/specs/2026-09-30-money-rules-design.md`), so ADMIN receiving `pnl.profit` is not a leak. WAITER is mobile/order-app only and must never receive tan narx or food cost: since 2026-10-20 every order line leaves the server through `lib/client-order-line.ts` without `cogsSnapshot`, `consumptionSnapshot` or the dish row, for every role (`toClientLine`; Money Map issue 32). Hisobot is ADMIN + OWNER (D22).
- **v1 scope explicitly excludes**: split/merge bills, per-line discounts, Click/Payme, structured modifiers, multi-tenant. Don't add them speculatively.

## Printer

`apps/master/cpp/receipt.cpp` is a Win32 RAW ESC/POS spooler. Build artifact lands at `apps/master/resources/bin/receipt.exe` and is bundled via `extraResources` in electron-builder. On Linux dev hosts, `scripts/build-printer.sh` uses `x86_64-w64-mingw32-g++` to cross-compile.
