# Chayxana Master 0.2.0 — release notes

**Written:** 2026-11-29, for the build on `feat/money-rules-build`.
**Reader:** Barkamol, who installs it. Section 1 is for the chayxana owner: read it to him.
**Status of every claim:** checked against the code or the build reports on 2026-11-29. Where it
could not be checked, the text says "not verified". Nothing here was run on Windows hardware.

This version rebuilds how money is counted. It changes numbers on old days (section 3) and it
upgrades the till's database in place. Read sections 4 to 6 before installing.

---

## 1. For the owner

### 1.1 Uzbek

**Nima o'zgardi**

- **Bir so'z — bir ma'no.** Har bir ekranda, Telegram xabarida, PDF va Excel faylda bir xil so'zlar
  bir xil narsani bildiradi: Sotuv, Xizmat haqi, Kirim, Chiqim, Tan narx, Xarajat, Foyda, Kassa.
  Qatorlar yig'indisi ko'rsatilgan jami bilan mos keladi.
- **Kassa — faqat naqd pul.** Karta va nasiya Kassaga kirmaydi. Kassa = naqd Kirim − naqd Chiqim.
- **Kun soat 05:00 da boshlanadi.** Tunda 00:00 dan 05:00 gacha bo'lgan savdo oldingi kunga yoziladi.
- **Kunni yopish — kassadagi pulni sanash.** Admin Kunlik moliya ekranida "Kunni yopish" ni bosadi,
  kassadagi pulni sanab kiritadi va ertaga qoladigan summani yozadi. Dastur Kutilgan summani, Farq (kam
  yoki ortiqcha) va egasiga berilgan pulni hisoblaydi. Yopilgach, sizga Telegramga hisobot keladi.
  Kun yopilmasa, soat 05:00 da "Kun yopilmadi" deb hisobot keladi.
- **Chiqimlar.** Har bir chiqim Naqd yoki Karta bilan yoziladi. "Mahsulot xaridi" alohida turda:
  u Chiqim, lekin Foydani kamaytirmaydi (taom sotilganda Tan narx orqali hisobga kiradi).
- **O'tgan kunni tuzatish.** O'tgan kunga chiqim yozish yoki bekor qilish "tuzatish" deb belgilanadi.
  U tarixga yoziladi va sizga Telegramga xabar boradi. Sanab bo'lingan kassa vaqtiga ham xuddi shunday.
  Xabar yetib bormasa, keyingi hisobotda "Shundan egasiga yetib bormagan" qatori chiqadi.
- **Ofitsiant haqi.** Maoshlar ekranida har bir ofitsiant uchun: Ishlagan, Berilgan, Qoldiq. Berilgan pul
  naqd Chiqim bo'ladi, lekin Foydani kamaytirmaydi. Qoldiq hisobi o'rnatilgan kundan boshlanadi.
- **Hisobdan chiqarish.** Qaytmagan nasiya yoki avans hisobdan chiqarilsa, yo'qotish shu kunning
  Xarajatiga yoziladi. Hisobdan chiqarilgan avansni bekor qilib bo'lmaydi.

**Eski kunlar boshqacha ko'rinadi.** Yangi qoidalar bo'yicha eski kunlar qayta hisoblanadi. Foyda
o'zgarishi mumkin. Bu xato emas. Batafsil: pastda, 3-bo'lim.

