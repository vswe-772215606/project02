# Chayxana POS — Current workflow (live state)

**Snapshot:** 2026-08-18, branch `fix/customer-feedback` (off `feat/remove-walkout`), clean tree.
**Updated 2026-10-01** for PRD 14, built on `fix/server-money-guards`: §2, §4–§6 and §8–§13, and
one renumbered cross-reference in §7. Line numbers in those sections point at that branch.
**Updated 2026-11-28** for money guards 2 (P1, built on `feat/money-rules-build`): §2, §4, §6, §9,
§11 and §13; the `order.service.ts` line numbers in §2, §4 and §10 point at that branch.
**Updated 2026-11-28** for the trading day (money rules D11, P2, built on `feat/money-rules-build-p2`):
§4, §5, §9, §10 and §13.
**Updated 2026-11-29** for the money ledger (P3, built on `feat/money-rules-build`): §3, §5, §6, §9,
§10–§13. The printed bill of P3 Task 12 (`receipt.exe`) is not built; §10 says so.
**Updated 2026-11-29** for the expenses package (P4, built on `feat/money-rules-build`): §4, §5, §6,
§9, §12 and §13.
**Updated 2026-11-29** for waiter payouts and write-offs (P6, built on `feat/money-rules-build`): §5,
§6, §11 and §13.
**Updated 2026-11-29** for closing the day and the owner's day report (P5, built on
`feat/money-rules-build`): §3, §5, §6, §9, §10 and §13. The printed bill is still not built.
**Updated 2026-11-29** for the final whole-branch review's fixes (the day close and report, the
ledger and avans, the upgrade path, the renderer): §5, §6, §9, §10 and §13; the "in flight" text of
§5 "Closing the day" is folded into the main text and the known limits and open questions are listed
at the end of that section.
**Method:** every claim below was read from source, not from other docs. Where this file
disagrees with `docs/agent-plans/00-shared/decisions.md`, **this file is right** — see §12.
**Update when:** any behaviour here changes. Code is the truth; if you change code, change this.

Start here if you are new. Read §2 (the money path) and §12 (what to distrust) before touching anything.

---

## 1. What the system is

One Uzbek chayxana, single location, LAN-only, no cloud.

A single Windows machine runs `apps/master`: an Electron app whose **main process hosts the
Express + Socket.io server** on `:4000`, and whose renderer is the admin UI. Two thin waiter
clients talk to it over REST + WebSocket:

| App | Stack | Who uses it |
|---|---|---|
| `apps/master` | Electron + React 19 + Vite + Tailwind | OWNER / ADMIN — approval, payment, menu, inventory, finance |
| `apps/order` | Electron + React 19 | WAITER on a desktop/touchscreen monoblok |
| `apps/mobile` | Expo RN 0.81 / React 19 | WAITER on Android phones |

There is **no kitchen app** and no kitchen printer. The admin at the master machine is the single
point of order approval and payment. All user-facing strings are Uzbek. DB is **SQLite** via Prisma.

---

## 2. The money path (the one flow that matters)

```
WAITER (mobile or order app)
  PIN login → tables list → POST /api/orders                    → DRAFT
  taps items → POST /api/orders/:id/items                       → ★ STOCK LEAVES HERE
  taps "Yuborish" → POST /api/orders/:id/send                   → SENT
ADMIN (master admin UI)
  "Tasdiqlash" queue → OrderTicket → POST /api/orders/:id/confirm → CLOSED
```

★ **The most counter-intuitive fact in the codebase: stock and COGS move at line-add time, not at
any status transition.** Adding a line decrements the item's `stockCount` atomically and books
`costPrice × qty` into `cogsSnapshot`. `send`/`confirm` still touch no inventory
(`order.service.ts`: `send` `:580`, `confirm` `:810`).

### Order state machine (enforced server-side, `order.service.ts`)

```
DRAFT ──send──► SENT ──confirm──► CLOSED        (terminal)
  │               │
  └──cancel───────┴──cancel───────► CANCELED     (terminal)
```

