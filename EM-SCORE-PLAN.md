# EM Score — plan (agreed 3 Dec 2026)

Goal: the app's EM Score page becomes the real EM Score (replacing the demo), showing each person's **FMS score** and **Delegation score**, calculated by the app itself from the raw data of every system.

Tick each box when a stage is done and add an "As built" note under it.

> **Status 5 Dec 2026: live.** The app runs on the Hostinger VPS at https://tasks.srv2190301.hstgr.cloud (sign-in required).
> - EM Score: Checklist 40% + FMS 40% + Delegation 20%, with the 80/20 and 50/50 rules.
> - The audit on live data shows 0 differences.
> - Still open: Gmail App password (emails), adding Veena / Tabassum to Employees, HR and employee logins, and retiring the old dashboard (see Stage 5).

---

## 1. Decisions (settled with you)

| Topic | Decision |
|---|---|
| FMS systems that count (80%) | Office PC Checklist, Factory checklist, ALCO Office checklist, ALCO Factory checklist, D2C FMS, Hiring & Induction FMS, Firing FMS |
| Other systems in the System Vault | Parked for later (Rejection FMS, Alco Purchase FMS, PMS, CRMS, SCOT…). The design must let us add one by adding a config entry |
| Delegation score (20%) | Same method as FMS: (Work Completion + Work Done On Time) ÷ 2, from the Delegation app. The old Red/Yellow/Green formula is dropped |
| Person in several FMSs | **Average** of their FMS scores (the old dashboard added them and divided by 2, which could go below −100) |
| Where the FMS numbers come from | **Raw task rows** of each FMS sheet (doer, planned, actual), calculated by the app, not the old MIS tabs |
| Factory / ALCO staff | They mark their checklist in the **new app** after go-live, so the app scores them itself |
| Hosting | **Own server** (Node + SQLite, `server/`), reading Google Sheets through a service account |
| Periods | Last Week (official) · This Week (live) · This Month (live) · **Last Month** (new) |
| Week rule | **Mon–Sat for every system.** Sunday is not counted. D2C steps planned on a Sunday or a holiday are first moved to the next working day (as the old D-3A tab does), so they still count |
| D2C holidays | The **app's Holidays tab** (one company list, kept in the app), not the D2C sheets' own Holiday List (decided 3 Dec 2026) |
| Hiring & Firing doer | Every step = **Tasneem** (as in the current scoring sheets) |
| Firing data | The **Google Sheet** (not the Lovable app) |
| Switch-over | Old EM Scoring Dashboard and new EM Score run **side by side for 2 weeks**, compared every Monday; then the old one is retired |

---

## 2. The formula

For **each person × each system × each period**:

- **Assigned (a)** = tasks / FMS steps whose **planned date-time** falls inside the period, Mon–Sat only.
  - Last Week: Monday 00:00 up to (not including) Sunday 00:00.
  - Last Month: the 1st up to the end of the month, Sundays excluded.
  - Live periods (This Week, This Month): up to now. A task due today counts once it is done.
- **Completed (c)** = of those, the ones done before the period ends (Last Week: before Sunday 00:00).
- **On time (t)** = of those, the ones done at or before their planned date **and time** (checklist 23:30 / 22:59, FMS steps as planned in the sheet).
- **Work Completion (WC)** = ROUND(c ÷ a × 100 − 100, 2). N/A when a = 0.
- **Work Done On Time (WOT)** = ROUND(t ÷ c × 100 − 100, 2). N/A when c = 0.
- **System score** = (WC + WOT) ÷ 2. A WOT of N/A counts as 0, so nothing done gives −50, the same as today.

Then per person:

- **FMS score (80%)** = the **average** of the person's system scores, over every FMS system that has a > 0 for them in that period.
- **Delegation score (20%)** = (WC + WOT) ÷ 2 of their Delegation tasks.
- **Final Score** = ROUND(FMS × 0.8 + Delegation × 0.2, 2)
  - If only one of the two exists, the final score is that one.
  - Location *Delegation* or *AI Automation* → Delegation score only.
  - Neither exists → N/A.
- **0 = best, −100 = worst.**
- Shown columns, as now:
  - Number of Tasks Assigned and Number of Tasks Completed (= done on time), summed over the FMS systems.
  - Status ✓ / ! / ✗ / No Tasks.
  - Each system's WC / WOT.