**Ofitsiantlar uchun.** Telefonlarida eski dastur bo'lsa ham ishlayveradi. Faqat ikkita farq bo'ladi
(4-bo'lim). Birinchi tundan oldin ofitsiantlarga ayting.

**Sizdan javob kerak bo'lgan savollar**

1. Kecha kechqurun kun yopilmagan bo'lsa, ertalab (05:00 dan 12:00 gacha) sanalgan kassa qaysi kunga
   yoziladi? Hozir: o'tgan kunga yoziladi.
2. Keldi (mahsulot kirimi) va avans qaytishi Naqd yoki Karta bo'lishi kerakmi? Hozir: doim naqd.
3. Chegirma yozilganda Karta yoki Nasiya qismi kamayadi va raqam o'chirilsa qaytib o'smaydi. Shu yaxshimi?
4. Raqam yozilgan bo'lsa, Esc tugmasi hamma joyda avval so'rashi kerakmi?
5. Ofitsiant haqi Qoldig'i qaysi kundan boshlansin? Hozir: yangi versiya o'rnatilgan kundan.

### 1.2 English copy

**What changes**

- **One word, one meaning.** On every screen, in Telegram, in the PDF and in Excel, the same words mean
  the same thing: Sotuv, Xizmat haqi, Kirim, Chiqim, Tan narx, Xarajat, Foyda, Kassa. The rows add up to
  the total shown.
- **Kassa is cash only.** Card and nasiya are not in it. Kassa = cash Kirim − cash Chiqim.
- **The day starts at 05:00.** Sales between 00:00 and 05:00 are written to the day before.
- **Closing the day is a cash count.** The admin taps "Kunni yopish" on Kunlik moliya, counts the cash,
  and types what stays for tomorrow. The app works out Kutilgan, Farq (short or over) and what is
  handed to the owner. When the day is closed, you get a Telegram report. If the day is not closed, you
  get a "Kun yopilmadi" report at 05:00.
- **Expenses.** Every expense is Naqd or Karta. "Mahsulot xaridi" is its own kind: it is Chiqim, but it
  does not reduce profit (the food reaches profit through Tan narx when it is sold).
- **Corrections of past days.** Writing or undoing an expense for a past day is marked as a correction.
  It is recorded and the owner gets a Telegram message. The same holds for a time that was already
  counted. If a message does not reach you, the next report says "Shundan egasiga yetib bormagan".
- **Waiter pay.** The Maoshlar screen shows Ishlagan, Berilgan and Qoldiq for each waiter. Money given
  is naqd Chiqim and does not reduce profit. Qoldiq counts from a start day that is set at install.
- **Write-offs.** A debt or an avans that is written off books its loss as Xarajat on the write-off day.
  An avans that was written off cannot be undone.

**Old days will look different.** Old days are recalculated under the new rules, and Foyda can change.
That is not a mistake. Details in section 3.

**Waiters.** Old apps on their phones keep working, with two small differences (section 4). Tell the
waiters before the first night shift.

**Questions for the owner**

1. If last night was never closed, which day does a count made in the morning (05:00 to 12:00) belong to?
   Now: to the day before.
2. Should Keldi (stock purchase) and avans returns be Naqd or Karta? Now: always cash.
3. When a discount is typed, a Karta or Nasiya part shrinks and does not grow back if the digits are
   deleted. Is that acceptable?
4. Should the Esc key ask first, everywhere, when figures were typed?
5. From which day should waiters' Qoldiq count? Now: from the day the new version is installed.

---

## 2. What changes day to day (for the admin)

The same list as section 1, with the screen names.

- **One vocabulary.** The server works each word out once (`money` on the day, month and range reports).
  Cash paid on bills is now `Naqd to'lov` / `Karta to'lov` everywhere, including the PDF and Telegram
  (it was `Naqd sotuv`, which wrongly looked like Sotuv). The close form's cash rows are `Oraliqdagi naqd
  kirim` / `Oraliqdagi naqd chiqim`. On the confirm ticket the lines are `Yetmayapti`, `Ortiqcha` and
  `Olindi kam`. The debt panel says `To'lov summasi`. Ombor's button says `Keldini saqlash`.
- **Kassa is cash only.** Karta and nasiya are never in it.
- **The 05:00 day.** A morning count between 05:00 and 12:00 with last night unclosed closes last
  night (a default, pending the owner's answer). From 12:00 it closes today.
- **Closing the day.** Kunlik moliya → Kunni yopish. A day closes once. If the screen's Kutilgan is
  out of date, the close is refused with `DAY_CLOSE_STALE` and nothing is saved: open it again and read
  the new Kutilgan. If the computer's clock is earlier than the last count, the close is refused with
  `Kompyuter vaqti noto'g'ri` and the time of the last count. Fix the clock. The first Escape on the close
  form warns that typed figures will be lost; the second leaves.
- **Expenses.** The Naqd/Karta toggle is preset to Naqd. The form takes no time later than now
  (`Kelajakdagi vaqt bilan chiqim yozib bo'lmaydi`).
- **Corrections.** A correction keeps the moment you gave it. It changes the Kutilgan and Farq of the
  close that counted that moment. The day report lists `Tuzatishlar: N ta`.
- **Waiter pay.** Maoshlar lists every waiter, and also an owner or admin who took a bill and earned
  Xizmat haqi; such a person can be paid too. The OWNER can move the start day in Sozlamalar.
- **Write-offs and avans.** An avans with money returned on it, or one written off, cannot be undone
  (`AVANS_HAS_RETURNS`, `AVANS_WRITTEN_OFF`); a return on an undone avans is refused (`AVANS_REVERSED`).
  A dish that has been sold cannot change its kind (`DISH_SOLD_KIND_LOCKED`): add a new dish instead.
- **Reports.** A range report takes Sotuv from the bills, as the day and month do. A month's total is the
  sum of its rows. A `Yaxlitlash farqi` row appears when cost ends in .5 and a table's rows differ from
  its Jami by a so'm.

---

## 3. Old days will look different

All four are intended under the new rules. The owner will see an old day's Foyda change with no
correction message. Source: the final review, ledger finding 7. The dates and amounts below are
examples made up for this note, not rows from the till.

1. **Bills closed between 00:00 and 05:00 move to the day before.** Example: a bill closed at 01:40 on
   12.11 used to be in 12.11 and is now in 11.11. A month's first night moves to the month before: a
   bill closed at 01:00 on 1 December is now in November.
2. **A nasiya write-off is now Xarajat on its write-off day.** Before, it was in no profit figure.
   Example: a debt of 150 000 written off on 20.11 lowers 20.11's Foyda by the balance written off (150 000 if nothing was
   repaid).
3. **A written-off avans books its loss on the day it was written off,** not the day it was given.
   Example: an avans of 100 000 given on 5.11 and written off on 18.11 used to cost 5.11; now it costs
   18.11. Both days change.
4. **An undone avans no longer gives a negative Xarajat.** Example: an avans of 200 000 given on 10.11 and
   undone on 12.11 used to show Xarajat −200 000 on 12.11 (profit up by 200 000); now it shows 0, so
   12.11's Foyda is lower by 200 000.

What does not change: no payment, debt, expense or bill row is edited. On a copy of the till's database
(taken 2026-10) the counts and totals of bills, payments, debts, repayments and expenses were identical
before and after the migrations. The upgrade only adds columns and tables and relabels a few debts
(`20261006100000_written_off_debt_status`: a written-off debt that was partly repaid and still has a
balance reads WRITTEN_OFF). That check was made on the earlier migrations, before the final fixes;
the final migration was tested on constructed rows, not on the real file.

---

## 4. What waiters notice on phones that still run the old app

No call fails. Two things differ until the phones are updated:

1. On a **closed bill with a discount**, the old app shows the pre-discount line total as `Jami`.
2. The old mobile **"Mening kunim"** shows nothing between 00:00 and 05:00: it asks for the calendar
   date, while the night's work now belongs to the previous trading day (the old app lists it under
   "yesterday"). They see 0 Xizmat haqi for the night shift.

