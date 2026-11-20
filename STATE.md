# STATE — project02 (chayxana POS)

Five fields. Overwrite them, never append. If NEXT ACTION is not a command or a
file path, it is not specific enough. Everything below `<!-- auto:git -->` is
machine-written by the Stop hook — do not hand-edit it.

**GOAL**
A chayxana POS running on real hardware in a real restaurant: Uzbek-only, dense
enough for 1366x768, and able to update itself without a hand-delivered build.

**NEXT ACTION**
0. `fix/money-walkthrough` (2026-10-20, off `main` 09441a3, pushed) holds the money fixes from the
   walkthrough: write-off losses on the write-off day (D14), a payment after a write-off (D24), an
   undone avans counts for nothing, the slip's Jami adds up and names the payment, waiters get no
   tan narx, Kunlik moliya's dish totals are food only, Xarajat excludes Keldi on every surface,
   unknown expense category and impossible dates answer 400. Not merged: merge when Barkamol says
   so (`git switch main && git merge --ff-only fix/money-walkthrough`). The side-by-side installer
   is built from it with `gh workflow run build-windows.yml --ref fix/money-walkthrough -f variant=next`
   (artifact `chayxana-master-windows-installer-next`, file `ChayxanaMaster-Yangi-Setup-0.1.4.exe`):
   installs BESIDE the live till as "Chayxana Master (Yangi)", own database, port 4100, no feed;
   point a trial waiter app at `:4100`. Headers of the P6 and P3 plans list what this pre-empts.
   2026-10-21: re-running the first trial build on the till stopped with "Failed to uninstall old
   application files … 2" — electron-builder failing to replace the PREVIOUS TRIAL copy (found
   under the trial's own appId key); the live app sits under another key and was never addressed
   (`CLAUDE.md` "Build variants"). Rebuilt with `executableName: 'Chayxana Master Yangi'` and the
   `APP_PACKAGE_NAME` override in `installer.next.nsh`. On the till: close "Chayxana Master
   (Yangi)" or uninstall it from Apps & features (removes only the trial), then install again.
1. Build wave 1 of the money rules — P7 discount-qaytim, P1 guards-2, P2 trading-day — per
   `docs/superpowers/plans/2026-10-02-money-README.md` (merge order, pinned migrations, conflict
   rulings). Not started: the 2026-10-02 dispatch wrote Task 1 briefs, no commits. Cut each
   package fresh from `feat/money-rules`, merge back in README order, fast-forward `main`. Gates
   in the Docker harness (`CLAUDE.md` "Headless dev server"), before and after: `pnpm test` 212,
   `pnpm typecheck` 45, renderer 0, gallery 0, e2e 272 pass / 35 fail (307; the failing list is
   `~/dev/freelance/.money-baseline/e2e-baseline.txt` on the Linux box).
2. Measure the finance causes on real data. Barkamol copies the till's
   `%APPDATA%\@chayxana\master\data\master.sqlite` (app closed) to
   `apps/master/e2e/.data/prod/master.sqlite` (git-ignored, debtor data), then
   `docker compose -f compose.dev.yaml -f compose.e2e.yaml -p chayxana-e2e up -d` and
   `docker exec -w /app/apps/master chayxana-e2e-master-dev-1 pnpm exec tsx
   e2e/prod-forensics.ts e2e/.data/prod/master.sqlite --days=30` (copies first, reads only).
3. Before slice 1 reaches a till: PRD 14 §10 — the fractional-amount SQL on a copy of the till's
   database, and the checks owed on the till. Then release per `docs/UPDATE_FEED_RUNBOOK.md`.
4. Restore the update feed on avtobron — human-run, `docs/UPDATE_FEED_RUNBOOK.md` §2.5. Verify:
   `curl -sS https://updates.mutallib.uz/chayxana/master/production/latest.yml` prints YAML
   with `version: 0.1.4`. No fix reaches a till until this works.
5. Tag v0.1.4 — not pushed, because the tag push runs the Windows build and creates a GitHub
   Release: `git tag v0.1.4 49b7243 && git push origin v0.1.4`. Verify:
   `git ls-remote origin | grep v0.1.4`.
6. Audit report §11 "Shu hafta" (`docs/chayxana-pos-audit-2026-09-30.pdf`): backup, start
   with Windows — PIN lockout and printer fallback shipped in slice 1.

**LAST DECISION**
2026-10-20 — Barkamol, after the money walkthrough (e2e `90`–`93`): "so fix then build the windows
installable nsis file, make sure it builds on machine as a complete new app, it must avoid override
the previous database and data." Fixed on `fix/money-walkthrough` (not merged), installer = the
`next` variant from CI. Deviations from the plans are recorded in the P6 and P3 plan headers.
2026-10-06 — Barkamol: "whatever updated in this repo you need to push and merge to main, I'll
continue in another device." `main` fast-forwarded from v0.1.3 (`e8af3bf`) to `feat/money-rules`:
v0.1.4, slice 1 (PRD 14), D22–D27 and the seven 2026-10-02 plans. History was linear, so there
is no merge commit. His `CLAUDE.md` import block and the audit PDF are committed on that
instruction. Slice 1's own rulings: "Deviations during execution" in
`docs/superpowers/plans/2026-09-30-server-money-guards.md`.

**OPEN QUESTION**
Barkamol, with the chayxana owner:
- The seven "Questions for Barkamol" in `docs/superpowers/plans/2026-10-02-money-README.md`
  (morning count, Xizmat haqi until payday, quiet days, latest-only count correction, waiter
  Qoldiq start, Naqd/Karta for Keldi and avans returns, PIN lock reset). Defaults hold till then.
- PRD 14 G5 assumes each waiter logs in from their own phone.
- Were the seeded owner/admin passwords changed on the till? Is a separate registered fiscal
  register used at the counter?
- Continue `feat/web-platform` (pushed 2026-10-06; slice 1 would be ported by hand, PRD 14 §10)?
  Which visual rulebook wins: `docs/UI_UX_RULES.md` or `docs/design/BLOCKS_C1.md`?

**DO NOT TOUCH**
- The ledger core (`reports.service.ts` dailyLedger, billing math, `cashOut` not
  `expenseNet`): every control passes. D9 and D11 change what it groups, not its formulas.
- `apps/master` deliberately does not build on `feat/web-platform`; its demo runs from a
  separate worktree as project `chayxana-demo`, never from a checkout you build in.
- `docs/UI_UX_RULES.md` is the declared visual source of truth but conflicts with
  `docs/design/BLOCKS_C1.md`, which the renderer follows — don't restyle before OPEN QUESTION.
- avtobron is production for carmap.uz too; the feed lives in its
  `click-avto-nginx-1`. Never change or restart it from a session — hand over commands.
- Never commit `apps/master/e2e/.data/` (debtor data). On the first Mac,
  `../project02-finance-e2e` may hold the till's copy: don't remove or clean it.
- On the first Mac, local `feat/money-{discount-qaytim,guards-2,trading-day}` sit at `cedd71a`
  with empty ledgers, never pushed: don't build on them.
- No `scripts/gate.sh`, no test CI. `pnpm test`: 212 tests in 19 files, pure helpers only; the
  finance e2e suite runs by hand in the Docker harness (35 of 307 fail by design).

<!-- auto:git -->
- branch: fix/updater-init
- last commit: 19bd68d 2026-11-20 fix(updater): read autoUpdater from the CommonJS exports so the updater starts
- uncommitted files: 0
- refreshed: 2026-11-20 10:24
<!-- /auto:git -->