- Manual corrections (EM Corrections) keep working as today, per person, per system, per date, with a reason.

### Expected differences from the old dashboard during the 2-week comparison
1. **People in more than one FMS** now get an average instead of a sum ÷ 2. Today that is Tasneem: Office checklist + Hiring + Firing.
2. **Hiring / Firing steps planned on a Sunday** no longer count. The old sheets used Mon–Sun. (D2C is not affected: its Sunday steps are moved to Monday first, so Mon–Sat and Mon–Sun give the same D2C numbers — checked for 23–29 Nov.)
3. **The first D2C step** ("Intimation to sales person") now uses the same date window as the other steps. The old sheet skipped Monday and Sunday for that step only. (For 23–29 Nov this made no difference.)
4. **Delegation now has a score.** The old dashboard shows "Not Found" for everyone, so its Final Score was FMS only.
5. **D2C holidays come from the app's list.** The D2C sheets' own list has 9 dates. A step planned on a holiday that only the app's list has (e.g. 24 Nov, 25 Dec) moves to the next working day. That changes the week only when the holiday is a Saturday, and it can change on time.

---

## 3. Data sources

The app reads these sheets only. It never writes to them.

| System | Doer → EmpID | Raw sheet (tab `FMS`, data from row 10) | Steps (planned / actual columns) |
|---|---|---|---|
| D2C FMS | Veena → ID-25 | `1iPeJ-2f8VIYcg75HKTozw9XbT4JD6s6I-u1WgZO3LRc` | 6 steps: Q/R, V/W, AA/AB, AF/AG, AK/AL, AP/AQ |
| D2C FMS | Tabassum → ID-26 | `1Z3wvimGlqbugcYkspRFSgL-o9QGaoLBVnr4914ienE8` | same 6 steps and columns as Veena |
| D2C FMS | Sarika → ID-27 | `1MFbpR-LOHTHO2jrzdWJE8kl01-j_mjXkg3L1UYyXaKE` | 6 steps: L/M, Q/R, V/W, AA/AB, AF/AG, AK/AL |
| Hiring & Induction | Tasneem → ID-9 | `1TW8xxWnY-ncDC3LfF0IxOsqXq7zzm7J9R_THU6iL348` | 19 steps: V/W … CP/CQ (every 4 columns) |
| Firing FMS | Tasneem → ID-9 | `1BsJj36WYkbAahZFjGFtQBwE9E-R8vFkqWu8JtD2X99c` | 9 steps: M/N … AS/AT |
| PC Checklist (Office, Factory, ALCO ×2) | per row | inside the app (`Checklist` tab) | — |
| Delegation | per row | inside the app (`Delegation` tab) | — |

The step lists are copied exactly from the current scoring sheets, so the same steps are counted:
- Veena: `1o9Y3RaO…`
- Tabassum: `1tkMVf77…`
- Sarika: `1vaXvZMP…`
- Hiring: `1xrxxzyZ…`
- Firing: `1tWppNPZ…`

---

## 4. Stages

### Stage 1: FMS reader ✅ (3 Dec 2026)
- [x] Config table `FMS_SOURCES`: system, doer EmpID, sheet ID, tab, first row, steps (name, planned column, actual column). A new FMS later = one new entry.
- [x] Reader: pulls each sheet's raw rows through `SpreadsheetApp.openById`. On the server this goes through the service account in `server/google.js`; it also works in the Google version.
- [x] Normalise each step to one row `{system, empId, ref, step, planned, actual}` and store it in a new `FmsSteps` tab.
- [x] Refresh every 10 minutes and on *Update sheet now*.
- [x] Date parsing:
  - real dates and `dd/MM/yyyy HH:mm:ss` text
  - the m/d/y cells known in the D2C sheets
  - a clear "could not read" list (data ready: `api_fmsStatus`; shown on the EM page in Stage 3) instead of silently skipping
- [x] Check: for 23–29 Nov, using the **old** Mon–Sun rule, the counts equal the old scoring sheets (Veena 339 / 339 / 339, and the same check for each other sheet).

**As built**
- `src/Fms.gs`: `FMS_SOURCES` (5 sources), `fmsRefresh_` (reads every sheet at most every 9 minutes, or now when forced), `fmsDate_`, `fmsShift_`, `api_fmsStatus`.
  - Hooked into `queueJob` (every 10 min) and `api_emWriteSheets` (*Update sheet now*).
  - Registered in `server/gas.js`.