Neither changes any money figure. Tell the waiters before the first night.

---

## 5. BEFORE INSTALLING (at the till)

- [ ] **Close every open bill** (confirm or cancel each one), so no bill is SENT. A portion merged into
  an old line after the last Sanoq would otherwise never return to stock if the bill is cancelled
  after the upgrade.
- [ ] **Close the app normally** from its window. Do not end it in Task Manager and do not let the
  installer close it by force: that can leave `master.sqlite-journal` behind.
- [ ] **Free disk space of at least 3 × the size of the database** on the drive that holds `%APPDATA%`
  (the start makes a full backup and a migrated copy beside the live file).
- [ ] **Write down the database path:** `%APPDATA%\@chayxana\master\data\master.sqlite`. Copy that
  `data` folder somewhere safe yourself as well (the app also makes its own backup, section 6).
- [ ] **Uninstall the trial "Chayxana Master (Yangi)"** (Apps & features) when the copy tests of
  section 7 are done. The trial has its own data directory (`%APPDATA%\chayxana-master-next\`, or
  `%APPDATA%\@chayxanamaster\` for the first trial build) and port 4100, and the production installer
  does not touch it (`CLAUDE.md`, "Build variants"). Left installed, it is a second app with other
  numbers. Uninstalling it removes only the trial.
- [ ] Install by hand from the 0.2.0 `.exe`. The update feed is not restored (runbook §2.5), so it does
  not arrive on its own.

## 6. FIRST START — what to check

1. `%APPDATA%\@chayxana\master\logs\startup.log` shows `database backup saved: …`, `migration …:
   applying` / `applied` for each new migration (the last is `20261006100000_written_off_debt_status`),
   `database written to disk (N bytes, via master.sqlite.migrating)` and `SQLite bootstrap success`.
   No `.migrating` file stays in `data\`.
2. `%APPDATA%\@chayxana\master\data\backups\` holds `master-before-0.2.0-<date>-<time>.sqlite`. The 5 newest
   are kept.
3. Sozlamalar (owner login) → `Ofitsiant haqi hisobi boshlanadigan kun` shows the day of the install. Move
   it if the owner wants Qoldiq to count from another day. Check that the owner-report toggle is on.
4. Make **one test bill, one expense and one close** at a quiet moment, and read the Telegram message.
   Strongly recommended: do this first on a **copy** of the database (section 7), because a close is
   a real record, and an expense on a closed day is a correction that messages the owner.

If a dialog `Dastur ishga tushmadi` appears, it says whether the data is unchanged and where the backup
is. Send a photo of it and `startup.log`. Reinstall the previous version to keep trading.

## 7. The three Windows-only checks (could not be run in development)

All three need a **copy**. The safe way on the till is the `next` trial build (own data directory
`%APPDATA%\chayxana-master-next\data\`, port 4100): put a copy of `master.sqlite` there and start it.
It runs the same start-up code (not verified on Windows). A spare PC works too.

1. **The replace.** Start a build on a copy that has migrations to apply. `startup.log` must show
   `database written to disk … via master.sqlite.migrating`, and no `.migrating` file may remain. This
   proves that Windows lets the new file replace the old one with antivirus running, and that the
   write reaches the disk.
2. **The journal recovery.** On the copy, end the old app in Task Manager while it is busy, so that
   `master.sqlite-journal` is left. Start the new build. `startup.log` must show `unfinished write
   recovered by SQLite`, the journal must be gone, and a total you know (for example the bill count) must
   be unchanged.
3. **The failure dialog.** Make the `backups` folder of the copy unwritable and start. The box `Dastur
   ishga tushmadi` must be readable (the long path, the Uzbek apostrophes) and must name the log.

## 8. Restoring the backup

See `docs/UPDATE_FEED_RUNBOOK.md` §4a: "When the dialog says Ma'lumotlaringiz o'zgarmagan" (no restore
needed, the file was left as it was) and "Restoring (Windows, the app closed)": move the live
`master.sqlite` and its side files into a folder, copy the backup and its side files in as
`master.sqlite`, start the app, which migrates again.

## 9. Known limits and open questions

**Not built or accepted**

- The printed bill's new layout is not built (it needs a Windows build of `receipt.exe`). The slip prints
  as before; a print of each payment kind on the till's printer is still owed.
- The database does not stop two active orders on one table (the index was lost in an old migration).
- A range report over two days whose cost ends in .5 can differ by 1 so'm from the month's total.
- A Telegram message that Telegram accepts after waiting 30 s can be sent a second time once if the app
  restarts before the retry. A day's "bot off" note is kept in memory, so a restart can write it twice.
- The catch-up after the app was off sends the 7 latest days only.
- Some range figures (`summary.cash.*`) use an older rule for an undo made on a later day.
- Not verified: anything on Windows hardware; the confirm ticket's Tab/Enter path, the morning-close line
  of the close form, the first-close correction, the expense dialog's second Escape, the PDF pages and the
  Telegram text were not looked at by eye.

**Open questions for the owner:** the five in section 1 (the morning count, Naqd/Karta for Keldi and
avans returns, the one-way discount shrink, Escape everywhere, the Qoldiq start day). The defaults hold
until he answers.
