# Money rules — design

**Date:** 2026-09-30 · **Status:** decided by Barkamol on 2026-09-30, D22–D27 on 2026-10-02;
slice 1 built on `fix/server-money-guards`, the rest building on `feat/money-rules`;
P1 (guards-2) built on its branch; P2 (the trading day, D11) built on
`feat/money-rules-build-p2`; P6 (D14, D16, D24, D25) built on `feat/money-rules-build`; P4 (D4, D13, D15, D23) built on `feat/money-rules-build`; P3 (D9, D10, D17, D18, D22) built on `feat/money-rules-build` — its D19
printed-bill layout is not built (no Windows compiler for `receipt.exe`); P5 (D12, D21) built on `feat/money-rules-build`;
the final whole-branch review's fixes (2026-11-29) are on `feat/money-rules-build-p3` and described in
the sections they touch
**Base:** `feat/auto-update` (v0.1.4, the build the customer runs)
**Inputs:** the 2026-09-30 finance audit — the Money Map
(<https://claude.ai/artifact/5fWhB6Fb3tAs6aM1ZwVkYS>) and the finance test report
(<https://claude.ai/artifact/Bnz1wr84tywTLPDaRnuMSR>). Issue numbers below are the Money Map's.
**Builds on:** `2026-08-14-money-model-design.md` (D1–D8). D3, D4 and its §4 are confirmed here,
not reopened; numbering continues from D8.
**Supersedes:** the "Roles" line in `CLAUDE.md` and `PRD_FOUNDATION.md` FIN-7 (ADMIN may now see
profit — D18); the midnight day boundary in `server/lib/time.ts` (D11).

## 1. Why

The audit found the ledger core right and 40 defects around it. Four of its seven root causes
were money rules nobody had settled. This settles them.

**Governing constraint (Barkamol):** admins do not read notes. When the system's cash differs
from the cash in hand, the admin concludes the system is broken. Every cash figure must match the
drawer on its own, never through a note that explains a gap.

## 2. Decisions

| # | Question | Decision | Issues |
|---|---|---|---|
| D9 | What "Kassa" means | Cash only, on every screen, Telegram message and report. Card is its own line. | 2, 11, 13 |
| D10 | Is an expense cash or card | The expense form gets a Naqd/Karta toggle, preset to Naqd. A Karta expense reduces profit, not the drawer. | 2 |
| D11 | When a trading day ends | 05:00 Tashkent. 00:00–05:00 belongs to the evening before. Bills keep their real date and time; only reports group by trading day. | 22 |
| D12 | Is the drawer counted | Yes. The admin closes each day with a cash count. | FIN-1, FIN-2 |
| D13 | A forgotten expense found after close | Written to the day the cash left. That day's expected cash, difference and profit are corrected, and the owner gets a Telegram correction message. | 5, 25 |
| D14 | Bad debts and lost advances | A write-off button on Qarzlar for OWNER and ADMIN; every write-off messages the owner. A write-off, nasiya or avans, books its loss on the write-off day. | 18, 21, 31 |
| D15 | How food cost reaches profit | Tan narx × portions only (confirms D4 and money-model §8). Food bought at the bazaar is filed as "Mahsulot xaridi": it leaves the till and never reaches profit a second time. | 3, 4 |
| D16 | How waiter pay leaves the till | The payout record of money-model §4, entered by the admin at every payout. Not automatic at close. | 6 |
| D3 | Discount control | Confirmed: free-form, no cap, reason mandatory. The "Maksimal" setting and the Chegirmalar page go. | 15 |
| D17 | What the words mean | One meaning each, everywhere — §3.9. | 9, 11, 12, 13, 25 |
| D18 | May ADMIN see profit | Yes: profit, tan narx totals and per-dish margins. Waiters see none of it. | 20, 32 |
| D19 | The printed bill | Food, then discount, then Xizmat haqi, then total, then one line per payment leg. | 1 |
| D20 | Change for cash | An optional "Olindi" field on the ticket shows "Qaytim". | F6 |
| D21 | When the owner's report goes out | When the day is closed, with the count in it. On by default. | 22 |
| D22 | Does ADMIN open Hisobot | Yes, the whole screen: kunlik, oylik, umumiy and saving the file, as the owner sees it. (2026-10-02, was §6) | 20 |
| D23 | How far back a closed day can be corrected | Any day, by OWNER or ADMIN. Every correction messages the owner. (2026-10-02, was §6) | 5 |
| D24 | A payment on a written-off debt | Closes the debt however old it is; the cash is Kirim on the day it arrives but never that day's profit. The write-off day is corrected instead, as in D13, and the owner is messaged. (2026-10-02, replaces §3.5's "comes back into profit") | PRD 14 §10 |
| D5 | Spoiled or lost food | Confirmed 2026-10-02: not tracked. Profit is what was sold minus its tan narx; a Sanoq shortfall has no money effect and is not reported. | audit §12 Q4 |
| D25 | When waiters are paid | Once a month. Maoshlar leads with each waiter's month: Ishlagan · Berilgan · Qoldiq. A payout (and any avans) is entered when it happens. (2026-10-02) | open-decisions |
| D26 | A Sanoq, then an older line is cancelled | The line does not return stock: a line added before the item's latest Sanoq restores nothing when cancelled, by hand or by the cleanup. (2026-10-02) | PRD 14 §10 |
| D27 | Orders the 12-hour cleanup cancels | Not counted as cancelled orders: not in a waiter's `ordersCanceled`, the day report or Buyurtmalar's "Bekor qilingan". They stay in Amallar tarixi. (2026-10-02) | PRD 14 §10 |

## 3. What each decision means

### 3.1 Kassa is cash (D9, D10)

- `Kassa o'zgarishi = naqd Kirim − naqd Chiqim`. Card sales and card repayments are a "Karta"
  line. Nasiya is neither.
- `Expense` gains a payment method, Naqd by default. Chiqim is shown split Naqd/Karta; Kassa uses
  the naqd part.
- Every figure that labels cash plus card as the till is recomputed or relabelled:
  `reports.service.ts:1209-1225`, `FinanceDrawerPanel.tsx:37`, `/bugun`, the PDF, Excel.

### 3.2 The trading day (D11)

- One helper decides the trading day, and every day-range query uses it: `server/lib/time.ts`
  (`tradingDayRange` and its callers), the waiter "today" stats in `me.controller.ts`, Telegram,
  the PDF, Excel.
- Receipts and document timestamps keep the real Tashkent date and time.
- Past data regroups once: bills between 00:00 and 05:00 move to the evening before in every
  report. Built as a computation, not a migration: nothing stored changes.

### 3.3 Closing the day (D12)

```
Ertalab kassada  = the previous close's "Ertaga qoladi"
Kutilgan         = Ertalab kassada + naqd Kirim − naqd Chiqim
Sanaldi          = typed by the admin
Farq             = Sanaldi − Kutilgan
Ertaga qoladi    = typed by the admin
Egasiga berildi  = Sanaldi − Ertaga qoladi
```

- Saved with who closed and when. The handover to the owner is not Chiqim; it only sets the next
  day's opening cash.
- On a shortage the close screen offers "Kiritilmagan xarajat qo'shish" and names unpaid waiter
  Qoldiq, so a forgotten entry is made before the day closes.
- Closing sends the owner's report (D21).
- A close covers the time since the previous count: `[previous closedAt, closedAt)`, half-open, and
  the first close starts at its trading day's 05:00. A bill after the count belongs to the next close
  (and to its own trading day, whose 05:00–05:00 ledger is unchanged). A correction changes the
  Kutilgan and Farq of the close that covers it, read live, and never the next close's Ertalab
  kassada (the stored Ertaga qoladi). Only the latest close can be corrected (Sanaldi, Ertaga qoladi,
  and Ertalab kassada on a first close). One close per trading day, the server's current one, with
  one exception built as a default (see §6): a count from 05:00 to 12:00 when the previous trading day
  has no close closes that day (`closeDayFor`).
- Built: P5, `feat/money-rules-build`. The close stores `opening`, `cashInAtClose`, `cashOutAtClose`,
  `expectedAtClose`, `counted`, `carryOver` and `unpaidServiceAtClose`; shown figures are re-read.
  An expense or its undo needs `correction: true` also when its moment is before the latest count;
  the date rule (a trading day before today's) is unchanged. A correction keeps the moment it was
  given (it is not moved inside a count's window), so a create and its undo land in the same close.
  A close is refused as stale (`DAY_CLOSE_STALE`) when a back-dated row lands during it, bounded to one
  minute past the count, and as `DAY_CLOSE_CLOCK` when the clock is not later than the previous count.
  The window's cash on the form is `Oraliqdagi naqd kirim` / `chiqim`.

### 3.4 Correcting a closed day (D13)

- The expense form defaults to today. Choosing a closed day is an explicit correction, never a
  side effect of the page's date filter, which is how issue 5 happens today.
- A correction recomputes that day's Kutilgan, Farq and profit, writes an audit row, and messages
  the owner: what, who, profit before and after.
- An entry on a closed day can be undone the same way; the same-day-only undo rule
  (`EXPENSE_REVERSAL_SAME_DAY_ONLY`) is lifted for corrections. Built (P4): the code is gone, an
  undo for a past day needs `correction: true`, and a closed day is any trading day before today's
  (it does not wait for the day close of §3.3).

### 3.5 Write-offs (D14)

- Qarzlar gains "Hisobdan chiqarish" for OWNER and ADMIN (`debt.routes.ts` already allows both).
- The loss is a Xarajat line on the write-off day. The nasiya ledger shows "hisobdan chiqarildi",
  never "to'landi". Cash is untouched.
- A payment later made on a written-off debt (D24) closes the debt however old it is. The cash
  is Kirim on the day it arrives and never reaches that day's profit; instead the write-off day's
  loss shrinks by the amount paid, as a D13 correction that messages the owner. Example: 100 000
  written off on 10 October, 40 000 paid on 25 October — Kassa +40 000 on the 25th, 25 October
  profit unchanged, 10 October loss 60 000. The remaining 60 000 stays on Qarzlar, payable.
- A debt already written off cannot be written off again; `writtenOffAt` is stamped inside the
  write-off transaction (PRD 14 §10).
- An avans write-off books on the write-off day, not the day the avans was given
  (`expense.service.ts:382-386`).

### 3.6 Food cost (D15)

- The expense form gains "Mahsulot xaridi" beside ordinary expenses; today
  `ExpenseCreateDialog.tsx:49` files everything as "Operatsion".
- D4 is built as money-model §6 specifies: a FOOD dish cannot be saved without a tan narx; dishes
  that have none keep selling, flagged in Ombor, with a count on the finance screen.

### 3.7 Waiter pay (D16)

Built as money-model §4: `WaiterPayout`, Ishlagan · Berilgan · Qoldiq per waiter. A payout is
naqd Chiqim and never Xarajat. Partial and weekly payouts work. Qoldiq counts from `waiter_pay_since`,
which the upgrade sets to its own trading day (not the 1st of the month) and only the OWNER can move
(Sozlamalar). Everyone who earned Xizmat haqi is listed, an owner or admin who took a bill included, and
can be paid.

**2026-12-10, `feat/salary-range` (not yet confirmed with the owner as a change to D25):** the till's data
showed waiters paid about once a week, not once a month, so Maoshlar answers for any range of days and a
payout names the days it pays for. Maoshlar counts it on the last of those days; Kassa and Chiqim still
count it on the day the cash left. Detail: `docs/CURRENT_WORKFLOW.md`, "Waiter pay".

### 3.8 Discount (D3 confirmed)

As money-model §3. The alert at 50 000 or more carries the reason and who gave the discount.

### 3.9 Vocabulary (D17)

| Word | Means | On the tested day |
|---|---|---|
| Sotuv | Food after discount (Sof sotuv). Never includes Xizmat haqi. | 165 000 |
| Xizmat haqi | The waiters' money; always its own line | 25 000 |
| Kirim | All money received | 180 000 |
| Chiqim | All money paid out: expenses, Mahsulot xaridi, avans, waiter payouts | 170 000 |
| Xarajat | What reduces profit: operating expenses and write-offs | 40 000 |
| Kassa | The naqd part of Kirim − Chiqim | −40 000 |
| Foyda | Sotuv − Tan narx − Xarajat | 52 000 |

Every screen, Telegram command, PDF and Excel shows these fields from the server's day ledger
instead of working out its own (test report cause 5). Built (P3) as `money` from
`dayMoney`. Two words were added while building: a per-dish or per-category margin is **Ustama**
(never Foyda), and the dish table's gross column is **Ovqat jami** (it is before Chegirma, so it is
not Sotuv). Tan narx is the residual that keeps Foyda equal to the ledger's profit, so on a day
whose food cost ends in .5 it can sit 1 so'm below the cost the P&L shows.

### 3.10 ADMIN visibility (D18)

- ADMIN may read profit, tan narx totals and per-dish margins; `/api/finance/daily` needs no
  role-filtered DTO.
- Waiter apps still receive no tan narx or food cost: every order line leaves the server through
  `toClientLine` (`lib/client-order-line.ts`), for every role. Built (P3).

### 3.11 The bill (D19)

**Not built.** The slip still prints the 2026-10-20 layout: the item rows (Xizmat haqi included),
then Jami, Chegirma and Umumiy, with `To'lov:` and `Nasiya: <debtor>` lines for the payment legs
(`buildBillArgs`, `cpp/receipt.cpp`). The layout below needs `receipt.exe` rebuilt on Windows.

```
Osh            2 x 45 000    90 000
Ovqat jami                   90 000
Chegirma                    -10 000
Xizmat haqi (3 kishi)        15 000
UMUMIY                       95 000
To'lov: Naqd                 95 000
```

Nasiya prints `Nasiya: <debtor> <amount>`. Several legs print one line each. ASCII only, as
today.

### 3.12 Qaytim (D20)

An optional "Olindi" beside the Naqd leg; the ticket shows `Qaytim = Olindi − Naqd`. Not stored
and not printed; the payment recorded is unchanged.

### 3.13 The owner's report (D21)

- Sent when the day is closed, with Kutilgan, Sanaldi, Farq and Egasiga berildi.
- On by default once Telegram is configured; today `daily_report_telegram_enabled` is not seeded
  on a packaged install.
- Not closed by 05:00: sent at 05:00, marked "kun yopilmadi". Till off: sent at the next start.
- Logged as sent only when Telegram accepts it.
- Built: P5. A close made after its day's 05:00 report still sends its own; a closed day that
  changed after its count gets one update at 05:00; a till off at 05:00 catches up at most 7 days at
  start, oldest first. The report is sent after the close commits, bounded at 5 s, and never fails
  the close. An absent `daily_report_telegram_enabled` row means on (only the development seed wrote
  `'false'`); the send-time setting is no longer read.
- Built after the final review: the day section is headed with its 05:00 to 05:00 span and carries
  `Tuzatishlar: N ta` and, when some did not reach the owner, `Shundan egasiga yetib bormagan: M ta`. A
  correction's message follows the owner-report switch and its failure is recorded
  (`REPORT_SEND_FAILED`, entity type `CorrectionMessage`). A first report sent after its day ended shows
  what came after the count. A bot that cannot start is retried (30 s, 1 min, 2 min, then every 5 min)
  and a due report writes one `bot_off` record a day. One Telegram send is bounded at 30 s.

## 4. Defects that need no decision — defaults

Fixed as below unless Barkamol says otherwise.

- Tasdiqlash re-checks the order status inside the transaction, so a bill is charged and printed
  once (26).
- Repayments update the balance atomically (29).
- The server refuses negative and fractional payment legs and more than one Nasiya leg (27, 28).
  Avans returns are whole so'm.
- Stale-draft cleanup cancels instead of deleting, returns the stock and records it (7).
- One waiter's wrong PINs never lock the rest of the floor out. A PIN-only login cannot tell who
  mistyped, so five misses lock the device instead (PRD 14 G5, decided 2026-09-30).
- The bill prints after the transaction commits, so a slow print cannot hold the SQLite write
  lock; a failed print leaves the sale closed and reprintable (PRD 14 G6, decided 2026-09-30).
- A discount typed after a Karta or Nasiya leg shrinks that leg instead of blocking Tasdiqlash (16) — built (P7).
- Undoing a Keldi payment takes back its stock and the tan narx it set (19) — built (P4).
- Keldi payments raise the large-expense alert (23) — built (P4).
- A repeat add after a price change is a new line at the new price (35).
- The waive-Xizmat-haqi switch is removed (38; money-model §9) — built (P7).
- Line changes on a sent order write an audit row: who, what, how much (24; D8).
- Undoing an open avans leaves profit alone (30) — built (P4).
- Waiter apps show the charged total once a bill closes (17).
- Sets show their price in the admin picker (36). `/omborxona` splits into several messages (37).
  Document dates use Tashkent time whatever the machine clock (34). Money groups with spaces
  everywhere (33).

## 5. Finance e2e expectations that change

In `../project02-finance-e2e/apps/master/e2e/`, untracked until STATE item 2 versions it:

- `03-discount.test.ts`: "a typed discount above Maksimal is refused" and "a preset above
  Maksimal cannot be created" are withdrawn (D3). The reason test stays. **Done (P7):** replaced by
  "there is no cap", "the presets are gone", "Maksimal is gone", the whole-so'm typed-discount
  test, and tests that the reason is stored, audited, alerted with its giver and listed on
  Hisobot. `11-extras` `[issue 38]` now asserts the waiver is gone; `10-ticket-unit` `[issue 16]`
  passes; `18-discount-history` pins the preset migration.
- `04-stock-cost.test.ts`: "selling a dish with no tan narx books its food cost" becomes "the
  finance screen counts dishes without a tan narx" (money-model §6). **Built (P4):** it reads
  `[issue 4] dishes without a tan narx keep selling, and the finance screen counts them
  (money-model §6)`; `[issue 4] a food dish cannot be saved without a tan narx (decision D4)` and
  `[D4] an old COUNTED dish with no tan narx still trades` pin the form rule and the legacy rows.
- `05-expenses.test.ts`: "an expense cannot be booked into a day that has already closed" becomes:
  a correction to a closed day is explicit, messages the owner, writes an audit row and can be
  undone (D13). **Built (P4):** `[issue 5] a past day is booked only as an explicit correction
  (D13)`, `[D13] the past-day entry is undone the same way, and the day comes back`, the "Corrections
  to a whole day" describe (`[D13]` Gaz entry and owner message, Mahsulot xaridi, a later day
  refused, `[D23]` undo by the owner), `[issue 19]` ×5 and the `[review]` tests for the Keldi undo,
  `[issue 30]`, and `19-day-correction.test.ts` for `dayCorrectionService`.
- `07-day.test.ts`: the "Chiqim" test keeps its rule with the D17 meaning (Chiqim 170 000,
  Xarajat 40 000). The `/bugun` money-in test uses Kirim and the cash-only Kassa. **Built (P3):**
  the controls assert `ledger.money` (Chiqim 170 000, Xarajat 40 000, Kassa −40 000, Foyda 52 000)
  on every surface, and `/bugun`'s test reads Kirim and the cash-only Kassa; the new
  `17-kassa-karta.test.ts` pins Naqd/Karta, the month and the range against the days.
- `08-staff-access.test.ts`: "ADMIN does not receive profit" is withdrawn (D18). "ADMIN cannot
  open the owner report" follows §6. **Built (P3):** `[issue 20]` is withdrawn for `[D18] ADMIN
  receives the same Foyda`, and `[D22] ADMIN opens the whole Hisobot` replaces the control that
  ADMIN could not open it.
- `01-bill.test.ts`: the two receipt tests assert the D19 layout. **Not built:** they keep the
  2026-10-20 rule (Jami = the item rows, Jami − Chegirma = Umumiy; the nasiya slip names its payment);
  the D19 layout waits for the `receipt.exe` rebuild.
- `09-nightly-report.test.ts`: the three 23:30 tests are replaced by the owner's day report (D21,
  built P5): on by default once Telegram is configured with nothing seeded; logged as sent only when
  Telegram accepts it; the report at the close, at 05:00 marked kun yopilmadi, at the next start, and
  one update for a bill after the count (`[issue 22]` ×2 keep their tag; the third 23:30 test was
  deleted, its rule is the first test's). New: `22-day-close.test.ts` (D12, D13: the count, the
  guards, the races, corrections inside a counted window) and two `ledgerForRange` controls in
  `07-day.test.ts`. `16-trading-day.test.ts` needed no change: it had no daily-trigger test. The
  three `[issue 22]` names left the failing list.
- Any test that builds a day across midnight uses the 05:00 boundary (D11). No test built a day
  across midnight before P2. `16-trading-day.test.ts` pins the 05:00 boundary through every report,
  the waiter's day, the receipt and the monthly report's trading clock (D11, built 2026-11-28).
- `01-bill.test.ts`: `[issue 17]` now asserts both waiter apps' `billSummary` of the closed bill
  (food 90 000, Chegirma 10 000, Xizmat haqi 15 000, Jami 95 000), not the sum of its lines.
  `11-extras.test.ts`: `[issue 37]` now asserts `/omborxona` arrives in parts, each within 4 096
  characters, every dish once — not one message.
- `05-expenses.test.ts`: "[issue 18]" (writing off yesterday's avans books the loss today) and
  "[issue 30]" are met as written (D14, §4).
- `06-debts.test.ts`: "[D14][D24] a payment on a written-off debt is accepted, keeps it written off
  until paid in full, and is money in that day" expects WRITTEN_OFF after a part-payment and PAID only
  when paid in full (D24); both "[issue 31]" tests are met as written. The write-off race test now
  compares the balance the write-off took through the derived written-off amount, because
  `Debt.writtenOffAmount` is not a column.
- `08-staff-access.test.ts`: "[issue 6]" (a payout of Xizmat haqi to a waiter can be recorded) is met
  as written (D16).
- New: `20-waiter-pay.test.ts` (D16, D25, D17: payouts, Ishlagan · Berilgan · Qoldiq, `waiter_pay_since`,
  Chiqim's parts) and `21-write-offs.test.ts` (D14, D24: avans and debt write-offs, their races, and
  a payment on an older write-off).
- New, P1 (guards-2): `02-payments` (the losing confirm in Uzbek; a dish added while confirming; a
  dish added as the bill closes; a line removed twice), `04-stock-cost` (`[D26]` ×3, `[D27]`),
  `06-debts` (two full repayments), `08-staff-access` (`[D8]` line audit), `11-extras`
  (`[issue 36]`).
- The `[D26]` tests count absolute stock after a Sanoq; P2's 05:00 day does not touch them. The
  `[D27]` test reads the day through `env.svc.time.tradingDayOf()` (renamed by P2 from
  `localDayKey()`).

## 6. Answered 2026-10-02

Both assumptions that stood here were confirmed (D22, D23), and the questions slice 1 raised were
answered (D24, D26, D27, D5, D25) — see §2. Nothing in the money rules is open. One question
remains for the close screen (slice 5) and does not change its formulas: with waiters paid
monthly, does the month's Xizmat haqi stay in the drawer until payday? The close screen shows
unpaid Qoldiq beside "Ertaga qoladi" with a one-tap "Shuncha qoldirish" either way and enforces
nothing (built, P5).

Questions the build raised, for Barkamol (the default holds until he answers; none changes a
formula): (1) which trading day a count between 05:00 and 12:00 by an admin who forgot last night
belongs to: the default, set by the controller, is that it closes that previous day when it has no close
(`closeDayFor`); the alternative is today, and that evening's count is then refused; (2) whether Keldi
payments and avans returns should carry Naqd/Karta (today always naqd Chiqim and naqd Kirim); (3) whether
it is acceptable that a discount typed after a Karta or Nasiya leg shrinks that leg, one way, while digits
are typed; (4) whether Escape should ask before discarding typed figures everywhere (it asks in the close
form and the expense and debt write-off dialogs); (5) the Qoldiq start date: the default is the upgrade's
trading day; (6) how a negative Xarajat should read in the PDF (now the ledger figure, no operator). From
the plan, still open: days with no activity getting no report (skipped).

Known limits of the build (not built or accepted): the printed bill's layout (§3.11, needs a Windows
build of `receipt.exe`); the "one active order per table" index is still missing from the database; a
range over two days whose cost ends in .5 can differ by 1 so'm from the month's Jami; a Telegram send
accepted after its 30 s bound can be sent twice once across a restart, and the once-a-day `bot_off`
record is kept in memory; the catch-up drops days older than 7; `summary.cash.*` is on an older reversal
rule and `report-range-view` still reads two of its figures; nothing in the upgrade path or the
dialogs was verified on Windows hardware (`docs/UPDATE_FEED_RUNBOOK.md` §4a lists the checks). Answered by the build: the report is on for tills whose row is absent, and positive money
text uses a text-only green (`--success-ink`).

## 7. Slices

Each gets its own design and plan. Suggested order:

1. **Server guards** (§4) — no decision needed; the highest risk of real loss.
2. **One vocabulary and a cash-only Kassa** (D9, D17, D18, D19).
3. **The expense form** (D10, D15, D13): Naqd/Karta, Mahsulot xaridi, explicit corrections.
4. **The trading day** (D11) — built on `feat/money-rules-build-p2` (P2).
5. **Closing the day** (D12, D21): the count, the handover, the report at close — built (P5).
6. **Waiter payouts** (D16) and **write-offs** (D14).
7. **Discount** (D3) and **Qaytim** (D20).