- `FmsSteps` tab: `Key · Sys · EmpID · Doer · Ref · StepNo · Step · SheetPlanned · Planned · Actual · Note`.
  - `Planned` = the date used for the score (after the D2C Sunday/holiday move).
  - `SheetPlanned` = the date as written in the sheet.
  - Only reference + dates are stored: no names or other personal data from the HR sheets.
- Rewritten only when something changed, and then the EM Score is marked for update.
- If a sheet cannot be read, its last good rows are kept. The status names the sheet and the reason.
- **Dates**: on the server, date cells are read as day numbers (`withSerialDates`, new in `server/google.js` / `google-worker.js`).
  - Why: the Hiring and Firing sheets are in US format (their timestamps read `12/3/2026` for 3 Dec), while their step columns are dd/MM.
  - Text dates are read as dd/MM/yyyy. A day number stored as text is accepted.
- **Flags** (kept in `Note`, the step is still stored):
  - a date that cannot be read
  - month/day swapped
  - done with no planned date
  - done in the future
  - planned / done before the row was created (Hiring, Firing)
  - a reference that appears twice
- **D2C holidays**: the app's Holidays tab (`holidaySet_()`, read at every refresh, so a holiday added in the app moves the D2C steps at the next read).
- **Tests**: `node server/test/fms-test.js` (8 tests, made-up rows); `node server/test/server-test.js` still 38/38.
- **Parity, 23–29 Nov** (real D2C rows read once and kept outside the repo; the old rule and Mon–Sat give the same numbers for D2C; checked again with the app's 40 holidays: 107 steps move from Tue 24 Nov to Wed 25 Nov, and the numbers stay identical):

  | Doer | Old sheet | New reader |
  |---|---|---|
  | Veena | 339 / 339 / 339 | 339 / 339 / 339 |
  | Tabassum | 202 / 202 / 198 (per step: 66/66/62, 55, 26, 22, 21, 12) | identical, step by step |
  | Sarika | 84 / 84 / 84 (35, 28, 8, 6, 4, 3) | identical, step by step |
  | Hiring / Firing | 0 | not checked yet: needs the service account (Stage 5) or a read of the step columns; re-check in the Stage 4 comparison |
- **To confirm with you**:
  - The app's Holidays tab has "11/10/2026 Bhau Beej", and the D2C sheets have "11/10/2026 Wednesday". 11 Oct is a Sunday; Bhau Beej is Wed 11 Nov. Fix the date in the app (Holidays) if 11 Nov was a holiday.
  - Known bad rows to fix in the sheets (they will be flagged once the sheets are read live):
    - Firing ID-7 … ID-11: created 2 Dec 2026, but their dates read as Feb 2026.
    - Hiring ID-8, ID-11, ID-13: done dates before the row was created.

### Stage 2: Scoring engine (`src/Scoring.gs`) ✅ (3 Dec 2026)
- [x] Factory / ALCO checklists computed from the app's own `Checklist` rows. Stop reading them from the old dashboard.
- [x] D2C / Hiring / Firing computed from `FmsSteps`, for all 4 periods.
- [x] FMS = average across the person's systems.
- [x] Mon–Sat rule for every system.
- [x] New **Last Month** period.
- [x] Unit tests for every rule in section 2, with hand-calculated cases.

**As built**
- **Engine**
  - `emCompute_` scores 5 systems per person (`cl`, `d2c`, `hiring`, `firing`, `del`); every row carries `sys.{…}` = counts + WC / WOT / score.
  - `emFmsAvg_` averages the unrounded system scores; the result is rounded once. `emNoFms_` = Delegation / AI Automation.
  - Periods: `emPeriod_` gives `last` (Mon–Sat, `to` = Saturday), `week`, `month` and `lastMonth`; `EM_PERIODS` lists them. The Mon–Sat rule is in `take()`.
  - The old row fields (`cl`, `del`, `other`, `wc`, `wot`, `assigned`, `completed`) are kept, so the page, Excel and sheet keep working until Stage 3.
- **Old dashboard**: no longer read for the score. (Stage 4 replaced the old `emExtFetch_` / `emExt_` with `emOldFetch_` / `emCompare_`.)
  - The 10-minute job now rewrites only when `EM_DIRTY` is set; new FMS steps set it.
- **Corrections** accept any system (`cl`, `d2c`, `hiring`, `firing`, `del`) and any of the 4 periods. The edit box on the page still offers PC Checklist + Delegation only (Stage 3).
- **Text updated to the new method**: the EM page note (which FMS sheets were read or failed; same reasons grouped), the formula line, the person popup (one line per system, FMS step reference shown), the Excel notes / system names, and the sheet's "How the score works" tab.
- **Tests**: `node server/test/em-test.js` (13 tests, hand-calculated) · `fms-test.js` 8/8 · `server-test.js` 38/38.
- **Checked on a copy of the local database** (today 3 Dec):
  - Final, FMS and Delegation scores are identical to before for all 52 people in Last Week, This Week and This Month.
  - Only change: people with no task show **0 / "No Tasks"** instead of a blank.
  - With the real D2C steps, Last Week: Veena 0 · Tabassum −0.99 (202/202/198) · Sarika 0.
- **To look at before go-live**: in the local data, some Factory / ALCO people have **no checklist tasks in the app** for last week (e.g. Maruti, Sunil P, the ALCO Office people), so they show "No Tasks".
  - If they still tick their old Factory / ALCO sheets, their score will be missing until they use the app.
  - Compare in Stage 4.

### Stage 3: EM Score page, Excel and live sheet ✅ (3 Dec 2026)
- [x] Period tabs: Last Week · This Week · This Month · Last Month.
- [x] Columns: EmpID · Name · Location · Final · FMS (80%) · Delegation (20%) · Assigned · Completed · status, plus WC / WOT for Checklist, D2C, Hiring, Firing and Delegation.
- [x] FMS sheets box: last read of each sheet + the list of flagged / unreadable steps (`api_fmsStatus`).
- [x] Edit box: correct D2C / Hiring / Firing too (the server already accepts them).
- [x] Person popup: every system's counts plus the list of late / not-done tasks and FMS steps (with the FMS reference, e.g. VL-1500).
- [x] Excel download and the live EM sheet get the same columns, plus an `EM Score (Last Month)` tab.

**As built**
- **Columns (page, sheet tabs and Excel, same order, `EM_HEAD`, 19 columns)**: EmpID · Name · Location · Final Score · FMS (80%) · Delegation (20%) · Number of Tasks Assigned · Number of Tasks Completed · Status · then WC / WOT for Checklist, D2C, Hiring, Firing, Delegation.
  - Blank = the system does not apply to that person (row field `systems`: checklist unless D2C staff, the FMS sheets they are the doer of in `FMS_SOURCES`, Delegation; Delegation / AI Automation people = Delegation only).
  - N/A = the system applies but had no task in the period.
- **Page**: system headers span WC / WOT. On a phone each system cell is labelled and blank ones are hidden. At 1280 px wide the table scrolls sideways a little.
- **FMS sheets box** (closed by default; loads when opened): one line per sheet (last good read, steps, dates to check, error) + the "dates to check" list (first 300) + **Read the FMS sheets now**.
- **Popup**: one line per system that applies ("no step due" when none). FMS steps show their reference under the step name.
- **Edit box**: one line per system that applies. The "after saving" preview uses the same average as the server (checked: Tasneem −35.60 with Hiring 2/2/1 → −30.30).
- **Sheet tabs**:
  - `EM Score (Last Week / This Week / This Month / Last Month)`.
  - `EM Score Detail`: every period × person × system with Assigned / Completed / On Time / WC / WOT / Score.
  - `EM Corrections` and `How the score works` (new texts).
- **Tests**: `em-test.js` 17 (adds: systems per person, the 19-column sheet row, the 4 period tabs written, a D2C correction through the API) · `fms-test.js` 8 · `server-test.js` 38.
- **Note**: the live sheet's layout changes from 10 to 19 columns. Anything that reads that sheet by column position (another sheet, a Looker report) must be updated when this goes live.

### Stage 4: Comparison with the old dashboard (2 weeks)
- [x] An "Old vs New" view per person for Last Week. It shows the difference and the reason (one of the expected differences above, or "unexplained"). ✅ (3 Dec 2026)
- [ ] Run on Mondays 7 Dec and 14 Dec 2026. Every unexplained difference is fixed or explained before retiring the old dashboard.
  - Needs the app to read the old dashboard: the service account (Stage 5) on the server, or the Google (Apps Script) version of the app.
  - 4 Dec 2026: `node server/tools/em-compare-report.js [YYYY-MM-DD]` runs the check on a copy of the local database and writes `server/data/em-checks/<Monday>.md` / `.json`. Scheduled (desktop app) for Mon 7 and Mon 14 Dec, 15:00.
    - The old dashboard can be read while still loading (week cells empty, most scores N/A); the script reads again, up to 4 times, 2 minutes apart.
    - The local checklist / delegation data ends on 3 Dec. A PC Checklist-only difference in a later week is marked "local data missing". D2C, Hiring and Firing are read live.

**As built**
- **Reading the old dashboard** (`emOldFetch_`, read only): `Dashboard (weekly)` A6:S of the original EM Scoring Dashboard (`EM_SOURCE_ID`; empty = comparison off).
  - It also reads the week cell of each source tab (D2C!H1, Hiring!H1, Firing!H1, Factory Checklist!B1, ALCO-OFFICE!E1, ALCO-FACTORY!E1). A tab not on Last Week is listed as **not updated**.
  - The copy is kept for the week (`EM_OLD`). **Read old dashboard now** reads it again; if that fails, the earlier copy stays on screen with the reason.
- **Compared per person**: Final, FMS, Delegation, tasks assigned / completed, and WC / WOT of Checklist, D2C, Hiring, Firing (equal within 0.01; blank = N/A; with nothing done, on-time 0 = N/A).
- **Reasons** (`EM_REASONS`; anything else is **unexplained**):
  - average of 2+ FMS systems;
  - Hiring / Firing step on a Sunday;
  - first D2C step on a Monday;
  - D2C step moved off an app holiday the old list did not have;
  - Delegation now scored;
  - Factory / ALCO checklist from the app;
  - "Tasks Completed" = done on time (the old D2C column counted every step done);
  - old tab not updated for the week;
  - person in only one of the two.
  - The same reasons explain a difference in the task counts alone (e.g. a step the old sheet skipped while the scores are equal).
- **Page**: EM Score → **Old vs New** tab: week, Same / Explained / Unexplained counts, Differences / Everyone, search, and a popup per person with every number side by side (differences highlighted).
- **Dry run, week 23–28 Nov** (old dashboard as read on 3 Dec, real D2C steps): **51 same, 1 explained, 0 unexplained**.
  - Explained: Tabassum, Tasks Completed 202 → 198 (done-on-time rule).
  - Hiring / Firing were not in the dry run (their steps need the service account).
- **Tests**: `em-test.js` 28 (adds one per reason, an unexplained case, people in only one of the two, and reading the original through a fake sheet: week cells, keeping the copy, failed re-read, switched off) · `fms-test.js` 8 · `server-test.js` 38.

**Review fixes (4 Dec 2026)**, after a code review of Stages 1–4:
- The kept copy of the old dashboard (`EM_OLD`) is packed as arrays: 5.2 KB instead of 10.4 KB. Apps Script allows 9 KB per value. If keeping it fails, the comparison is still shown, without a false "re-read failed".
- PC Checklist corrections of **Factory / ALCO** people made before the new method (`EM_METHOD2_AT`, set the first time the new code scores) are **not applied**: they were +/− on counts that included the original dashboard's numbers.
  - They are still listed (page popup, `EM Corrections` Note column, Excel) so they can be entered again if still needed.
  - The local database has none; check the live data at go-live.
- A correction dated on the Sunday of Last Week counts in Last Week again (as before the Mon–Sat change).
- Holiday reason: the old D2C list's move is calculated and compared with the app's. This covers a step moved over several holidays and a holiday only the old list has.
- An FMS sheet that stops (or starts) being readable marks the EM Score for rewriting, so the sheet's note follows.
- The Old vs New tab reads again when the page was left open into a new week.
- Tests: `em-test.js` 32 · `fms-test.js` 9 · `server-test.js` 38. Dry run 23–28 Nov unchanged: 51 same, 1 explained, 0 unexplained.

**New score layout (asked 4 Dec 2026, built 4 Dec 2026: engine, live sheet columns 20–24, page table, person popup, Excel, edit preview; tests EM 36 · FMS 9 · server 38 pass)**
1. Checklist: only tasks that are not red. ✅ (below)
2. Weights: Checklist 40% + FMS 40% + Delegation 20% when a person has all three. Checklist + Delegation only: 80 / 20. FMS + Delegation only: 80 / 20. (FMS = D2C, Hiring, Firing; the checklist is no longer inside FMS.)
   - Not decided yet: Checklist + FMS without Delegation, and one part alone (assumed: the parts present share the weight in proportion, so 50 / 50 and 100%).
3. The person popup shows that period's tasks of all three (Delegation, Checklist, FMS).
4. Tasks Assigned / Completed per person = Checklist + Delegation + FMS together.
5. Each task shown as On time, Delayed (done late) or Pending (not done), with counts per person.
6. A separate score per person for Checklist, FMS and Delegation.
- Task score unchanged: each part = (Work Completion + Done On Time) ÷ 2, so on time = 0, done late is a bit negative, not done is more negative.
- A task counts in the week it is due, even when done early (unchanged).

**Checklist: red tasks are not counted (decided 4 Dec 2026)**
- In the "Task List" tab of the 4 old checklist sheets, a red row is a stopped task: 65 red rows (Office 54, Factory 5, ALCO Office 1, ALCO Factory 5), all still "Sent", so the colour is the only marker.
- `src/ChecklistStopped.gs` keeps that list (`CL_STOPPED`, read 4 Dec). A red task's rule is set to "Ended" and every item of it, past and future, becomes "Cancelled" ("Stopped task (red in the old checklist Task List)"), so it is out of every list and the EM Score. Restore puts an item back.
- Matched on sheet + checklist name + task + old frequency code: Mustan's "2009 income tax followup" is red as M but runs on as W; "Gstr1 Reconciliation-Alco Llp" is red on the Office sheet but runs on the ALCO Office sheet.
- Applied at setup / reload of the old checklist data and by `stopRedChecklistTasks` (`node cli.js run stopRedChecklistTasks`). Local data, 4 Dec: 49 rules found (48 already ended), 1 ended (Gauri, daily update on the No RM Sheet), 893 items cancelled.
- Effect: Last Week only Gauri (checklist 61 → 55 tasks); This Week Gauri −39.29 → −42.11; Last Month also Novena.
- Old vs New: a checklist difference of someone with a red item due that week is explained ("stopped").
- Tests: `em-test.js` 35.

**Delegation rule (decided 4 Dec 2026)**, after reading the old Delegation app ("Delegation Sheet v7", tab Master):
- The Master tab has no completion day. A week shift (REVISE) closes a row as "Week Shifted" and adds a new row with the later date. There are 2,147 shifts; 2,125 of them are followed by a later row of the same task.
- **A week shift counts as assigned and NOT done** in the week it was due, for old and new tasks. The new row is scored on its own date.
- **Old-app tasks count.** The import-day rule (`DEL_IMPORT_DAY`) is gone. An old row marked Completed counts as done **on time** on its planned date. Done later in this app → its real completion date.
- Delegation corrections made before this rule are listed but not applied (their +/− was on the old counts).
- Result on the local data:
  - Last Week 23–28 Nov: 9 people, 32 tasks, 8 done on time.
  - This Week: 15 people, 115 tasks. The 59 overdue old tasks are now counted as not done.
  - Last Month: 20 people, 290 tasks.
  - Old vs New: 42 same, 10 explained (9 × "Delegation now scored", Tabassum done-on-time), 0 unexplained.
- Tests: `em-test.js` 34.

### Stage 5: Server go-live
- [x] Google service account created; key placed on the server (`GOOGLE_SERVICE_ACCOUNT_FILE`). 5 Dec 2026: on the VPS, readable only by the app; all 5 FMS sheets read.
  - 4 Dec 2026: the existing `d2c-dashboard@rare-mechanic-515616-n3.iam.gserviceaccount.com` is reused, connected on the local PC only.
    - The local **live EM sheet is switched off** in Settings, and the server refuses writes to the FMS sheets and the old dashboard.
    - All 5 FMS sheets and the old dashboard read fine (Tabassum, Hiring and the old dashboard only through "anyone with the link").
    - Steps read: Veena 4,386 · Tabassum 3,395 · Sarika 948 · Hiring 378 (57 dates to check) · Firing 97 (43 dates to check).
    - Old vs New, live, Last Week 23–28 Nov, **with Hiring / Firing**: 51 same, 1 explained (Tabassum, done-on-time count), **0 unexplained**.
    - Most Hiring / Firing flags say "planned / done before the row was created": check column B (row created) of those sheets.
- [x] The 5 raw FMS sheets + the old EM dashboard shared with the service-account email as **Viewer** (reads work). The live EM sheet stays **off** on the server (`EM_LIVE_SHEET_ID` empty): the app never writes to Google.
- [x] Deploy to the VPS, HTTPS, sign-in, backups. 4–5 Dec 2026, see `server/deploy/hostinger/README.md`:
  - Traefik serves HTTPS (Let's Encrypt).
  - Sign-in uses accounts with roles (the director account exists) instead of `APP_PASSWORD`.
  - Backups run daily, with a nightly copy kept for 90 days.
  - Emails are still off: `SMTP_PASS` is not set and TEST MODE is on.
- [ ] After week 2: old dashboard retired, comparison view removed.

---

## 5. Needed from you (not blocking Stage 1–3, which run locally)
1. **Sharing**: whoever owns the 5 raw FMS sheets shares them with the service-account email (I'll give the exact address once it exists).
2. **Server**: confirm the Hostinger VPS (the one already running n8n + the System Creation FMS) can also host this app, or name another.
3. **Security**: the System Vault page (link-master) shows several logins and passwords in plain text to anyone with the link. Those should be removed from the page and the passwords changed.

## 6. Parked for later
- Rejection FMS, Alco Purchase FMS, PMS, CRMS, SCOT and other System Vault apps.
- When one is added:
  - Google Sheet based → one `FMS_SOURCES` entry.
  - App database based (Lovable / Emergent) → needs a read API from that app first.

### EM Score audit (5 Dec 2026)
- **How it was checked:** an independent recalculation, written separately from `Scoring.gs` and reading the raw database cells, was compared with the app for every person.
  - Data: a copy of the live database.
  - Periods: 4 periods × 7 "today" dates, 1,596 person-periods.
  - Result: 0 differences after the two fixes below. The script and its results stay off GitHub (they contain people's scores).
- **Fix 1: one person in both checklists.** The ALCO Office checklist IDs (ID-36 to ID-40) count under the person's main ID (`EM_SAME_PERSON`). This gives one checklist score from both checklists, and the ALCO IDs have no EM rows of their own. Old vs New gives the reason "merged".
- **Fix 2: the final score is rounded once.** Delegation was rounded before the 20% weight, so the final could be 0.01 off and differ from the Edit preview.
- **Tests:** `em-test` now has one hand-worked test per case:
  - every combination of Checklist / FMS / Delegation
  - every location
  - both checklists (ZV + ALCO)
  - all on time, nothing done, delayed
- **Fix 3: AI Automation is scored like Office (decided 5 Dec 2026).** The checklist counts 80% and Delegation 20%. The N/A blanking of ID-41 / ID-42 is removed (`EM_HIDDEN` is empty). Only the location Delegation is scored on Delegation alone.
- **Decision (5 Dec 2026): Sunday tasks stay out of the score (Mon–Sat only, as in the old MIS).** A task due on a Sunday never counts. Since September this leaves out 147 checklist tasks (mostly daily factory tasks) and 10 delegation tasks.
- **Re-check on live (5 Dec 2026, after deploy):**
  - The live code is the same as the tested code.
  - The independent recalculation on fresh live data covered 13 dates × 4 periods, 2,964 person-periods: **0 differences**.
  - No one has exactly FMS + Delegation yet (the D2C staff have no delegation tasks). That case is covered by a hand-worked test.

## 7. Open items after go-live
- **Emails:** put the Gmail App password into `SMTP_PASS` in the server's `.env` yourself (never in chat), then turn TEST MODE off in Settings.
- **Employees:** add Veena (ID-25) and Tabassum (ID-26) to Employees (they are scored from the EM master list but have no employee record). Sarika (ID-27) is switched off. Tushar (ID-51) is switched off but has checklist tasks.
- **Logins:** HR accounts (complete access) can be made now with `node cli.js user-add <username> hr "<Name>"`. The employee login (own tasks and score only) is not built yet.
- **Old dashboard:** retire it after the 2-week Old vs New check (scheduled checks 7 and 14 Dec), then remove the comparison view.
- **Own domain (optional):** e.g. `tasks.zvsteels.com`; see `server/deploy/hostinger/README.md`.