There is no `WALKOUT` (removed 2026-08-14 — see §11 and §13); an unpaid order closes as **nasiya**,
with the admin picking the debtor on the confirm ticket (§2 "Closing an unpaid order"), or as a
full discount with a reason. No
`BILL_REQUESTED`, no `PENDING_PAYMENT`, no `KitchenTicket`. Nothing leaves a terminal state. Line
mutations (add / adjust / remove / note / transfer) are legal in **both** DRAFT and SENT. A repeat
add merges only into a plain line (not part of a set) at the dish's current price; after a price
change it is a new line at the new price. On a SENT bill every line add, quantity change and
removal writes an `ORDER_LINE_ADDED` / `ORDER_LINE_CHANGED` / `ORDER_LINE_REMOVED` audit row (who,
which dish, quantity before and after, the so'm change); a DRAFT, still being composed, writes none.

| Transition | Function | Repo write | Guard |
|---|---|---|---|
| ∅ → DRAFT | `createDraft` `:214` | `orderRepo.create` | DINE_IN needs `tableId`; TAKEAWAY forbids it |
| DRAFT → SENT | `send` `:580` | `setSent` — **CAS** | waiter owns it; ≥1 non-canceled line |
| SENT → CLOSED | `confirm` `:810` | `closeIfSent` — **CAS**, the transaction's first write | status===SENT; payments sum exactly (a failed print does not block it) |
| DRAFT\|SENT → CANCELED | `cancelOrder` `:679` | `cancelIfIn` — **CAS**, from the status it checked | ADMIN/OWNER; the waiter who owns it from DRAFT, and from SENT only when the owner's setting `waiter_sent_edits` is `true` (2026-12-03, `lib/sent-order-rule.ts`; the same rule covers removing a line and lowering a quantity on a SENT order) |
| DRAFT → CANCELED (automatic) | `cancelStaleDraft` `:761` | `cancelIfIn` — **CAS**, from DRAFT | the scheduler: a draft unsent for 12 hours (§9) |

Every transition claims the order with one conditional `updateMany` — the status is in the
`WHERE`, and the count must be 1 — so two writers racing for one order get one winner: the loser
writes nothing and answers 409 (PRD 14 G1). Line edits hold the order the same way: their first
write is a conditional `updateMany` that touches it only while it is DRAFT or SENT
(`orderRepo.holdIfOpen`), so an edit and a confirm or cancel cannot both win. A line removed twice
at once is removed once (`orderLineRepo.cancelIfLive`; the loser answers `LINE_NOT_LIVE`), and a
quantity change works from the line re-read inside its transaction, not from the one read before it.

### Confirm, step by step (`order.service.ts:810-988`)

Before the transaction, a fast path: re-read the order → reject unless SENT (the claim below
decides) → refuse more than one DEBT leg, and a DEBT leg of 0 → require debt metadata if a DEBT
leg exists → `billingService.computeTotals` → require a non-blank `discountReason` when the
discount given is above 0 (400 `VALIDATION`, `Chegirma sababini yozing`) → require `Σpayments === total` **exactly**. Every leg
is a whole so'm ≥ 0 (`somAmountOrZero`, PRD 14 G3); a body that fails its schema answers 400
`VALIDATION`. These totals and this check only refuse a plainly wrong body; they are decided again
inside the transaction, on the bill as it stands after the claim (PRD 14 §10).

Inside one `$transaction` (timeout 30 s, `maxWait` 10 s): **claim the order** with a conditional
SENT→CLOSED update — a second confirm or a racing cancel finds it no longer SENT, writes nothing
and answers 409 → stamp approval → **re-read the order** (a line added or removed since the first
read is in it) and compute the totals, the discount reason and the payment check again → write the
four snapshot columns and `discountReason` → insert `Payment` rows → create `Debt` if a DEBT leg
exists → write `ORDER_CONFIRMED` audit (it carries the reason).

Two answers come from the claim and the re-check. A bill whose lines changed since the ticket loaded
answers 400 `PAYMENT_MISMATCH` in Uzbek, with both sums ("To'lovlar … so'm, hisob esa … so'm. Hisob
o'zgargan bo'lishi mumkin — qayta tekshiring."); the throw rolls the claim back, so the bill stays
SENT and nothing is charged, and the ticket reloads it (`confirmErrorOutcome`). The losing confirm of
two answers 409 `ILLEGAL_STATE` "Bu hisob allaqachon yopilgan" (a bill already cancelled reads
"Bu buyurtma bekor qilingan") and the ticket lets the bill go.

The large-discount alert names the reason and the confirming admin (`approvedBy`). The confirm body no
longer reads `waiveServiceCharge` or `discountId`.

After the commit, in this order: flush the deferred socket emits (`order:closed`) → **print the
bill** → fire the Telegram owner alerts. The response waits for each alert, up to 5 s apiece
(`alertService.send`; a slower send finishes in the background, its error caught), so they go
last: a slow Telegram must hold neither the other screens nor the customer's slip. A transaction
that throws emits, prints and alerts nothing.

**A printer failure no longer undoes the sale** (PRD 14 G6). The bill stays CLOSED with its
payments, and the response carries `billPrinted: false` and the error. With a printer chosen, a
failed print leaves its own `PrintJob` row marked FAILED; with none chosen the print stops before
any row exists and throws `PRINTER_NOT_CONFIGURED` (409, "Chek printeri tanlanmagan"; `reprint-bill`
answers the same). The response carries `printErrorCode` beside `printError`, and the ticket's notice
reads the code, so a missing printer says "Sozlamalarda tanlang". The Tasdiqlash screen shows
"Chek chiqmadi" (Uzbek text from `renderer/lib/confirm-result.ts`, never the server's English error), starting
with the bill's name — its table, or `Olib ketish #ABC123` without one — because several notices
stack when the printer is out of paper. The notice stays until the admin closes it ("Yopish") or
reprints ("Qayta chop etish", `POST /api/orders/:id/reprint-bill`, ADMIN/OWNER, CLOSED orders
only); a reprint that fails shows the notice again. Every toast of the confirm loop sits
bottom-centre (`ApprovalQueuePage.tsx`): the Toaster's bottom-right corner is the next bill's
TASDIQLASH, enabled in the same render that raises the last bill's toast.

### Bill math (`lib/bill-math.ts` `billTotals`, `billing.service.ts`)

```
subtotal      = Σ(qty × unitPriceSnapshot)  WHERE menuItem.kind = FOOD    ← service excluded
discount      = min(typed so'm amount, subtotal)   — no cap, no preset (money rules D3)
netFood       = subtotal − discount
serviceCharge = Σ(qty × unitPriceSnapshot)  WHERE menuItem.kind = SERVICE
total         = netFood + serviceCharge
```

**Service charge is not a setting.** It is `MenuItem` rows with `kind = SERVICE` that the waiter
adds like any other item, quantity typically = number of customers. It is waiter income, excluded
from revenue and profit, and never discounted. `Order.serviceChargeSnapshot` is the waiter's earnings.
`Order.serviceChargeWaived` survives for historical bills; confirm no longer accepts a waiver
(money rules §4 (38)), so a Xizmat haqi line still on the bill is always charged. Taking it off is a
line removal, not a switch: on Buyurtmalar (`OrderPanel.tsx`, since 0.2.3) the admin can lower or
remove the Xizmat haqi line of an open order like any other line, and on a sent bill that writes
`ORDER_LINE_REMOVED` / `ORDER_LINE_CHANGED` with who and how much. A waiter can do it on a sent
bill only under `waiter_sent_edits` (§1).

Order history is never deleted: every closed and cancelled order stays in the database. Buyurtmalar
lists Yopilgan and Bekor qilingan for one trading day, and since 0.2.4 those two tabs carry a day
picker (Bugun, Kecha, any date, `OrdersPage.tsx`) so the orders of an earlier day can be opened
after 05:00 moves "today" on. Yuborilgan and Qoralama stay unscoped. Since 0.2.5 the picker is a
row of its own above the search, on every tab (in 0.2.4 it sat in the header only on those two tabs,
and on the till's 1024px screen nobody found it); picking a past day from an open tab opens Yopilgan.

**A discount is a typed whole so'm amount with a reason** (money rules D3, built on
`feat/money-rules`). There is no cap and no preset: `max_discount_amount`, the `Discount` table,
`Order.appliedDiscountId`, `/api/discounts` and the Chegirmalar page are gone (migration
`20261002150000_drop_discount_presets`; a bill closed against a preset got the preset's name as its
reason). Confirm refuses a discount above 0 without a non-blank `discountReason` (at most 200
characters), stores it on `Order.discountReason`, and Buyurtmalar and Hisobot show it under the
amount; the receipt does not. The large-discount alert (`alert_discount_threshold`, 50 000) carries the reason
and who gave it.

Payments: `CASH | CARD | DEBT`, mixed allowed, must sum exactly. At most one `DEBT` leg per bill,
never of 0, and every leg a whole so'm ≥ 0 (PRD 14 G3; `lib/money-input.ts`). **There is no AVANS
payment method** — avans is a repayable `Expense` on the outflow side, unrelated to this path.

On the ticket a discount typed after a Karta or Nasiya leg comes off the newest such leg once Naqd is
at 0 (`fitLegsToDue`). An optional **Olindi** beside Naqd shows **Qaytim** = Olindi − Naqd
(`cashChange`); it is display only — never sent, stored or printed (D20).

### Closing an unpaid order (`OrderTicket.tsx`)

Adding a `DEBT` leg opens the **debtor picker** in the panel's middle, in the slot the keypad uses.
It lists everyone already in the debt ledger — `GET /api/debts`, folded to one row per trimmed
`debtorName`, outstanding summed, most recently seen first — so the usual case is one tap and no
typing. `+ Yangi qarzdor` swaps to a plain 48px text field for someone new. Picking a known debtor
carries their `debtorPhone` into the confirm body for free; a typed name sends none. The ticket
sends one Nasiya leg and drops one still at 0 (`toPayments`, `renderer/lib/payment-legs.ts`); the
server answers 400 to a second leg or a leg of 0.

`needsDebtor` (`:124`) keeps TASDIQLASH (`:227`) disabled until a name is set, so a nasiya can
never close anonymously. TASDIQLASH's blockers (`confirmBlocker`, `lib/ticket-gate.ts`) — a missing
reason and a missing debtor — show in the foot beside the button. The service charge is **not** waived on this path — the whole `due`,
waiter's pay included, goes onto the debt, which is what `serviceChargeSnapshot` being the waiter's
earnings requires. A 100% food discount likewise still leaves the service charge owed; that is
correct, not a bug, and nasiya is what settles the remainder.

---

## 3. Roles

| Role | Surface | Can do |
|---|---|---|
| **OWNER** | master admin UI + Telegram | Everything. Receives the day report when the day is closed, or at 05:00 marked *kun yopilmadi* (§9). |
| **ADMIN** | master admin UI | Menu/tables/users/stock (Ombor), confirm+pay, cancel, expenses, debts, audit read, **Hisobot and profit** (money rules D18, D22). |
| **WAITER** | mobile or order app | PIN login, create/edit/send orders, transfer own orders, cancel own drafts (a sent order only when the owner's setting `waiter_sent_edits` is on). Never receives tan narx or food cost: order lines go out through `toClientLine` (`lib/client-order-line.ts`). |

Role gating is server-side via `requireRole` on every router. The admin UI's 17 React routes are
**not** individually role-gated — only the sidebar filters by role (`Sidebar.tsx:144`). URL-hash
navigation to a hidden page renders it, but the API behind it returns 403. Server is the real gate.

---

## 4. Count-based inventory

Refactored 2026-08-13 on `feat/count-based-inventory`, replacing the ingredient/recipe/FIFO model
outright — no ingredients, no recipes, no batches, no unit conversions. Every `MenuItem` carries a
count; a sale subtracts from it; margin is `price − costPrice`. Design doc:
`docs/superpowers/specs/2026-08-13-count-based-inventory-design.md`.

### Three modes, one item

`mode` (`SERVICE` / `COUNTED` / `UNCOUNTED`) is a create-time request field (`menu.service.ts`
`CreateItemMode`) that writes `kind` + `counted` — both **persisted and editable later** via
`PATCH /api/menu/items/:id`, unlike the old create-time-only discriminator. Toggling `counted`
resets `stockCount` to `NULL` in either direction (`menu.service.ts:197-202`) — items are no
longer locked to their creation mode.

| Mode | `kind` | `counted` | Behaviour |
|---|---|---|---|
| `SERVICE` | SERVICE | ignored | never counted, never costed, excluded from subtotal |
| `COUNTED` | FOOD | `true` | `stockCount` gates availability; `costPrice` required on create and edit (D4) |
| `UNCOUNTED` | FOOD | `false` | never runs out (choy); its `costPrice` (required, D4) books real COGS |

### `stockCount` / `costPrice` — independent

- `stockCount` `NULL` = "sanoq kiritilmagan" (never counted) — **blocks the sale exactly like 0**.
  SQL `NULL >= n` is not-true, so the atomic decrement guard rejects it for free
  (`menuRepo.decrementStockAtomic`, `menu.repo.ts:117-122`).
- **A FOOD dish cannot be saved without a tan narx** (money rules D4, `lib/cost-rule.ts`,
  `menu.service.ts`): create answers 400 "Taomning tan narxini kiriting" without one, and so does any
  edit of a dish that still has none, except switching it active or inactive. Menyu's form has the
  field. SERVICE items never carry one.
- Dishes that already have `costPrice` `NULL` (legacy rows) keep trading: the sale goes through,
  books **0 COGS**, Sanoq, Keldi and the on/off switch work. They are listed by
  `GET /api/stock/missing-cost`, counted as `missingCostCount` on `/api/finance/daily`, shown with a
  `Tan narxsiz` chip in Ombor, and the day's profit reads too high by their food cost until a tan
  narx is entered (Kunlik moliya says so). An uncounted item with a cost books real COGS — fixes the
  old UNTRACKED "100% margin" bug (audit `M-64`).
- Counts are whole numbers. Combos decrement each component's own count by its component quantity
  (`order.service.ts:393-397`).

### Sale and restore (`stock.service.ts`, same two entry points `order.service.ts` calls)

`consume(line, portions, tx)`: `kind = SERVICE` → no-op. `counted = true` → one atomic conditional
`updateMany` guarded by `stockCount >= portions`; no row matched → `Errors.OutOfStock`, the line
transaction rolls back (`counted = false` skips straight past this). Then
`cogsSnapshot += costPrice × portions` (0 when `costPrice` is NULL). Crossing to 0 emits
`menu:itemAvailability` to `all` (§7) and fires the owner Telegram stock-out alert
(`alertService.itemStockOut`).

`restore(line, portions, tx)` fires on quantity decrease, line cancel, and order cancel from
**both** `DRAFT` and `SENT` — `maybeRestoreLineStock` still never reads order status
(`order.service.ts:167-180`, deliberate, commit `000e540`) — and on the automatic cancel of a stale
draft. Every cancellation restores, except the portions the item's latest Sanoq already counted
(`OrderLine.countedQty`, money rules D26), which never return. No path consumes without a way back,
now that `WALKOUT` is gone (§11, §13) and the draft cleanup cancels instead of deleting (§9).
`cancelOrder` and `cancelStaleDraft` claim the order first and restore from the lines they re-read
inside the transaction after the claim, so a line added or cancelled since their first read is
neither missed nor restored twice.
Unconditional atomic increment, guarded to non-NULL counts only (a line restored after `counted`
was toggled off-then-on just leaves the item awaiting its first count). Of the portions leaving a
line, `restoreSplit` (`lib/stock-restore.ts`) sends back only the newest ones, the `quantity −
countedQty` added since the Sanoq; the first `countedQty` portions are already out of the count and
stay out, and `countedQty` follows the quantity down (`min(countedQty, quantity − removed)`).
`cogsSnapshot` is
recomputed **proportionally** — `new = old × remainingQty / quantity` — instead of unwinding a
peel ledger; this preserves the frozen at-add-time cost even if `costPrice` changed since. A line
already marked `isCanceled` keeps its snapshot (already excluded from every report).

### The two admin verbs — `POST /api/stock/*` (ADMIN+OWNER, `stock.routes.ts`)

- **Keldi** (`restock`) `{ qty, paidUzs?, setCostFromPaid?, note? }` — `stockCount += qty`.
  Optional `paidUzs` creates an excluded `Mahsulot xaridi` `Expense` (reason `Keldi: {name}`)
  linked via `StockEntry.expenseId`, deriving `unitCost = paidUzs ÷ qty`; `setCostFromPaid` also
  writes `costPrice = unitCost`. The entry records `costPriceBefore` and `costPriceSet` (whether this
  Keldi wrote the tan narx; migration `20261004100000_stock_entry_cost_before`), and a paid Keldi
  raises the large-expense alert like any expense.
- **Sanoq** (`count`) `{ countedQty, note? }` — sets `stockCount` **absolutely**, not additive.
  The only stock correction mechanism.

Both write an append-only `StockEntry` (`RESTOCK`/`COUNT`, before/after) + `AuditLog`
(`STOCK_RESTOCKED`/`STOCK_COUNT_SET`) — that pair is the whole detective control on count edits.
Sales are **not** journaled in `StockEntry`; they're reconstructible from `OrderLine`s. A
menu-create with an initial count journals one `StockEntry(COUNT)` with `countBefore` NULL.

**Sanoq and open orders (D26):** a Sanoq counts what is on the shelf, so every portion an open
order already holds is out of that count. In the same transaction `count` sets `countedQty =
quantity` on each live line of the item on a DRAFT or SENT order
(`orderLineRepo.settleOpenLinesForCount`) and writes how many portions that was as
`heldByOpenOrders` on the `STOCK_COUNT_SET` audit row. A cancel after the Sanoq, by hand or by the
automatic stale-draft cancel, then returns nothing for those portions, and the count stays what was
counted; portions added after the Sanoq still come back. `cogsSnapshot` shrinks as before, whether
or not portions went back. Migration `20261002130000_order_line_counted_qty` adds the column
(default 0) and backfills the lines open when it runs: a live line on a DRAFT or SENT order created
before its item's latest Sanoq gets `countedQty = quantity`. Closed and cancelled lines keep 0. The
backfill is approximate, and only for bills open at the moment of the upgrade.

**Corrections:** a wrong count → another Sanoq (overwrites). A wrong restock → undo the Keldi payment
(`POST /api/expenses/:id/reverse`, §5): the undo takes back the delivered portions
(`stockService.undoKeldiPayment`, `lib/keldi-undo.ts`) — not when a Sanoq was taken after the Keldi
(the count already says what is on the shelf), and never below 0 — and puts back the tan narx the
Keldi replaced, but only if that Keldi set it, nobody has changed it since, and no later Keldi that
is still standing set it (a later Keldi that was itself undone does not count; undo B then A returns
the original). An old Keldi row from before this build has `costPriceSet` false and leaves the tan
narx alone. The undo is not same-day only any more; a Keldi of a past day is undone as a correction
(§5). A wrong quantity beyond that needs its own Sanoq. §5's
`dailyLedger.outflow.ingredientPurchases` sources these from `StockEntry` now — same formula,
different query.

### Availability

`effectivelyAvailable = isAvailable && (kind === SERVICE || !counted || (stockCount ?? 0) > 0)`
(`menu.service.ts:55-72`). `NULL` count is unavailable, same as 0. Waiter DTO field names are
unchanged from before the refactor.

### Ombor (`/ombor`, ADMIN+OWNER) replaces Ingredients/Purchases/Recipes

One list of counted `FOOD` items — count ("—" at NULL, red badge at 0), tan narx or the
`Tan narxsiz` chip, last entry date — with **+ Keldi** / **Sanoq** row actions and a per-item entry
history drawer. A `Tan narxsiz` filter and panel (`MissingCostList.tsx`, from
`GET /api/stock/missing-cost`) lists the dishes that still need a tan narx; Kunlik moliya links to it
while any remain.

### What's still in the schema but dead

`Ingredient`, `Recipe`, `RecipeIngredient`, `RecipeEdit`, `Purchase`, `OrderLineBatchConsumption`,
`WasteEvent`, `Stocktake`, `StocktakeEntry`, `IngredientMovement` are still **declared** in
`schema.prisma`, and their DB tables and historical rows are untouched — but every service and
repo that read or wrote them is deleted (§11's dead-code note). This is deliberate: dropping the
tables needs a backup mechanism that doesn't exist yet. There is no live code path onto them —
don't add one; inventory history predating 2026-08-13 is frozen in these tables, unqueried.

---

## 5. Finance vocabulary

Every window here is a **trading day** (money rules D11): `[05:00, 05:00)` Tashkent, UTC+5 all
year, from `server/lib/time.ts` (`tradingDayRange`, `tradingMonthRange`). A bill closed at 02:30
belongs to the evening before, and a trading month runs from 05:00 on the 1st to 05:00 on the next
1st. Receipts and stored timestamps (`closedAt`, `occurredAt`, `paidAt`, audit rows) keep the real
time; only grouping uses the trading day. Past data regrouped by computation when this landed:
nothing was migrated. The API in three lines: every `date=YYYY-MM-DD` names a trading day, `from`
and `to` are inclusive trading days and `month=YYYY-MM` is a trading month (a day that does not
exist, such as `2026-02-30`, answers 400 `Sana noto'g'ri`); every `date` in a response is a
trading-day key and the default "today" is `tradingDayOf(now)`; the helpers are `tradingDayOf`,
`tradingDayStart`, `tradingDayRange`, `tradingDayRangeAt`, `shiftTradingDay`, `tradingDayAnchor`,
`isTradingDayKey`, `isSameTradingDay`, `tradingMonthOf`, `tradingMonthRange`, `tradingMinutes` and
`clockToTradingMinutes`, and the old calendar-day helpers are deleted. The renderer has the same
rule in `renderer/lib/trading-day.ts` and the waiter app in `MyDayScreen`.

Canonical formulas live in `reports.service.ts → dailyLedger` (parallel queries, all half-open
trading-day windows). `dailyLedger(day)` is `ledgerForRange(start, end, label)` over that day's
trading-day window; closing the day (below) asks the same function for the window between two
counts. Read those fields; do not recompute.

```
netSales       = Σ subtotalSnapshot − Σ discountAmountSnapshot        (CLOSED orders, by closedAt)
cogs           = Σ OrderLine.cogsSnapshot                             (CLOSED orders only)
operating      = expenses EXCLUDING seed-cat-ingredients              (already counted via COGS)
                 + write-off losses booked on the day (avans and nasiya, money rules D14)
profit         = netSales − cogs − operating
realCashIn     = orderCash + orderCard + debtRepaidCash + debtRepaidCard + expenseReturns
cashOut        = expenseGross − sameDayReversal + waiterPayouts      ← NOT expenseNet
drawerMovement = realCashIn − cashOut                                 (card included; see "Kassa" below)
```

**The words (money rules D17), one meaning each.** `dayMoney` (`lib/day-money.ts`) works them out once
from the ledger's sums and the result is exposed as `money` on `dailyLedger`, on `monthly` (each row
and `totals.money`), on `summary` and on `/api/finance/daily`. Screens, Telegram, the PDF and Excel
read it; no arithmetic on money happens outside the server, and the rows a block shows add up to the
total it shows.

| Word | Means | Field |
|---|---|---|
| Sotuv | Food after Chegirma; never Xizmat haqi | `money.sotuv` |
| Xizmat haqi | The waiters' money, its own line | `money.xizmatHaqi` |
| Kirim | All money received, split Naqd / Karta | `money.kirim.{naqd,karta,jami}` |
| Chiqim | All money paid out: expenses, Mahsulot xaridi, Keldi, avans given, waiter payouts | `money.chiqim.{naqd,karta,jami}` |
| Tan narx | Food cost of what was sold | `money.tanNarx` |
| Xarajat | What reduces profit: operating expenses and write-off losses | `money.xarajat` |
| Kassa | Naqd Kirim − naqd Chiqim: the drawer, **cash only** | `money.kassa` |
| Foyda | Sotuv − Tan narx − Xarajat | `money.foyda` |

Notes that keep these honest:

- **Kassa is cash only.** Karta money and nasiya are never in it; the card figure is `kirim.karta`.
  `cashflow.drawerMovement` (card included) is still in the DTO for the smokes and nothing shows it.
  Xizmat haqi paid in cash stays inside Kassa until a waiter payout is recorded (payouts are naqd
  Chiqim, never Xarajat, §5 "Waiter pay").
- **`money.tanNarx` is the residual that keeps `money.foyda` equal to the ledger's profit** (a day's
  food cost can end in .5, and `cogsForProfit` makes the three terms add to the rounded profit), so it
  can sit 1 so'm below `pnl.cogs` on such a day.
- A per-dish or per-category margin (revenue − cost) is **Ustama**, never Foyda; the dish table's
  gross column is **Ovqat jami** (it is before Chegirma, so it does not equal Sotuv).
- Hisobot's range (`summary.money`), month and days agree with each other: the range's Naqd/Karta
  Chiqim split and its category list use the same-trading-day reversal rule as the days and the month
  (`lib/reversal-day.ts`); the older `cash.*` range figures keep their range-wide rule, so on a range
  holding a cross-day undo `cash.totalOut` can differ from `money.chiqim.jami`. Read `money`.
  `summary.cash.*` is still read: Umumiy's "Kirim va chiqim" block takes `cash.debtRepaid` and
  `cash.expenseReturns` from it (`report-range-view.ts`; those two follow the same rule), and
  `cash.totalOut`, `cash.expensesByCategory` and `cash.farq` only by e2e 17, 20 and 93 and by
  `scripts/smoke-cashflow-reversal.ts`.
- **A range takes Sotuv from the bills, as a day and a month do.** `summary` sums
  `subtotalSnapshot` over the closed bills (`billsGross`) and the line `cogsSnapshot` over every sold
  line (`billsCogs`) and feeds `money` and `pnl` from them, so editing a dish's kind later cannot move
  an old range (the category table still groups by the dish's current kind). To keep that true, a
  dish with a sold, non-cancelled line on a CLOSED bill cannot change its kind: 409
  `DISH_SOLD_KIND_LOCKED` (`menu.service.updateItem`; saving the same kind is an ordinary save).
- **A month's totals are the sum of the rows it shows** (`sumDayMoney`, `lib/day-money.ts`;
  `monthly` `totals.money`). The once-rounded month figures stay under `salesBasedProfit`,
  `cashflowBasedNet` and the like, and nothing displays them. Where one table prints a Tan narx that
  is not the sum of its rows (a day's dish table, Umumiy's category table, the Excel Sotuv sheet) the
  server sends `rounding` and the screen shows a `Yaxlitlash farqi` row above Jami, so the rows add up
  to Jami and Jami's Tan narx equals `money.tanNarx` (`tanNarxTableTotals`). A range over two days
  whose cost ends in .5 can still differ by 1 so'm from the month's Jami (known limits, below).
- **Words on the screens.** Cash paid on bills is `Naqd to'lov` / `Karta to'lov` everywhere (Kunlik
  moliya, Hisobot, the PDF and Telegram): it includes Xizmat haqi, so it is never called Sotuv. The
  close form's window cash is `Oraliqdagi naqd kirim` / `Oraliqdagi naqd chiqim`. The debt panel's
  amount is `To'lov summasi`; the confirm ticket says `Yetmayapti: X` when the legs are short of the
  bill and `Ortiqcha: X` when over (`balanceLine`), and `Olindi kam` when Olindi is below Naqd (it was
  `Yetmaydi`); Hisobot's difference is `Tafovut`; Ombor's button is `Keldini saqlash`. Hisobot's
  Buyurtmalar register folds each bill's money into one **To'lov** cell listing only the non-zero
  legs in the order Naqd, Karta, Nasiya (`orderPayLines`, a cancelled bill one dash); the discount
  is a `Chegirma: X` sub-line under Ovqat jami and only when there is one.
- **Ink tokens.** Money drawn as text uses `text-success-ink`, `text-warning-ink` and
  `text-destructive-ink` (`text-owed-ink`); the pale fills `--success`, `--warning` and `--destructive`
  are fills only (`docs/design/BLOCKS_C1.md`).

**`Expense.paymentMethod`** (`CASH` | `CARD`, default CASH; migration
`20261003100000_expense_payment_method`, one added column). The expense form has a Naqd/Karta toggle
preset to Naqd. A Karta expense reduces profit and Chiqim but not Kassa. An undo's REVERSAL row copies
its original's method; a paid Keldi books Naqd; an avans return is always naqd Kirim. Nasiya is never
a method for an expense.

**The cash-drawer rule.** Always use `cashOut` (same-day-reversal aware), never `expenseNet`.
A purchase from an earlier trading day deleted today writes a REVERSAL stamped today, but its cash
left the drawer on an earlier day; subtracting it from today inflates the drawer. `sameDayReversal` only counts
REVERSALs whose original falls in the same window (`lib/reversal-day.ts`, the one rule the days, the
month and the range's `money` all ask). This was a real production bug — see
`docs/MOLIYA_KASSA_HISOBLASH_XATOSI.md`. A new undo is stamped on its original's own moment, so it
nets on the original's day; REVERSAL rows an older build stamped on the day of the undo still count 0
on the undo's day.

P&L and cash flow are **separate** and were correct — don't "fix" one using the other.

Expenses: `ACTIVE → REVERSED` plus a mirror `REVERSAL` row. Repayable expenses (avans, zalog) sit
in `pendingRepayable` until returned or written off. An avans written off books its loss on its
**write-off day**, not the day it was given; an undone avans counts for nothing. An avans that money
came back on cannot be undone (409 `AVANS_HAS_RETURNS`), nor one that was written off (409
`AVANS_WRITTEN_OFF`; both checked again inside the undo's transaction, and written-off wins when both
hold), and a return on an undone avans is refused (409 `AVANS_REVERSED`); `recordReturn` re-reads the
row and its returns inside its transaction, so two returns at once can never exceed the avans. An
undone avans reads `CANCELLED` (`Bekor qilingan`) as its repay status and is left out of the open
avans search and of the Chiqimlar tile `Qaytishi kutilayotgan avans`. An avans return is booked when
it is recorded: the server stamps its time, and the endpoint takes no `receivedAt`.

**Where an expense may be written, and Mahsulot xaridi** (money rules D13, D15, D23;
`lib/expense-day.ts`, `expense.service.ts`). `POST /api/expenses` takes `kind`
(`OPERATING` | `FOOD_PURCHASE` | `OWNER_DRAW`; `FOOD_PURCHASE` files it under the ingredient category,
**Mahsulot xaridi**, `OWNER_DRAW` under **Egasi oldi**) or a `categoryId`, `paymentMethod` and
`occurredAt`; a `kind` that contradicts the category answers 400. Mahsulot xaridi is **Chiqim, not
Xarajat**: it leaves the till and never reaches profit, because the food reaches it through tan narx
when sold; it is never repayable. **Egasi oldi** (2026-12-03, `lib/expense-kind.ts`, category
`seed-cat-owner-draw`, inserted by migration `20261203110000`) is cash the owner takes during the day:
Chiqim, never Xarajat, never repayable, its own row in Kunlik moliya's cash panel
(`outflow.cashOutNaqdOwner`). It is not the day-close handover (Egasiga berildi), which stays outside
the ledger. The form opens with **no kind chosen** and refuses to save until one is picked
(`KIND_NOT_PICKED`, `renderer/lib/expense-form.ts`): on the live till food was saved under the default
Xarajat. Which day an entry may go to:

- today's trading day (including 00:00–05:00, §5 above), at or after the latest count: an ordinary
  entry;
- a later day: 400 `FUTURE_DAY`, nothing written; a moment later than now by more than 60 s on
  today (`isLaterThanNow`, `FUTURE_TOLERANCE_MS`): 400 `FUTURE_MOMENT`, nothing written (a later day
  still answers `FUTURE_DAY`; the form sends only noon of a past day, so it never meets this);
- an earlier trading day (`isClosedDay`: every trading day before today's, a recorded close or
  not): 409 `PAST_DAY_NEEDS_CORRECTION` unless the body carries `correction: true`. With it the
  entry is a **correction**, however far back (D23), written to the day the cash left (the form
  stamps noon Tashkent of the chosen day) through `dayCorrectionService.apply`;
- a moment **before the latest close's `closedAt`**, even today (P5): the same 409 and the same
  `correction: true`, because that cash was already counted. The date rule `isClosedDay` is
  unchanged; the count rule is added beside it (`isCountedMoment`, `lib/expense-day.ts`). A moment
  exactly at the count belongs to the next window, and an entry with no time is stamped now, so it
  is after the count and ordinary.

**Correcting a past day** (`services/day-correction.service.ts`). A change to a past trading day is
made only through `dayCorrectionService.apply`: it refuses a day that is not past, serialises
corrections, reads the day's profit before, runs the change and its own `DAY_CORRECTED` audit row in
**one transaction** (a failed write leaves neither), reads the profit after outside it (the master
has one SQLite connection) and messages the owner after the commit with what changed, who, and
Foyda before and after. If the after-read fails the change stays saved, the call still resolves and
its `after` falls back to `before`: never decide money on the returned figures. A correction that
leaves profit alone (an avans, a Mahsulot xaridi) still writes the row and sends the message. Every
write passed to `apply` writes its own audit row inside the transaction.

**Undoing an expense** (`POST /api/expenses/:id/reverse`, body `note` and optionally `correction`).
The undo **claims the expense first, inside its transaction** (`expenseRepo.markReversedIfActive`),
so two undos at the same moment write one REVERSAL row and one Keldi take-back and the loser answers
409 `EXPENSE_ALREADY_REVERSED`. The REVERSAL copies the original's `paymentMethod` and is stamped on
the original's moment. An undo for a past day, or of an entry made before the latest count (the
original's moment is before it), needs `correction: true` and is a correction like an entry; a paid
Keldi's undo also takes back its portions and tan narx (§4). The old rule that an
undo was same-day only (`EXPENSE_REVERSAL_SAME_DAY_ONLY`) is gone.

No money endpoint accepts a client-sent time that decides a ledger day except the expense date
(`occurredAt`), which the rule above guards: a debt repayment's `paidAt` and an avans return's
`receivedAt` were removed and the server stamps them, **inside the transaction that writes the
row** (as does a paid Keldi's and an expense without a time), so a cash entry can never carry a
moment from before a count that committed after it. Debts are created only from a CLOSED order
with a DEBT payment leg (one per bill); repayments are append-only and belong to the trading day received.

**Debt repayment and write-off** (PRD 14 G2, `debt.service.ts`, `debt.repo.ts`). A repayment is one
conditional decrement of `remainingAmount` (`applyRepayment`, the transaction's first write), so two
at the same moment both count and together can never overpay; the loser answers 409
`DEBT_NOT_OPEN` or 400 `DEBT_OVERPAY`. Every debt but a PAID one stays repayable, **a written-off
one included** (money rules D14). A write-off re-reads the debt inside its transaction, refuses
unless it is OPEN or PARTIAL, records the balance it finds there and claims the status
conditionally (`writeOffIfOpen`); the loser of two simultaneous write-offs answers
`DEBT_ALREADY_WRITTEN_OFF`. `writtenOffAt` is stamped inside that transaction, and a debt is written
off once.

**A written-off debt stays WRITTEN_OFF until it is paid in full; its loss is what is still unpaid**
(D14, D24). There is no `Debt.writtenOffAmount` column: the figure is derived from the debt and its
repayments (`writtenOffAmountOf`). The write-off day's Xarajat carries the loss as it stands now.
A payment on a debt written off on an earlier trading day is Kirim on its own day, never that day's
profit, and the write-off day's loss shrinks by it: that change to a past day is a correction
(`dayCorrectionService.apply`, §5: a `DAY_CORRECTED` row, the owner is messaged), recorded by the
payment's transaction. A payment on the write-off's own day is no correction. Paying the rest takes
the loss to 0 and the debt to PAID. The write-off day's NASIYA row in Hisobot keeps its as-of-day
figure (the amount written off then, so the row still adds up) and, when a later payment reduced the
loss, shows a `zarar hozir: …` line with the loss now; a fully repaid write-off stays listed on its
day with `zarar hozir: 0`. Qarz qoldig'i leaves the debt out and Qarzlar' open balances still add up
to it. The repayment endpoint takes no `paidAt`: the payment is booked when it is recorded.

**Waiter pay** (money rules D16, D25; `waiter-pay.service.ts`, `WaiterPayout`, migration
`20261004110000_waiter_payouts_and_write_offs`, and `20261210100000_waiter_payout_period` on
`feat/salary-range`). Xizmat haqi is the waiters' money, not revenue. Maoshlar
leads with each waiter's **range of days** (since `feat/salary-range`, 2026-12-10; it was the month before:
the till's own data showed waiters paid by the week, with each payment typed in as an ordinary expense
because the month view could not give a week's figure). The range is any run of trading days, both ends
included, at most 367 and on screen never ending after today; the screen opens on this week (Monday to
today) and offers Shu hafta, O'tgan hafta, Shu oy, O'tgan oy and two date fields. Per waiter:
**Ishlagan** (Xizmat haqi of the range's closed bills), **Berilgan** (the payouts the range counts),
**Davr qoldig'i** (`due` = Ishlagan − Berilgan, negative when more was given) and **Qoldiq**. A payout
recorded from Maoshlar **names the days it pays for** (`periodFrom`, `periodTo`: trading-day keys, both
or neither, in order, not ending after today's trading day, else 400 `VALIDATION`) and **Maoshlar counts
it on `periodTo`**; a payout that names none (one entered at the day's close, or any older row) counts on
the trading day it was paid. So a week paid the morning after it ended is that week's Berilgan, and a
past range can be paid today. A payout for a period that shares days with the range shown but ends
after it is not Berilgan there; it comes back as the row's `overlaps` and the pay panel warns that some
of the days were paid as part of another period. **The cash ledger does not use the period**: the
payout is naqd Chiqim on the trading day it was paid (`paidAt`), as below. Qoldiq counts earnings and
payouts (by the same counting day) from the same start
(`waiter_pay_since`, a trading-day key; the migration stores `date('now')`, the upgrade's own date,
which is its trading day because UTC is five hours behind Tashkent and 05:00 is the boundary, and never
overwrites an existing row; earlier days count as paid; **only the OWNER can change it**, in Sozlamalar,
group "Ofitsiantlar haqi", field `Ofitsiant haqi hisobi boshlanadigan kun`: a real trading-day key, not
after today's trading day, else 400 `VALIDATION`; ADMIN cannot edit it (403) but can still read it, the
same date Maoshlar shows as `since`; an empty or malformed value falls back to the 1st of the current
trading month with one logged warning). Maoshlar and the close's unpaid figure list **every WAITER and
anyone else with a non-zero earned or paid figure** (an OWNER or ADMIN who took a bill; deactivated users
included; `earners`, `waiter-pay.service.ts`); an owner or admin with nothing is not a row. A payout is
`POST /api/finance/waiter-payouts` (`waiterId`, whole so'm, not zero, optional note); it goes to a WAITER
or to any user who has a row in Maoshlar, and anyone else answers 400 `Maosh faqat ofitsiantga
beriladi`; a **negative amount is cash taken back**. It is stamped when it is recorded, audited
(`WAITER_PAYOUT_RECORDED`) and is **naqd Chiqim on its trading day, never Xarajat** and never profit:
it joins `cashOut` and `money.chiqim.naqd` on the day, the month and the range, so Kassa falls and
Foyda does not, and a 03:00 payout on the 1st belongs to the month before. Until it is recorded, a
cash Xizmat haqi stays inside Kassa. The Maoshlar pay form works in any range (the payout is recorded
for the range on screen, so its figures move); the day close mounts the same panel without a range,
where it shows the current month and Qoldiq and the payout names no days. Chiqimlar' Chiqim tile is the ledger's
`money.chiqim` and lists the day's payouts read-only, while the expense totals stay expense-only;
every breakdown of Chiqim carries `Ofitsiantlarga berildi` as its own line so the parts add up
(Kunlik moliya: Mahsulot xaridi + Ofitsiantlarga berildi + Egasi oldi + Boshqa = Chiqim naqd). A waiter can
neither read nor record payouts.

**Closing the day** (money rules D12, D21; P5; `services/day-close.service.ts`, `lib/day-close.ts`,
`DayClose`, migration `20261005100000_day_close`). A close is a **cash count**, and it runs from count
to count: its window is `[windowStart, closedAt)`, half-open, where `windowStart` is the previous
close's `closedAt` (the first close ever starts at its own trading day's 05:00) and `closedAt` is the
server's clock at the count. The trading-day ledger (`[05:00, 05:00)`) is unchanged and is a
different span: money booked after the count belongs to the next close and, as always, to its own
trading day. Over the window, in whole so'm (the figures come from `ledgerForRange`'s `money.kirim.naqd`
and `money.chiqim.naqd`; nothing is recomputed):

```
Ertalab kassada  = the previous close's Ertaga qoladi (typed once, on the very first close)
Kutilgan         = Ertalab kassada + naqd Kirim − naqd Chiqim      over the window
Farq             = Sanaldi − Kutilgan                              (Sanaldi = counted, typed)
Egasiga berildi  = Sanaldi − Ertaga qoladi                         (Ertaga qoladi = carryOver, typed)
next Ertalab kassada = this Ertaga qoladi
```

The handover (Egasiga berildi) is **not Chiqim**: it never enters the ledger and only sets the next
opening. The row stores, as the screen showed them at the count, `opening`, `cashInAtClose`,
`cashOutAtClose`, `expectedAtClose`, `counted`, `carryOver` and `unpaidServiceAtClose`, with who and
when. Every figure the API and the screens show is **re-read live** from the ledger over the stored
window (`figures`); the DTO's `corrected` is true when the live Kutilgan differs from
`expectedAtClose`, that is, when money was booked into the counted window afterwards.

The endpoints, all ADMIN + OWNER (`/api/day-close`): `GET /current` (the preview of a close made now:
the trading day, `alreadyClosed`, `firstClose`, `windowStart`, Ertalab kassada (null on a first
close), naqd Kirim and Chiqim, Kutilgan, the waiters' unpaid Qoldiq and the count of open orders),
`GET /day/:day` (that day's close or null), `POST /` (the count: `counted`, `carryOver`,
`expectedSeen`, and `opening` on the first close only) and `PATCH /:id` (a correction). The guards,
all refused before anything is written:

- **The day closed is the server's current trading day, with one exception** (`closeDayFor`,
  `lib/day-close.ts`): a count made from 05:00 up to 12:00 Tashkent, when the previous trading day has
  no close of its own, closes **that previous day** (an admin who forgot last night's count). From 12:00
  on, or when the previous day is closed, it closes today. This is a controller default pending the
  owner's answer (open questions below). The body names no day or time, and a day can be closed once:
  409 `DAY_ALREADY_CLOSED`. Two closes at once save one and refuse the
  other (the claim is re-checked inside the transaction; the unique `day` and `previousCloseId`
  back it; a pair on either side of 05:00 answers `DAY_CLOSE_STALE`).
- `expectedSeen` is the Kutilgan the admin counted against; if money moved since, 409
  `DAY_CLOSE_STALE` and nothing is saved. Its message quotes the new Kutilgan when it is known (the
  seen figure differs; or the previous close's Ertaga qoladi was corrected meanwhile, quoted as the
  corrected opening plus the window's cash) and otherwise says `Kassa o'zgardi. Qaytadan oching va yangi
  Kutilganni ko'ring.` (another close was saved meanwhile, or a **back-dated row landed during the
  close**: an undo or an entry dated before the count whose `createdAt` is from the count's stamp up to
  one minute after it, `countBackDated`; a row created further ahead was committed before the close
  began, so the ledger read already holds it and does not refuse the close).
- 409 `DAY_CLOSE_CLOCK` when the clock is not later than the previous close, or the day to close is
  earlier than the previous close's day (a till whose clock went back would otherwise wedge the chain).
  The message reads `Kompyuter vaqti noto'g'ri: oxirgi yopilishdan oldingi vaqt ko'rsatilmoqda. Sana va
  vaqtni tekshiring. Oxirgi yopilish vaqti: DD.MM HH:MM. Kompyuter vaqti undan oldin.` There is no
  override. A clock that ran ahead and was then set right no longer locks the till out: only rows
  created within a minute after the count make a close stale.
- Amounts are whole so'm, not negative (400 `VALIDATION`), and Ertaga qoladi cannot exceed Sanaldi.
  `opening` is accepted only on the first close.

The close writes a `DAY_CLOSED` audit row in its transaction, then sends the owner's report (below).
**Correcting a count** (`PATCH /:id`, `DAY_CLOSE_CORRECTED` audit row, owner message "Kun yopilishi
tuzatildi" with what changed): only the **latest** close (409 `DAY_CLOSE_NOT_LATEST` otherwise, since
a later close has already started from its Ertaga qoladi), and only what was typed: Sanaldi, Ertaga
qoladi and, on a first close, Ertalab kassada (the DTO's `firstClose`; the correction form shows the
prefilled Ertalab kassada field only then). The DTO's `countCorrected` is true when a
`DAY_CLOSE_CORRECTED` row exists for the close (no column), and the summary shows `Tuzatildi` when
`corrected || countCorrected`, so a retyped Sanaldi is marked even when Kutilgan did not move; a
correction sends the `after` figures it built inside its own transaction.

**A correction to a counted day** moves that close, not the next one. Money booked into a counted
window afterwards (§5 above: an expense, or its undo, with `correction: true`) changes **that close's
live Kutilgan and Farq**; it never changes the next close's Ertalab kassada, which is the stored
Ertaga qoladi. A correction stays **at the moment it was given** (the form's noon of the chosen day; an undo
copies the original's moment): the stamp is not moved. Windows are contiguous and half-open, so that
moment lies inside the close that held the money, or after the latest close, where it belongs to the
next count. A create and its undo therefore land in the same close. The owner's correction message
(`DAY_CORRECTED`) then also shows Kutilgan and Farq before and after.

**Correction messages** (`alert.service.ts` `dayCorrected`, `dayCloseCorrected`) follow the **owner-report
switch** (`daily_report_telegram_enabled` = `'false'` stops them), not `alerts_telegram_enabled`. The send
result is consumed: if Telegram is off, fails, or answers after the 5 s wait, one `REPORT_SEND_FAILED`
audit row is written with entity type `CorrectionMessage`, the correction's audit id as entity id and
metadata `{ kind: 'correction', tradingDay, channel, reason }` (no new enum value; Amallar tarixi
reads it as `Hisobot yuborilmadi`). A till without Telegram therefore writes one such row per
correction. The `DAY_CORRECTED` and `DAY_CLOSE_CORRECTED` rows take their `createdAt` from the
server's JS clock, because the day report counts them by it.

**On the screen** (Kunlik moliya, `DayClosePanel`, 1236 × 623): today's Kassa panel carries "Kunni
yopish" in its foot; the form shows Ertalab kassada (an amount field on the first close only), naqd
Kirim, naqd Chiqim and Kutilgan, then Sanaldi and Ertaga qoladi with the keypad under the active
field, and a live Farq (also in the foot, so it stays visible under the keypad) and Egasiga berildi.
Enter moves on and confirms. Escape asks first when figures are typed: the first Escape or
`Bekor qilish` shows `Kiritilgan sonlar o'chadi. Chiqish uchun yana Esc bosing.` in the foot and keeps
the form; the second press leaves, and typing clears the warning. The window cash rows are labelled
`Oraliqdagi naqd kirim` / `Oraliqdagi naqd chiqim` (they are the count window's, not the day's). When the
count closes the previous day, the head shows `Kechagi kun (DD.MM) yopiladi — tungi sanoq qilinmagan`
(`closesDay` in the preview), and Kunlik moliya follows the trading day across 05:00 when it was showing
today (checked every minute and on window focus). On a shortage it offers "Kiritilmagan xarajat qo'shish"
and lists the waiters' unpaid Qoldiq (a row opens the payout panel and comes back with the typed
values kept). It shows the open orders ("keyingi yopishga o'tadi": they belong to the next close)
and "Ofitsiantlar qoldig'i" beside Ertaga qoladi with "Shuncha qoldirish" (one tap fills it;
nothing is enforced, the owner's question on the month's Xizmat haqi stays open). A closed day shows
a summary with the report line and, on the latest close, "Sanoqni tuzatish"; a past day with no
count shows the "Kun yopilmadi" chip.

**The owner's report** (D21; `finance-report.service.ts`, text in `lib/day-close-message.ts`). After
the close commits, the report is sent: the day's report, headed `Savdo kuni: DD.MM HH:MM — DD.MM HH:MM`
(the 05:00 to 05:00 span), then the close block. The block says `Kun yopildi`, its own span `Sanoq
oralig'i: …`, Ertalab kassada, `Oraliqdagi naqd kirim`, `Oraliqdagi naqd chiqim`, Kutilgan, Sanaldi, Farq,
Ertaga qoladi, Egasiga berildi and, when there is any, "Ofitsiantlar qoldig'i" (and a `Tuzatilgan` line
when the live Kutilgan differs from the stored one). The day section ends with `Tuzatishlar: N ta`, the
corrections (`DAY_CORRECTED` and `DAY_CLOSE_CORRECTED`) **made** during that trading day, and, when M > 0,
`Shundan egasiga yetib bormagan: M ta`, those whose message has a `CorrectionMessage` failure row
(`dayCloseRepo.correctionTally`); the close report, the `Kun yopilmadi` report and the update all carry
them. The close answers `report`: `SENT | BOT_OFF | FAILED | OFF | PENDING` (`OFF` = switched off or
Telegram not configured; `PENDING` = no answer within 5 s, the send goes on). The send is bounded,
**never fails the close**, and `DayClose.reportSentAt` is stamped only on `SENT`, so a report is never
sent twice. One Telegram send inside the report queue is bounded at 30 s (`SEND_LIMIT_MS`); the scheduler
skips a run while one is in flight. At 05:00 and at start-up, every ended trading day not yet done owes one of
three things: a closed day whose report did not go gets it; a closed-and-reported day gets one
**update** only if money moved after the count (headed `Yangilangan hisobot — avvalgisi o'rniga` and
`Kun yopilgandan keyin o'zgardi`, then the day, a `Sanoqdan keyin (HH:MM dan 05:00 gacha)` block with Kirim
naqd, Kirim karta, Chiqim naqd and the closed-bill count, then the close block); a day never closed
gets its day report headed `Kun yopilmadi — kassa sanalmadi` when anything happened in it. A quiet day gets
nothing. **A late first report** (a close whose report never went, sent after its day ended, with money after
the count) is headed `Kun yopilgan — hisobot kechikib yuborildi` and carries the same `Sanoqdan keyin` block, with
the stored Kutilgan unchanged (`sendUnsentCloseReport`); a close made after its own day ended (the
morning count above) has nothing after it and sends the plain report. If the `Kun yopilmadi` for a day
that a morning count later closed already went, its close report still goes, and a sweep of the
unreported closes of the last 7 days retries it on the normal backoff without moving the marker or
sending a second `Kun yopilmadi`. Catch-up covers at most the **7 latest** ended days, oldest first;
older ones are dropped without a trace. The report is **on by default** once the Telegram token and the
owner's chat are set: the setting `daily_report_telegram_enabled` counts only when it is `'false'`
(packaged installs never wrote it; only the development seed wrote `'false'`, and the seed now
writes `'true'`), and Sozlamalar has one toggle for it. The old `daily_report_telegram_time` is no
longer read.

**The Telegram bot's start** (`telegram-bot.service.ts` `startWithRetry`). A bot that cannot start (no
network at boot, a bad `getMe`) is retried after 30 s, 1 min and 2 min, then every 5 min, with no upper
count, until it runs, the token or chat is removed, or a newer stop or restart takes over; two bots never
run at once (a generation counter; concurrent starts share one in-flight promise). Start-up and
`restart()` both use it. While it is off, a due day report answers `BOT_OFF` and writes **one**
`REPORT_SEND_FAILED` row (`kind: 'day'`, `reason: 'bot_off'`) per trading day; that dedupe is in memory
(`botOffNoted`), so a restart can write a second row for the same day.

The undo dialog on the screen sends `correction: true` for an entry made before today's count (rows
carry `needsCorrection`), and the owner's message for such a correction reads `Bugungi sanoq tuzatildi`
(a past day's reads `O'tgan kun tuzatildi`). An owner-facing output reads its totals from the ledger:
the `/hafta` Jami from `ledgerForRange` over the seven days (a day whose read fails keeps its row as
`DD.MM.YYYY kun o'qilmadi`), the waiters message from `perWaiterTotals`, the PDF's O'rt. chek from
`perWaiterAvgBill` (`averageBills`, exact decimals, half up).

**Known limits (not built or accepted).**

- The printed bill's new layout (D19) is not built: it needs a Windows build of `receipt.exe` (§13).
- A known race, reachable only through the API: an expense with a client-sent time before the count that
  commits between the close's ledger read and its transaction is in the stored Kutilgan of neither
  close and sends no owner message (the screen never sends such a time for today); the in-transaction
  `DAY_CLOSE_STALE` check above catches rows created at or after the count's stamp, not earlier ones.
- The catch-up drops days older than 7 silently; switching the report off and on again replays up to 7.
- A Telegram send accepted after its 30 s bound is remembered in process memory only (`acceptedLate`), so a
  restart before the retry can send that report twice, once.
- The once-per-day `bot_off` record is in memory too (above).
- A range (Umumiy, Telegram `/umumiy`, the Excel workbook) rounds Tan narx and Foyda once, so a range over
  two days whose cost ends in .5 can read 1 so'm differently from the month's Jami.
- `summary.cash.*` is on an older reversal rule and is still read (§5 notes).
- "One active order per table" is not enforced by the database (§11).
- Nothing in the upgrade, the printer or the dialogs was verified on Windows hardware (§9).
- The `Yaxlitlash farqi` row can hold more than rounding on an old range if a dish's kind was edited
  before the kind lock existed.
- A morning close of yesterday leaves the screen on today's date, so the just-saved close's summary is
  not shown until the day is picked.

**Open questions for the owner** (the build uses the default; nothing here changes a formula):
(1) **the morning count**: which day a count between 05:00 and 12:00 belongs to when the previous day
was never closed. The default is that it closes that day (above); the alternative is today, and that
evening's count is then refused. A count before noon with the previous day closed is today's. (2) Whether
**Keldi and avans returns** should carry Naqd/Karta (today a paid Keldi is always naqd Chiqim and an
avans return always naqd Kirim). (3) The **one-way discount shrink**: a discount typed after a Karta or Nasiya leg
shrinks that leg (§2) instead of blocking Tasdiqlash; whether that is acceptable while digits are being typed
is open. (4) Whether **Escape should ask
before discarding everywhere** (the close form and the expense and debt write-off dialogs ask; other
panels were not checked). (5) The **Qoldiq start date**: the default is the upgrade's trading day; the
owner may move it in Sozlamalar. Also still open from the plan: the month's Xizmat haqi in the drawer (the
close shows unpaid Qoldiq beside Ertaga qoladi and enforces nothing), days with no activity getting no
report (the build skips them), and how a negative Xarajat reads in the PDF (the ledger figure, no
operator).

`/api/reports/*` and `/api/finance/daily` are ADMIN + OWNER (money rules D18, D22); both carry
`money`. A waiter reaches neither, and no order payload carries tan narx (§3).

---

## 6. API surface

71 endpoints across 17 routers (`server/app.ts`; counted on this branch, which has no `/api/discounts`). Middleware order: `cors()` (open) →
`cookieParser` → `express.json({limit:'1mb'})` → routers → `errorHandler`.

| Mount | Auth | Roles |
|---|---|---|
| `/api/health` | **none** | — (`/` and `/server-info`, used for LAN discovery) |
| `/api/auth` | mixed | `login`, `login-pin` (IP-limited), `logout`, `me` |
| `/api/menu` | yes | reads **all roles**, writes ADMIN+OWNER |
| `/api/orders` | yes | see table in §2; `confirm` / `reprint-bill` ADMIN+OWNER |
| `/api/tables`, `/api/me` | yes | reads all roles |
| `/api/reports` | yes | ADMIN + OWNER |
| `/api/finance`, `/api/audit` | yes | ADMIN + OWNER |
| `/api/day-close` | yes | ADMIN + OWNER: `GET /current`, `GET /day/:day`, `POST /`, `PATCH /:id` (§5 "Closing the day") |
| `/api/expenses`, `/expense-categories`, `/debts`, `/stock`, `/settings`, `/printers`, `/users` | yes | ADMIN + OWNER |

New with the payouts package: `GET /api/finance/waiter-pay?month=YYYY-MM` (each waiter's month; since `feat/salary-range` also `?from=YYYY-MM-DD&to=YYYY-MM-DD`, any range of days, and the month is answered as its first to its last day) and
`POST /api/finance/waiter-payouts` (a payout, or cash taken back with a negative amount).

New with the expenses package: `GET /api/stock/missing-cost` (the dishes with no tan narx, §4);
`POST /api/expenses` also takes `kind`, `paymentMethod` and `correction`; `POST
/api/expenses/:id/reverse` takes `correction`; the expense list rows carry `paymentMethod` and
`isKeldi`, and `GET /api/finance/daily` carries `missingCostCount`, `foodPurchases` and `avansTotal`.

`GET /api/menu/combos` carries each set's `price`: its dishes at their current prices × their
quantities (`lib/combo-price.ts`), which is what `addCombo` bills; the picker shows it.

Errors: throw `AppError` / `Errors.*` from `lib/errors.ts` (30 distinct fixed codes, counted with `git grep -ho "new AppError('[A-Z_]*'" lib/errors.ts | sort -u | wc -l`; `Errors.Business(code, …)` adds free-form ones; among them `PAST_DAY_NEEDS_CORRECTION`, `FUTURE_DAY`, `FUTURE_MOMENT`, `EXPENSE_ALREADY_REVERSED`, the avans guards `AVANS_REVERSED`, `AVANS_HAS_RETURNS` and `AVANS_WRITTEN_OFF`, `DISH_SOLD_KIND_LOCKED` and the day close's `DAY_ALREADY_CLOSED`, `DAY_CLOSE_STALE`, `DAY_CLOSE_NOT_LATEST` and `DAY_CLOSE_CLOCK`). The central handler maps it
to `{ error: { code, message, details } }`. A `ZodError` — a body that fails its schema — answers
400 `VALIDATION` with the issues in `details` (PRD 14 G3); anything else that is not an `AppError`
answers 500 `INTERNAL`.

---

## 7. Real-time

Socket.io on the same HTTP server. Handshake auth is `auth: { token }` validated against `Session`.

**Rooms joined:** `admin` (OWNER/ADMIN), `waiter:{userId}` (WAITER), and `all` (every authenticated
socket, unconditionally) — `socket.ts:51-53`.

Emits are deferred through `AsyncLocalStorage` and flushed only after the transaction commits
(`lib/socket-events.ts`), so a rolled-back transaction never emits. Payloads are minimal IDs;
clients re-fetch via REST and invalidate TanStack Query keys.

| Event | Room | Reaches a client? |
|---|---|---|
| `order:updated` | admin, waiter | ✅ master + order app (**mobile does not subscribe**) |
| `order:closed` / `order:transferred` | admin, waiter | ✅ all three |
| `order:canceled` | admin, waiter | ❌ **no listener anywhere** |
| `stock:changed` | admin | ✅ master only — Ombor/menu cache invalidation |
| `menu:changed`, `menu:itemAvailability` | `'all'` (every authenticated socket) | ✅ all three — `socket.join('all')` shipped (`socket.ts:53`), the room now actually reaches clients |
| `auth:kicked` | direct | ✅ all three force-logout |

`ingredient:stockChanged` is no longer emitted anywhere server-side (the room-nobody-joined defect
it used to illustrate is fixed by `join('all')` above); `order`/`mobile` still register a handler
for it, which is harmless dead code. See §11 defect #4 — `order:canceled` is what's still dead.

---

## 8. Auth

- OWNER/ADMIN: username + password. WAITER: 4-digit PIN. Both bcryptjs.
- Tokens: 32-byte `crypto.randomBytes(...).base64url`, stored in `Session`, sent as `Bearer`.
- **Single device per user** — a new login deletes the user's existing sessions.
- Every authenticated request touches its session's `lastUsedAt` without waiting for it, **at most
  once a minute** (`sessionRepo.touchLastUsed`, a conditional `updateMany`): on the one connection
  each write's disk sync holds up the reads behind it. Nothing reads `lastUsedAt`; expiry is
  `expiresAt`, fixed at login (8 h for a password, 30 days for a PIN).
- **Password login:** 5 failed logins → the account is locked 5 minutes (`Errors.Locked`, HTTP 423;
  `User.failedLogins` / `lockedUntil`).
- **PIN login locks the device, not the floor** (PRD 14 G5; `auth.service.ts` `loginPin`,
  `lib/pin-lockout.ts`). The PIN is compared first, and only the matched waiter's own lock applies
  to them. A PIN that matches nobody counts against the device — its client address, since the
  server binds `0.0.0.0` and sets no `trust proxy` — and 5 misses lock that device for 5 minutes
  (423 `LOCKED`, `details.until`). The counter is in memory: a restart of the master clears every
  lock, and a successful login clears that device's misses. A device runs **one PIN attempt at a
  time**; an overlapping one answers 409 "Oldingi urinish hali tugamadi, biroz kuting", so parallel
  guesses cannot all pass the lock check before the first miss is counted.
- `POST /api/auth/login-pin` is also IP-rate-limited (`ipRateLimit` in `auth.routes.ts`: 30
  requests per address per minute); `POST /api/auth/login` is **not** (mitigated by account
  lockout). The limiter returns HTTP **409**, not 429, and its in-memory map never evicts.
- ⚠ Reset-on-success is a hole (§11 #3): anyone holding one valid PIN can guess 4 times, log in
  with their own PIN, and repeat without the device ever locking — with the 30-per-minute limit,
  24 guesses evaluated and 6 logins of its own per minute. If a reverse proxy or a `::` bind is
  ever added, set `trust proxy` deliberately, or every client shares one key and a floor-wide lock
  returns. A shared terminal locks for everyone at it (PRD 14 §6.2).

---

## 9. Runtime

**Cold start** (`main/index.ts:239-262`): single-instance lock → SQLite bootstrap → data migrations
→ load settings → start Telegram bot (non-blocking) → `httpServer.listen(4000, '0.0.0.0')` →
mDNS advertise → **then** open the BrowserWindow. The API serves before the UI exists, which is
correct for a machine waiters depend on. Heavy startup logging lands in `userData/`.

Packaged Windows applies migrations **in-process via sql.js** with its own `_app_migrations` ledger
(checksum self-heals on drift); dev uses the Prisma CLI against `dev.db`.

**The upgrade's start-up order** (packaged Windows, `sqlite-bootstrap.ts`, `db-backup.ts`,
`db-upgrade.ts`): (1) the Prisma runtime and `DATABASE_URL` are set; (2) a stale
`master.sqlite.migrating` from an earlier crash is deleted; (3) if `master.sqlite-journal` or `-wal` is
non-empty, a **forced backup** (with side files) is made, then real SQLite recovers the file (a short-lived
Prisma client connects, checkpoints a WAL and disconnects), and if a side file is still there the start
**refuses** (nothing migrated), except, since 0.2.6, for a journal whose first byte is zero: a power cut
before the write began leaves one, SQLite ignores it, and the start goes on if `integrity_check` passes; (4) sql.js reads the file and counts applied and pending migrations;
(5) a backup is made when migrations are pending on a database that already has some (the forced one
counts); (6) the migrations run **in memory**, a failing one leaves the file untouched; (7) **when nothing
was applied or healed the file is not rewritten**; (8) otherwise the migrated file is written to
`master.sqlite.migrating`, fsynced, its size and sql.js `integrity_check` and the applied ids verified,
then renamed over `master.sqlite` (EPERM, EBUSY and EACCES retried 8 × 250 ms) and the directory fsynced
(best effort); any failure before the rename leaves the original untouched; (9) the 5 newest backups are
kept (`BACKUP_KEEP`), pruned only after a successful write; (10) the app's own Prisma client connects, the
seed runs if the database is empty and the server starts. Any failure reaches `index.ts`, which shows an
Uzbek box titled `Dastur ishga tushmadi` (`startupFailureDialog`): whether the data is unchanged, where
the backup is, the log path, and `Diskda joy yetarli emas: kamida N MB bo'sh joy kerak.` when the copy ran
out of space; the technical cause is the last line. The pre-upgrade checklist and the restore steps are
in `docs/UPDATE_FEED_RUNBOOK.md` §4a. The migrations this build adds include
`20261006100000_written_off_debt_status` (a written-off debt that was partly repaid, with a balance
still owed, becomes WRITTEN_OFF; paid debts and amounts are never touched). **The owner-only settings**
(the bot token, the owner's chat id and the owner's alert switches, nine keys in
`lib/owner-only-settings.ts`) are redacted: a new audit row stores `***`, and Amallar tarixi shows
`***` for them to anyone but the OWNER, old raw rows included (they are not rewritten). **Not verified
on Windows hardware:** that `renameSync` replaces `master.sqlite` on the till's NTFS and that an
antivirus lock clears within the 2 s of retries; that `fsync` flushes through the Windows cache; the
recovery of a hot journal through the Windows query engine DLL and that `$disconnect` releases the
handle before the rename; and how `dialog.showErrorBox` shows the long path and Uzbek apostrophes.

**One SQLite connection** (PRD 14 G7). `lib/prisma.ts` opens the `PrismaClient` through
`lib/sqlite-url.ts`, which sets `connection_limit=1` on `DATABASE_URL`, and sets
`transactionOptions.maxWait` to 10 s: a `$transaction` now waits for that one connection, and
Prisma's default 2 s would turn the wait into a 500 (P2028). Measured 2026-09-30: with several
connections, the session touch that `requireAuth` fires without awaiting deadlocked against a
request's own transaction until Prisma's 5 s timeout (P1008), and 78 writes back to back failed.
The touch now has a `.catch`, so it can never become an unhandled rejection, and writes at most
once a minute per session (§8). Once, when it is created, the client logs
`[prisma] client created: one SQLite connection (…)` with the URL it uses; a packaged till writes
it to `<userData>/logs/runtime.log`. **Never call `getPrisma()` inside a `$transaction` callback —
use `tx`:** with one connection the query waits for the connection its own transaction holds, and
fails as P2028 "Transaction already closed" at the transaction's timeout (30 s for confirm).
⚠ A Windows profile path with a space fails at `$connect`: `toSqliteUrl` (`sqlite-bootstrap.ts:16`)
percent-encodes the path and Prisma does not decode it. Found while testing G7; it is the same on
the build the customer runs.

A bind failure on the port is now fatal-with-a-dialog rather than silent: `httpServer` gets an
`error` handler that rejects the startup promise, which `whenReady`'s catch turns into
`dialog.showErrorBox` (`index.ts`). Before 2026-08-15 the listen promise had a success callback
only, so a taken port left it pending forever — `createWindow()` unreachable, no window, no error.
That closes audit `C-3`.

**Build identity, and therefore the database path.** `app-identity.ts` decides what a build calls
itself. Electron derives `userData` from `app.getName()`, and the database is
`<userData>/data/master.sqlite` — so the app name *is* the database path. That name is
`@chayxana/master` (package.json `name`), **not** `build.productName`, which electron-builder reads
at package time and Electron never sees. The live DB is therefore
`%APPDATA%\@chayxana\master\data\master.sqlite`.

Two builds can be installed at once: `production` (untouched behaviour, port 4000) and `next`
(`pnpm package:win:next` — own app name, own userData, own appId, install directory, shortcut,
firewall rule, and port 4100). The variant is baked at build time by `electron.vite.config.ts`;
`production` does not call `app.setName()` at all, so that bundle is unchanged and an upgrade
cannot lose the existing database. See `CLAUDE.md` "Build variants".

⚠ Side effect of the above worth recording: `installer.nsh`'s database-wipe prompt tests
`$APPDATA\${PRODUCT_NAME}\data\master.sqlite` — `%APPDATA%\Chayxana Master\...` — which no build has
ever written to. **The prompt cannot fire.** Audit `C-2` is overstated on that basis; the offer to
delete the production database is dead code rather than a live hazard.

**Printing:** `printBill → PrintJob row → p-queue mutex (concurrency 1) → execFile receipt.exe`
(Win32 RAW ESC/POS, `cpp/receipt.cpp`). Only `BILL` and `BILL_REPRINT` types remain. On non-Windows
dev hosts `executeBinary` is a stub that logs and returns success — printing appears to work.
Confirm prints after its transaction commits, never inside one (PRD 14 G6): a slow or jammed
printer (15 s `execFile` timeout) delays only the confirm and reprint requests waiting for their
turn at it, and no other write.

**Telegram bot:** `/bugun /kecha /sana /oldin /hafta /oy /oylik /umumiy /excel /pdf /qarzlar
/xarajatlar /omborxona /ofitsiantlar /yordam`, and their buttons, all count trading days (§5): at
02:00 `/bugun` sends the evening's report headed with the day before's date. `/yordam` says so
("Savdo kuni 05:00 da tugaydi: 00:00–05:00 dagi savdo oldingi kunga yoziladi."). Plus eight push alerts — large discount (with its
reason and who gave it), debt sale, debt write-off, avans write-off, large expense (a paid Keldi
raises it too), day correction (every correction of a past day, always sent: what, who, Foyda before
and after, and Kutilgan and Farq when a count covers the day), count correction ("Kun yopilishi
tuzatildi": who changed Sanaldi or Ertaga qoladi) and item stock-out (`alertService.itemStockOut`, fired from
`stock.service.ts` when a counted item's `stockCount` crosses to 0 — see §4). A request that fires
an alert after its commit waits for it, at most 5 s per alert (`alertService.send`). **`sendMessage`
answers `SENT`, `BOT_OFF` or `FAILED` and never throws**; the reports below are logged and stamped
as sent only on `SENT` (the alerts are fire-and-forget and mark nothing). The walkout
alert is gone with the rest of the status (§11, §13). `/omborxona` arrives in numbered parts
("— 1/3") when the list is long, each within Telegram's 4 096 characters and every dish once
(`lib/telegram-chunks.ts`).

**Scheduler:** at start-up and every 6 hours, drafts created more than 12 hours ago (the 12 hours
live in `lib/stale-draft.ts`, with the reason and its prefix) are
**cancelled, not deleted**, oldest first (`runDraftCleanup` → `orderService.cancelStaleDraft`,
PRD 14 G4): the same conditional claim as a cancel, every live line restored, the reason
"Avtomatik bekor qilindi: 12 soat yuborilmadi", and an `ORDER_CANCELED` audit row with
`automatic: true` whose actor is the draft's own waiter (`AuditLog.userId` is required). One draft
that fails is logged and stays a draft for the next run; the rest go on. A cleanup's cancels are not
cancelled orders (money rules D27): they are left out of Buyurtmalar's "Bekor qilingan" tab, the day
report and the waiter's `ordersCanceled`, and still show in Amallar tarixi (the audit page). They
are recognised by the reason prefix "Avtomatik bekor qilindi" (`NOT_AUTO_CANCELED`). `stopScheduler`
does not interrupt a cleanup already running; accepted, because each cancel is atomic and a draft
left uncancelled is retried on the next run. The finance report scheduler
runs **at start-up and every 60 seconds** (`lib/scheduler.ts`). The owner's day report is no longer
sent at a configured time (the 23:30 report and its `daily_report_telegram_time` setting are gone):
it goes out when the day is closed (§5 "Closing the day"), and `runOwnerDayReports`, serialised with
the close's own send, handles every ended trading day that still owes one: a closed day whose report
failed, a closed-and-reported day whose money moved after the count (one update) and a day never
closed (headed "Kun yopilmadi"). It looks back at most 7 days, oldest first, and moves the marker
`daily_report_last_sent_date` only when a day's duty is done; after a Telegram error the day is
tried again 10 minutes later, a bot still starting is retried the next minute, and a day with no
bill and no money is skipped. The monthly report is unchanged: it goes out on
trading day 1 (from 05:00 on the 1st) once its time (default 09:00, read on the trading clock with
`tradingMinutes`) has passed, for the previous trading month, and is marked sent only when
Telegram accepted it.

**Document dates.** The printed bill and the PDF's row times read the Tashkent wall clock through
UTC getters (`lib/format.ts`: `formatDateTimeUZ`, `formatDayMonthTimeUZ`, `formatDayKeyUZ`,
`formatDayKeyLongUZ`), so a till with the wrong Windows time zone still prints the right date and
time (issue 34). The bill shows the real time of the close (`Sana: 30.09.2026 02:30`); the PDF's
title date is the trading day.

**Headless dev server for verification (Docker):** non-Windows dev hosts don't run Electron, so
`dev:master` can't provide the server that the HTTP-driven smoke scripts need (see `CLAUDE.md`
Commands). `scripts/serve-headless.ts` boots the same Express + Socket.io server
`main/index.ts`'s `startServer()` does, minus the Electron shell, Telegram bot, mDNS, scheduler,
and printer init. `compose.dev.yaml` runs it in a container on `:4000` — `docker compose -f
compose.dev.yaml up -d`, `... exec master-dev <cmd>` to run a smoke against it, `... down` after.

⚠ `scripts/smoke-cashflow-reversal.ts` does not need this harness and should not be run through
it against the shared `dev.db` — it talks to Prisma directly, not HTTP, and its cleanup step
deletes every row of five tables with no scoping. See §13.

**Mobile monorepo invariants** (all currently holding — verify before touching):
root `.npmrc` has `node-linker=hoisted` + `shamefully-hoist=true`; `apps/mobile/index.js` is the
entry named in `package.json` `main`; `metro.config.js` pins react / react-native / react-dom to
workspace-root copies. Two RN copies → invariant-violation crash. Use `npx expo start --tunnel`.

---

## 10. Where to look when something breaks

| Symptom | File |
|---|---|
| Stock didn't move on order | `services/stock.service.ts` (consume/restore), `order.service.ts:262-350` |
| Bill total looks wrong | `services/billing.service.ts:54-130` |
| The printed bill does not add up | `printer/receipt-builder.ts` `buildBillArgs` (unit-tested: Jami = the item rows, Jami − Chegirma = Umumiy) and `cpp/receipt.cpp`; the D19 layout (Ovqat jami, Xizmat haqi line, one line per leg) is **not built** (§13) |
| Confirm rejected | `order.service.ts:826-863` (the fast path, before the transaction); a 409 means the bill was no longer SENT, at the fast-path check (`:827`) or at the claim (`:871`); a 400 `PAYMENT_MISMATCH` means the bill changed since the ticket loaded, at the fast path (`:862`) or again after the claim (`:892`) |
| Keldi/Sanoq didn't update count or cost | `services/stock.service.ts` `restock`/`setCount` (`:150-300`), `stock.routes.ts` |
| Cash drawer disagrees | `ledger.money.kassa` (`lib/day-money.ts`); Karta and nasiya are never in it — read §5 |
| A canceled order didn't refresh another open screen | Expected — no listener, §11 defect #4 |
| Print didn't fire | `services/print.service.ts`; check `admin_printer_name` setting |
| A bill closed but no slip | The confirm answered `billPrinted: false`; `PrintJob` FAILED (no row if no printer is chosen); reprint from the ticket or `POST /api/orders/:id/reprint-bill` |
| 500 with P2028 or P1008, or a request that hangs | One SQLite connection (§9): a `getPrisma()` call inside a `$transaction` |
| A confirm or an added dish answers about 5 s late | Telegram is slow or unreachable: each owner alert the request fires waits up to 5 s (`services/alert.service.ts`) |
| A waiter gets 423 with the right PIN | Their phone's address is locked — `lib/pin-lockout.ts`, in memory; restart the master to clear it (§8) |
| Daily Telegram missing | `services/finance-report.service.ts` `runOwnerDayReports` (called by `lib/scheduler.ts` at start-up and every minute), `DayClose.reportSentAt` (stamped only when Telegram accepted it), the setting `daily_report_last_sent_date`; the report is off only when `daily_report_telegram_enabled` is `'false'` or the token or chat is missing; the audit rows `REPORT_SENT` / `REPORT_SEND_FAILED` say what happened |
| Farq looks wrong after a correction | Expected when money was booked into the counted window: `services/day-close.service.ts` `figures` re-reads Kutilgan live (the DTO's `corrected`, and `countCorrected` for a retyped count); a correction keeps the moment it was given, so the close whose window holds that moment is the one that changes; the next Ertalab kassada is the stored Ertaga qoladi and does not move |
| A close answers 409 | `DAY_ALREADY_CLOSED` (one close per trading day), `DAY_CLOSE_STALE` (money moved since the screen's Kutilgan), `DAY_CLOSE_CLOCK` (the till's clock is not later than the last count; the message gives that time), `DAY_CLOSE_NOT_LATEST` (only the latest close can be corrected) |
| A bill from 02:00 is missing from today's report | Expected: it belongs to the trading day before (`lib/time.ts`, D11) |

---

## 11. Known defects (re-verified 2026-08-13 on `feat/count-based-inventory`, ranked; renumbered
2026-08-14 after walkout removal, again the same day when the final branch review added a defect at
the top, again 2026-08-15 when that defect was fixed and deleted, again 2026-10-01 when PRD 14
fixed four, again 2026-11-28 when money guards 2 fixed the line-edit race and the discount cap
entry was retired, and again 2026-11-29 when the money ledger closed two and the payouts and
write-offs package one — see §13)

**Money-affecting:** none open.

**Correctness / data integrity**

1. **`isAvailable` (the manual admin toggle) is never enforced server-side.** `order.service.ts`'s
   `addLine`/`addCombo` check only `isActive`; `Errors.ItemUnavailable` has zero throw sites — a
   waiter can add a line for an item an admin marked unavailable. This is distinct from stock
   exhaustion, which **is** enforced (`stockService.consume`'s CAS decrement throws `OutOfStock`
   at `stockCount` 0 or NULL — §4); `effectivelyAvailable` folds both into one client-facing flag,
   but only the stock half has a server-side guard behind it.
2. **"One active order per table" is unenforced.** Migration `20260607041034` rebuilt the `Order`
   table and recreated only the plain indexes — the partial unique index from migration 2 is gone.
   `createDraft` relies on a `P2002` that can no longer fire.
3. **The PIN lock resets on a successful login** (§8). A device that holds one valid PIN can
   guess 4 times, log in with it, and repeat without ever locking. **Fix, if Barkamol wants it:**
   keep misses across a success and let them expire some minutes after the last miss.

**Contract / UX**

4. **`order:canceled` has no listener in any client.** The `join('all')` fix (§7) means
   `menu:changed`/`menu:itemAvailability` now reach every socket, and `ingredient:stockChanged`
   is simply gone (no longer emitted server-side — `order`/`mobile` still register a handler for
   it, harmless dead code, not a defect). `order:canceled` is what's left dead: no app
   subscribes, so canceling an order pushes no live refresh to other open screens.
5. **Verified fixed 2026-08-14.** ~~A fully-comped order can never be closed~~ — the old citation
    (`ConfirmModal.tsx:131`, `canSubmit` requiring `previewTotal > 0`) no longer exists; that
    component was deleted by the C1 renderer rebuild. The live gate is `OrderTicket.tsx:122`,
    `balanced = paid === due`, which is satisfied at `paid = due = 0` — a fully-discounted order
    with no service line closes today. An order *with* a service line still owes the service
    charge after a 100% food discount, which is correct (it is the waiter's pay, §2); nasiya
    settles that remainder, and as of 2026-08-15 the debtor picker makes nasiya reachable.

6. **Menyu collapses the dish name to nothing.** The name column is the only flexible one; price,
    stock and status hold fixed widths, so at the real viewport the list reads "Smoke p… 30 000" —
    price survives, identity does not. Its header also breaks: the search field clips mid-
    placeholder, a button wraps to a second row, and the page title falls out of alignment.
    Reported from site; Task 5 of the active plan.
7. **Sozlamalar scrolls sideways.** The settings pane overflows its width by 29px against the one
    hard layout rule this product has, and the cost lands on the Yoqilgan/O'chirilgan toggles,
    whose labels are cut. The two-column grid needs to collapse. Also on that screen: the
    server address the operator asked to see is still absent (Task 8).
8. **No `+ Naqd` on the confirm ticket.** The tender row offers `+ Karta` and `+ Nasiya`; once the
    cash leg is removed it cannot be restored. Recorded as deferred item I4 in the Task 2 review.

**Not defects, but the reason the screens read as thin** — recorded here because they keep getting
rediscovered, and because they are a redesign rather than a patch:

- **The product has no data visualization at all.** No charting library, no SVG, no sparkline, no
  trend, no comparison against yesterday. Every figure is a number in a box, so `SAVDO 1 673 000`
  arrives with nothing to read it against.
- **A fixed ~400px detail rail sits beside a mostly-empty list column on seven screens**
  (Tasdiqlash, Buyurtmalar, Ombor, Stollar, Qarzlar, Chiqimlar, Menyu). On five of them that rail
  holds one centred sentence in an otherwise blank box, while the work — the bill being settled —
  is the thing being compressed.

**Dead code worth knowing:** `MenuItem.unitCostSnapshot` and `OrderLine.consumptionSnapshot` are
still declared and still never written or read (they pre-date the count model too);
`yieldService`, `stocktakeRepo`, `wasteEventRepo`,
`ingredientMovementRepo` and the rest of the old ingredient/FIFO layer are gone outright, not
merely dead — §4 lists what is still declared in the schema with no code path left onto it.

---

## 12. What to trust in the docs

| Doc | Verdict |
|---|---|
| **This file** | Current as of 2026-08-14, `feat/remove-walkout` (see header); the sections the header lists were updated 2026-10-01 for PRD 14. |
| `agent-plans/00-shared/decisions.md` | Labelled "locked" but **partly stale** — see below. Still authoritative on intent and on v1 scope exclusions. |
| `agent-plans/00-shared/conventions.md` | Current. Follow it. |
| `FINANCE_IMPLEMENTATION_SPEC.md`, `MOLIYA_KASSA_HISOBLASH_XATOSI.md` | Current and load-bearing for finance work. |
| `PROJECT_TECHNICAL_OVERVIEW.md`, `TECHNICAL_SPECIFICATION.md` | Partly historical — verify before relying. |
| `docs/prd/*` | Proposals, not implemented state — except PRD 14 (server money guards), implemented on `fix/server-money-guards`. |
| `docs/archive/*` | Historical only. |

**Specific claims in `decisions.md` that are now wrong:**

- ❌ "PostgreSQL 16" → it is **SQLite**.
- ❌ "Master at static `192.168.1.10`" → `192.168.1.50` per README/CLAUDE.
- ❌ "Service charge is a fixed UZS amount configurable in Settings" → it is `MenuItem.kind=SERVICE`
  lines; there is no such setting.
- ❌ "Cancelling from SENT does not restore stock" → it **does** (commit `000e540`, deliberate).
- ❌ "Bill prints (blocking); if the print fails, the whole transaction rolls back and the order
  stays at `SENT`" (Order lifecycle; Receipts and printer) and the Approval flow's "in this exact
  order" list (steps 1–4 inside the transaction, 8 print, 9 flip to `CLOSED`) → the checks run
  before the transaction, its first write is the SENT→CLOSED claim, and the bill prints after the
  commit; a failed print leaves the bill `CLOSED` with `billPrinted: false`, reprintable (§2,
  PRD 14 G1 and G6). `decisions.md` itself changes only on Barkamol's instruction.
- ❌ Expense categories "Go'sht / Sabzavot / Avans / …" → in practice just `Mahsulot xaridi`,
  `Operatsion` and (since 2026-12-03) `Egasi oldi`: a paid Keldi files its payment under Mahsulot
  xaridi automatically, and the expense form makes the operator choose one of the three (§5).
- ⚠ "One active order per table, enforced by partial unique index" → index was dropped, §11 #2.
- ❌ "ADMIN cannot see profit totals" → ADMIN may see profit, tan narx and per-dish Ustama, and opens
  Hisobot (money rules D18, D22).
- ❌ "mark walkout" listed as an ADMIN capability (Roles table) → the action, the button and the
  status are all gone; an unpaid order closes as nasiya via the debtor picker (§2 "Closing an
  unpaid order").
- ❌ The lifecycle diagram's `SENT ─"Walkout"─► WALKOUT` branch and the `SENT → WALKOUT`
  transition row (Order lifecycle) → both deleted. The 2026-08-14 amendment below them states the
  real graph, but the original diagram and transition table above it were never struck.
- ❌ "Never from `CLOSED`, `WALKOUT`, or `CANCELED`" (cancellation rules) → `WALKOUT` doesn't
  exist; the terminal states are `CLOSED` and `CANCELED`.
- ❌ Partial unique index "where status NOT IN (`CLOSED`, `WALKOUT`, `CANCELED`)" (Tables) →
  `WALKOUT` doesn't exist, and the index itself is gone regardless — see §11 #2.
- ❌ "No restore ... on walkout" (Stock tracking, consumption flow) → the whole surrounding
  per-dish ingredient model is superseded by count-based inventory (§4); the walkout clause is
  additionally dead on its own terms.
- ❌ Daily report "order count broken down by `CLOSED`, `CANCELED`, `WALKOUT`" and "Walkouts log"
  (Reports), and the Telegram summary's "canceled and walkout counts" (Reports) → none of these
  fields exist; reports carry `CLOSED`/`CANCELED` only.
- ❌ `WALKOUT_MARKED` listed among currently-tracked audit actions (Audit log) → no code path
  produces it any more; it survives only as historical vocabulary on old rows
  (`lib/audit-labels.ts`).

**Claims in `CLAUDE.md` that are wrong:** none open as of 2026-08-15. Two were closed on that
date: the order-state bullet still said the nasiya close does not work (fixed with the behaviour,
see §2), and the Commands section still warned about `scripts/api-smoke.sh`, which was **deleted**
in `4194702` when the ingredient/FIFO layer came out — the warning outlived the file by three
branches. The entries listed here before that (a nonexistent `simulate-flow.ts`, React 18, the
SENT-stock-restore claim) were already corrected. Re-verify `CLAUDE.md` against this file's §2/§4
whenever either changes; the 2026-08-13 pass recorded this list as empty and it was not — a
warning about a deleted file reads as current until someone checks the path exists.

---

## 13. Keeping this file honest

- Update it in the same commit that changes the behaviour it describes.
- When a defect in §11 is fixed, delete the entry — don't mark it "done".
- If §12 shrinks because someone corrects `decisions.md`, that's the goal.
- **Vitest exists as of 2026-08-18** (`pnpm test` in `apps/master`: 949 tests in 77 files on
  `feat/money-rules-build-p3` at 37a37a5, run with `.superpowers/gates/gate.sh unit` on 2026-11-29,
  including the waiter apps' pure tests) but covers
  pure modules only — `payment-legs`, `money-input`, `pin-lockout`, `errorHandler`, `alert.service`
  (with Telegram mocked), `day-money`, `receipt-builder` and the like. The finance e2e suite
  (`apps/master/e2e/`, its own `vitest.e2e.config.ts`, 36 files) drives the real server over HTTP in
  the Docker harness: 550 tests, 543 passing and 7 failing on purpose (full run of the merged branch at 37a37a5,
  2026-11-29).
  The seven are the four "Pul shakli — whole so'm as JSON numbers on the wire" tests, "Bekor qilish from
  CLOSED → refused", the `"portions per bill" 1.50 is not rounded like money` pin and `[issue 14]` (in the
  bill register, Naqd + Karta + Qarz adds up to the "Sof" column); each pins a defect a later package owns
  or a decision, so judge a change by which tests flip. `pnpm typecheck` 42, `typecheck:renderer` 0 and
  `typecheck:gallery` 0. Everything else is
  manual flows plus the `scripts/smoke-*.ts` family; several `simulate-*.ts` helpers carry stale
  expectations, so read before trusting a green run.
- **2026-08-18:** ten entries left §11 by being fixed, and are deleted per the rule above rather
  than listed. For the record, since a cold reader may wonder what changed: money grouped with a
  comma everywhere (`Intl.NumberFormat('uz-UZ')` does that, against the spec and against
  `formatMoney`'s own docstring) and a second hand-rolled formatter on the payroll screens leaked
  fractions; six nav destinations including **Chiqish** were unreachable behind an
  `overflow-y: visible` rail; the tender keypad was clipped through its bottom row and the hardware
  keyboard did nothing; `RowSub` overflowed its fixed-height `Row` at 36 call sites; `itemCount` was
  never on the wire though three components render it; the Buyurtmalar CLOSED tab silently ignored
  its date filter and loaded all history; and its tab counts read 0 above the rows they listed.
  Found by clicking every screen in a browser against a live server — a method worth repeating, and
  one the 1366×768 gallery frame cannot substitute for.
- **2026-08-14:** former defect #3 ("walkout loss structurally always zero") is not in §11 because
  it was **deleted, not fixed** — the `WALKOUT` status itself was removed from the product on this
  date, so the scenario it described can no longer occur. This is different from the ordinary
  "fixed, so delete the entry" case above: nobody patched the zero-loss bug, the thing it was a
  bug *in* stopped existing. See `decisions.md`'s 2026-08-14 amendment and
  `docs/superpowers/specs/2026-08-14-money-model-design.md` §7. §11 defect #12 was also renumbered
  in this pass (was #13) and defect #11 (was #12) was verified fixed, not deleted — its content
  says why.
- **2026-08-14 (final branch review, second renumbering the same day):** a new defect #1 was
  inserted at the top of the money-affecting group — the nasiya/full-discount close path
  documented in §2 above, in `CLAUDE.md`, and in `decisions.md`'s amendment does not execute on an
  order carrying a service line (`OrderTicket.tsx:52-57`, `api/orders.ts:17`). Pre-existing, not
  introduced by this branch, but newly the *only* path left since this branch removed `WALKOUT`.
  Every defect from the old #1 onward shifted down by one, for 13 total; every `§11 defect #N` and
  `§11 #N` cross-reference in the file was re-checked against the new numbers, not just
  incremented. Two of them, both in §12 (`§11 #7`, `§11 #8`), landed back on their original digits
  by coincidence — they were one-too-high before this pass (should have read #6/#7 against the
  numbering that pass left behind) and this pass's insertion shifted the correct target by exactly
  one, so the text needed no edit.
- **2026-08-14, on the verification story itself — three facts this branch measured, not about
  walkout:**
  - `tsc -b` compiles **nothing** under `apps/master/scripts` — verified with
    `npx tsc --listFiles -p tsconfig.main.json | grep -c "/scripts/"` → `0`. Every `smoke-*.ts` and
    `simulate-*.ts` script here is entirely untypechecked; running it is the only check it gets.
  - `smoke-prd13-clock-isolation.ts` overclaims: its header comment says it proves `sentAt`,
    `closedAt`, `canceledAt` and `Payment.createdAt` are all server-stamped, but its `checks` array
    (`:74-77`) only asserts `createdAt` and `sentAt`. Known gap, not fixed here.
  - `smoke-cashflow-reversal.ts` is **destructive and unguarded** (`:59-63`): `deleteMany({})` with
    no `where` clause against `Payment`, `Expense`, `Order`, `ExpenseCategory` and `User` — every
    row in each. Its comment claims "idempotent across reruns on the same temp db"; nothing
    enforces "temp" — it wipes whatever `DATABASE_URL` points at, users included.
    `smoke-prd13-boundary.ts` and `smoke-prd13-clock-isolation.ts` scope their own cleanup with
    `where: { cancelReason: SENTINEL }`; this is the one script that doesn't. It also currently
    **fails** outright, proven pre-existing against the schema as it stood before this branch
    dropped the `WALKOUT` columns (same failure on a `git stash` baseline with none of this
    branch's edits applied). `CLAUDE.md`'s Commands section now carries this warning too. Fixing
    the script is separate work, awaiting a decision on which cleanup strategy it should use.
  - Several `simulate-*.ts` scripts fail for unrelated pre-v0.1.3 reasons — already recorded in the
    root `CLAUDE.md`, not re-chased here.
- **2026-08-15 (third renumbering, this time by deletion):** the defect #1 added by the previous
  bullet is **fixed and therefore deleted**, per the rule at the top of this section. `OrderTicket`
  now carries a debtor picker (§2 "Closing an unpaid order"), so a nasiya close is reachable and an
  unpaid order has a working exit again. Every defect from the old #2 onward moved **up** by one,
  back to 12 total — the exact inverse of the previous pass. All nine numeric cross-references were
  re-checked against content rather than incremented blindly: §3, §5, §6, §7, §10, §12 ×3, and the
  `(defect #8)` pointer inside defect #12. The two prose references to the deleted entry (in defect
  #11 and in §12's "mark walkout" line) were rewritten rather than renumbered, because their target
  no longer exists. Note the second half of the old defect — that a 100% food discount leaves the
  service charge owed — was **not** a bug and was not "fixed": under the money model's D1 the
  service charge is the waiter's pay, so it is meant to survive a comped meal. Only the missing
  debtor input was ever broken.
- **2026-08-15, verification for that change:** `typecheck:renderer` and `typecheck:gallery` both
  clean, `tsc -b` still **49** (unchanged floor). Driven end-to-end in the browser against
  `pnpm gallery:page`: adding a nasiya leg opens the picker, the eight fixture debtors fold to
  eight rows with phone and outstanding, selecting one enables TASDIQLASH, and a fully unpaid
  order (`CASH 0` + `DEBT 174 000` on a 174 000 bill) sent **exactly one** confirm request whose
  body carried `debt: { debtorName, debtorPhone }` — then left the queue. The `+ Yangi qarzdor`
  fallback autofocuses a 48px field and gates `Tayyor` on a non-empty name. Measured in the same
  pass: nothing in the panel renders below the 768px frame edge.
- **2026-10-01 (fourth renumbering, by deletion and addition; PRD 14, `fix/server-money-guards`):**
  four entries left §11 by being fixed and are deleted per the rule above — the duplicate confirm
  (`setClosed`/`setCanceled` had no compare-and-swap), payment amounts with no non-negative check,
  zod failures answering 500, and the non-integer payment amount's opaque failure. Two were added
  (a debt paid after its write-off shows on two screens; the PIN lock resets on a successful
  login), and the old #2 took in the line-edit race. Old 2, 4, 5, 6, 9, 10, 11, 13, 14, 15 are now
  1, 2, 4, 5, 8, 9, 10, 11, 12, 13; #7 kept its number. Every `§11` cross-reference in the file was
  re-checked against content (§2, §3, §5, §7, §8, §10, §12 ×3); the one in §6 went with the
  deleted entry. Behaviour documented in this pass: confirm claims SENT→CLOSED first and prints
  after the commit (§2); cancel and the stale-draft cleanup claim first and restore from lines
  re-read inside their transaction (§2, §4, §9); repayment is one conditional decrement and
  written-off debts stay repayable (§5); PIN lockout is per device (§8); one SQLite connection
  (§9); a failed schema answers 400 (§6). Verified in the Docker harness at `d04a2a8`:
  `pnpm test` 136 tests in 13 files, finance e2e 66 pass / 38 fail (104), `pnpm typecheck` **47**
  (the `loginPin` rewrite removed one error), `typecheck:renderer` and `typecheck:gallery` 0.
- **2026-10-01, PRD 14's final review (`67455a1`):** no §11 entry changed. Behaviour documented:
  each owner alert waits at most 5 s for Telegram (§2, §9, §10); the session touch writes at most
  once a minute and the client logs its one connection (§8, §9); the print-failure notice names its
  bill and every confirm-loop toast sits bottom-centre (§2); stale drafts go oldest first (§9); the
  §4 and §10 line pointers re-checked. Verified in the Docker harness at `67455a1`: `pnpm test`
  142 tests in 14 files, finance e2e 68 pass / 38 fail (106) with no test changing status,
  `pnpm typecheck` **47**, `typecheck:renderer` and `typecheck:gallery` 0.
- **2026-10-02 (P7, discount with a reason; `feat/money-rules`):** no §11 entry was renumbered.
  Behaviour documented: a discount above 0 needs a non-blank reason (at most 200 characters), kept
  on `Order.discountReason`, in the `ORDER_CONFIRMED` audit and in the large-discount alert with
  the confirming admin, and shown on Buyurtmalar and Hisobot but not on the receipt (§2); the
  presets, `max_discount_amount`, the `Discount` table, `/api/discounts` and Chegirmalar are gone
  and Xizmat haqi can no longer be waived at confirm (§2, §3, §6); a discount typed after a Karta or
  Nasiya leg shrinks that leg, and Olindi/Qaytim is display only (§2). §11 #2 is closed by this
  work and awaits removal at the next renumbering pass; #12 lost its maximum-discount sentence.
  (That pass was 2026-11-28; §11 now runs 1 to 11.)
- **2026-11-28 (P2, the trading day; `feat/money-rules-build-p2`):** no §11 entry was fixed, added
  or renumbered; every `§11 #N` and `§11 defect #N` reference in the docs was re-checked against the
  1 to 11 list and still points at its entry. Behaviour documented: every report, the waiter's day,
  the ledgers, Telegram, the PDF and the Amallar tarixi date filter group by trading day, `[05:00,
  05:00)` Tashkent (§5, §9); the same-day expense undo means the same trading day (§4); the daily
  report kept its send time and covered its trading day with no catch-up after midnight (replaced by
  the day close's report, P5, §9), and the monthly one runs on the trading clock (§9); Kunlik moliya shows "05:00 gacha savdo DD.MM kuniga
  yoziladi" between 00:00 and 05:00; document dates read the Tashkent clock whatever the till's
  time zone (§9); a day key that is not a real day answers 400 (§5). The day-key
  validator, which kept its old name `localDaySchema` in `server/lib/local-day.ts` here, is now
  `tradingDaySchema` in `server/lib/trading-day-schema.ts`. `e2e/prod-forensics.ts` groups by calendar day on purpose, to measure what the old build
  did. The new `e2e/16-trading-day.test.ts` pins the boundary. No browser pass was run for the
  renderer changes. Measured on `20e9708`: `pnpm test` 390 tests in 38 files, finance e2e 343 tests, 318 pass
  and 25 fail on purpose, `pnpm typecheck` 43, `typecheck:renderer` and `typecheck:gallery` 0.
- **2026-11-29 (P3, the money ledger; `feat/money-rules-build`):** two entries left §11 and were
  deleted, so the list now runs 1 to 9 (old 6, 8, 9, 10, 11 became 5 to 9; every `§11 #N` and
  `§11 defect #N` in this file was re-checked against content: §7, §8, §10, §12 ×2). Deleted: the old
  #5, ADMIN can read owner-only profit, which is by decision now (D18, D22: ADMIN receives Foyda,
  tan narx and per-dish Ustama and opens the whole Hisobot, §3, §5, §6, §12); and the old #7,
  customer receipts do not add up, which the 2026-10-20 walkthrough had already fixed (the slip's Jami
  is the sum of its item rows, Xizmat haqi included, and Jami − Chegirma = Umumiy,
  `receipt-builder.ts`, `e2e/01-bill`) while the entry still described the old slip. Behaviour
  documented: one vocabulary computed once by `dayMoney` and exposed as `money` on the day, month and
  range ledgers and on `/api/finance/daily`; Kassa is cash only; Expense carries Naqd/Karta; waiters
  never receive tan narx or food cost (§3, §5, §6, §10). **Not built:** the new printed bill of the
  plan's Task 12 (Ovqat jami, a Xizmat haqi line, one line per payment leg in `cpp/receipt.cpp`): no
  Windows compiler exists in the build environment, so the October walkthrough's slip stands, and a
  till print of each payment kind is owed once `receipt.exe` is rebuilt. Day close (P5) was not
  described in this pass; it is below. Browser passes were done only for Bugun,
  Kunlik moliya, Hisobot day and month and the new-expense form; the renderer at 1236 × 623 was not
  looked at. Measured at `5e6296e`: `pnpm test` 682 tests in 63 files, finance e2e 435 tests, 424 pass
  and 11 fail on purpose, `pnpm typecheck` 42, `typecheck:renderer` and `typecheck:gallery` 0.
- **2026-11-29 (P4, expenses, corrections and tan narx; `feat/money-rules-build`):** no §11 entry
  was fixed, added or renumbered; the `§11 #N` references were re-checked against the 1 to 9 list.
  Behaviour documented, each line read against the code: a FOOD dish needs a tan narx to be saved,
  legacy dishes without one keep trading and are listed (§4, Ombor's `Tan narxsiz`, `missingCostCount`
  on Kunlik moliya); Keldi records `costPriceBefore` and `costPriceSet`; undoing a Keldi takes back
  its portions and the tan narx it replaced, unless a later standing Keldi set the cost (§4); Mahsulot
  xaridi from the form (`kind`) is Chiqim, not Xarajat; an expense for a past trading day needs
  `correction: true` and goes through `dayCorrectionService.apply` (`DAY_CORRECTED` row in the same
  transaction, owner message after the commit); `FUTURE_DAY`; the undo claims the expense first and is
  no longer same-day only; an avans return and a debt repayment no longer accept a client time (§5);
  the seven owner alerts (§9). Two things the plan's text said that the code does not do: a day is
  "closed" for a correction as soon as it is before today's trading day (it does not wait for a
  recorded day close, so P5 must keep that rule), and the correction's `after` figure is a fallback
  to `before` when its read fails. **Not described in this pass:** day close (P5), described below. Browser passes: the
  new-expense form only (it fits at 1400 × 623 with the day choice and the correction notice always
  visible); Menyu's tan narx field, Ombor's `Tan narxsiz` list and Chiqimlar were not looked at, and
  the packaged build was never opened. Measured at `5e6296e`: `pnpm test` 682 tests in 63 files,
  finance e2e 435 tests, 424 pass and 11 fail on purpose, `pnpm typecheck` 42, `typecheck:renderer`
  and `typecheck:gallery` 0.
- **2026-11-29 (P6, waiter payouts and write-offs; `feat/money-rules-build`):** one entry left §11 and
  is deleted, so the list now runs 1 to 8 (the entries numbered 2 to 9 after the P3 pass became 1 to
  8, and every `§11 #N` and `§11 defect #N` in this file was re-checked against content: §7, §8, §10,
  §12 ×2). The e2e test `[§11 #3] after that payment, Qarzlar and Hisobot agree…` in
  `92-money-expenses-debts.test.ts` carries the number this entry had before the 2026-10-01 pass; it
  names the deleted entry, not the current #3. Deleted: the old #1, a debt paid after its write-off showing
  differently on two screens: Qarzlar, Hisobot and the day's Xarajat now follow one rule (§5, "A
  written-off debt stays WRITTEN_OFF"), and `writtenOffAt` is stamped inside the write-off's
  transaction. The Money-affecting group is empty. Behaviour documented: waiter payouts, Ishlagan ·
  Berilgan · Qoldiq from one start and payouts as naqd Chiqim, never Xarajat; write-off losses as
  Xarajat on their write-off day; the D24 correction and the `zarar hozir` line (§5, §6). Left open on
  purpose: there is no screen for `waiter_pay_since` (built since, owner-only, in the final-review entry below), and waiter avans that was entered in Chiqimlar
  before the upgrade stays as it is (it does not lower Qoldiq); the owner decides both. A past day's
  Foyda changes after the fact when a written-off debt is paid, by design, so day close must
  recompute closed days (it does: Kutilgan and Farq are re-read live, see the P5 entry below). Browser
  passes: none for Chiqimlar, Qarzlar' write-off dialog or Maoshlar' pay panel (the keypad may need
  scrolling at 623 px). Measured at `5e6296e`: `pnpm test` 682 tests in 63 files, finance e2e 435
  tests, 424 pass and 11 fail on purpose, `pnpm typecheck` 42, `typecheck:renderer` and
  `typecheck:gallery` 0.
- **2026-11-29 (P5, closing the day and the owner's day report; `feat/money-rules-build`):** no §11
  entry was fixed, added or renumbered (the list still runs 1 to 8; every `§11 #N` reference was
  re-checked and none points at day close). Behaviour documented, each statement read against the
  code on this branch: a close is a count from the previous count to now, half-open, and the
  trading-day ledger is a different span; Kutilgan, Farq, Egasiga berildi and the next Ertalab
  kassada; the guards and their codes; corrections of a counted day move that close's live Kutilgan
  and Farq and never the next Ertalab kassada; an expense or its undo needs `correction: true` also
  when its moment is before the latest count (the date rule `isClosedDay` is unchanged); cash
  timestamps are stamped inside the writing transaction; the report at close, at 05:00 and at
  start-up, on by default, catch-up of 7 days (§3, §5, §6, §9, §10). **What the plan's text did not say and
  the build does:** the first close's window starts at its trading day's 05:00; the close needs
  `expectedSeen`; the correction rule also covers a moment before the latest count on the same day;
  `DAY_CLOSE_CLOCK` and the in-transaction re-check exist; the report setting is no longer a time at
  all; and an absent `daily_report_telegram_enabled` means on, so no till needs a migration. **Not built:** the printed bill's new layout (needs a Windows build of
  `receipt.exe`; a till print of each payment kind is still owed). **Left open on purpose:** the API-only
  race, Escape in the close form and the catch-up's silent drop (§5). **Questions for Barkamol (the
  build uses the default; nothing here changes a formula):** (1) which day a 05:30 count by an admin
  who forgot last night belongs to: today it is labelled the new day, and that evening's count is
  then refused as the day already closed; (2) whether Keldi and avans returns should carry
  Naqd/Karta (today a paid Keldi is always naqd Chiqim and an avans return always naqd Kirim);
  (3) whether it is acceptable that the shrink of a Karta or Nasiya leg by a typed discount is
  one-way while digits are typed; (4) how a negative Xarajat reads in the PDF (it prints the ledger figure with no
  operator, `Xarajat  -70 000 so'm`); (5) the month's Xizmat haqi in the drawer (the close shows
  unpaid Qoldiq beside Ertaga qoladi and enforces nothing). Also asked, still open from the plan: a
  count before noon labelled with the day before, and days with no activity getting no report (the
  build skips them). Resolved, not questions: the report is on for old tills (an absent row is on;
  a till seeded with `'false'` keeps it off until the owner turns the Sozlamalar toggle on), and
  positive money text uses `--success-ink` instead of the pale green (`docs/design/BLOCKS_C1.md`).
  Browser passes: the close form and its Farq line were looked at in the gallery; the rest of the
  checklist in the Tasks 11–12 report (the summary, the day picker, Sozlamalar) is not recorded as
  looked at, and the packaged build was never opened. Measured at the time of writing: `pnpm test` 776 tests in 70 files, finance e2e 487 tests,
  480 pass and 7 fail on purpose, `pnpm typecheck` 42, `typecheck:renderer` and
  `typecheck:gallery` 0.
- **2026-11-29 (the final whole-branch review's fixes; `feat/money-rules-build`):** no §11 entry was
  fixed or renumbered (the list still runs 1 to 8). Four reviewers read the whole branch (no Critical) and
  four lanes fixed what they found. Behaviour documented, each statement read against the code at 37a37a5
  (§5, §6, §9, §10): a count between 05:00 and 12:00 with the previous trading day unclosed closes that day
  (`closeDayFor`, a controller default pending the owner's answer); a correction keeps the moment it was
  given; `DAY_CLOSE_STALE` for a back-dated row landing during a close (bounded to one minute past the
  stamp) and for a corrected opening; the clock guard's message; `countCorrected` and the first close's
  correctable Ertalab kassada; the bot's start retry and one `bot_off` row per day; correction messages
  following the owner-report switch with failures recorded as `REPORT_SEND_FAILED` / `CorrectionMessage`,
  and the `Tuzatishlar` lines; a late first close report's after-count block; the avans guards, `FUTURE_MOMENT`
  and every earner in waiter pay; the range's Sotuv from bill snapshots, `DISH_SOLD_KIND_LOCKED`, month totals
  as the sum of the rows and `Yaxlitlash farqi`; the upgrade's start-up order, atomic replace, journal
  recovery, the Uzbek failure dialog, `waiter_pay_since` as the upgrade's trading day and owner-editable,
  owner-only settings redacted in the audit log and the written-off-debt migration; the renderer's words and
  ink tokens. **Not built:** the printed bill (needs a Windows build of `receipt.exe`). **Not verified:**
  anything on Windows hardware (§9); the confirm ticket's Tab/Enter path, the morning-close line
  (`?dayClose=morning`), the first-close correction, the expense dialog's second Escape, the PDF pages and the
  Telegram output were not looked at by eye (the gallery passes saw the orders register at 1236 × 623 without
  horizontal scroll, the Oylik table, the close form and the first Escape). **Left open on purpose:** the
  "one active order per table" index (needs a duplicate check on live data), the range-against-month
  1 so'm, and the questions listed at the end of §5 "Closing the day".
