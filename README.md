# ZV Task Hub — Delegation + PC Checklist

One web app for **Delegation** (one-time tasks) and the **PC Checklist** (recurring tasks), with automatic email reminders from **pc.zvsteels@gmail.com**, proof upload, exact completion dates, and data kept ready for scoring later (no scoring sheet is connected or changed).

**Live:** https://tasks.srv2190301.hstgr.cloud on the Hostinger VPS (sign-in required). See `server/deploy/hostinger/README.md` for how it runs and how to update it, and the status note at the top of `EM-SCORE-PLAN.md` and its section 7 for the EM Score status and the open items.

---

## 0. Own server version (VPS · Node.js + SQLite) — same app, same data, same formulas

The folder **`server/`** runs this exact app on your own cloud server. It is **not a rewrite**: the server loads the same code (`src/*.gs`) and shows the same pages (`src/*.html`). Every rule, date calculation and EM formula is therefore the tested one. Only the Google services underneath are replaced:

| Google version | Server version |
|---|---|
| Google Sheet (database) | **SQLite** file `server/data/zv-task-hub.sqlite`. One transaction per action, so a crash or power cut never leaves half a change |
| MailApp | **Gmail SMTP**: pc.zvsteels@gmail.com + a Gmail *App password* |
| Drive (proof files) | `server/data/files/`, each file behind a long random link |
| Triggers | Built-in timer: 1 AM nightly, reminders at the Settings hour (default 9 AM IST), mail queue + EM every 10 min. If the server was off, the missed run happens as soon as it is back |
| Reading the original EM dashboard / writing the live EM sheet | Google Sheets API with a *service account* (optional, see below). The original sheets are only read; writes to them are blocked twice |

**Checked:**
- **Parity test: 16/16.** Same data, same clock, same actions, run on the server and on the tested Google version. Every screen's data (2.2 MB) and the EM Score (Last Week / This Week / Month) came out byte for byte identical: after setup, after add / done / revise / nightly job, and after a restart from SQLite.
- **Server tests: 38/38.** Covered:
  - pages, the function whitelist, and blocking calls from other websites
  - proof upload and download
  - employee links, and an email through SMTP with the logo inline (TEST MODE respected)
  - 25 users saving at the same moment
  - power cut (hard kill), which kept everything and did not set up twice
  - a second server on the same database, which is refused
  - the password, oversized uploads, backup and restore
- The 370 checks of section 9 are unchanged.

**Data:** the first start on an empty database loads everything once: 61 people, 3,527 old Delegation tasks, 984 recurring checklist tasks from the 4 old checklist sheets with 11,946 checklist rows, 40 holidays and the EM tabs, the same as `setup` in section 3. Refresh the seed files right before go-live (section 2a).

### 0-A. Install on a VPS (Ubuntu 22.04/24.04, 1 GB RAM is enough)
1. Buy a small VPS, point a domain or subdomain (e.g. `tasks.zvsteels.com`) to its IP, and log in once with `ssh root@<ip>`.
2. On this PC, from the project folder:
   ```powershell
   .\server\deploy\upload-to-vps.ps1 root@<vps-ip>
   ```
3. On the VPS:
   ```
   bash /opt/zv-task-hub/server/deploy/install-ubuntu.sh tasks.zvsteels.com
   nano /opt/zv-task-hub/server/.env          # SMTP_PASS = Gmail App password; optional APP_PASSWORD
   systemctl start zv-task-hub
   certbot --nginx -d tasks.zvsteels.com      # free HTTPS
   ```
4. Open `https://tasks.zvsteels.com`. TEST MODE is ON, exactly as in the Google version; turn it off in ⚙ Settings only when you go live.

**Gmail App password** (you create it, never share it in chat): log in as pc.zvsteels@gmail.com → Google Account → Security → 2-Step Verification (turn on) → *App passwords* → create "ZV Task Hub" → paste the 16 letters into `SMTP_PASS`.

**Optional: Factory / ALCO / D2C / Hiring / Firing + live EM sheet.**
1. In Google Cloud, create a service account, enable the Sheets API, and download its JSON key.
2. Put the key on the server, e.g. `/opt/zv-task-hub/server/data/google-key.json`.
3. Set `GOOGLE_SERVICE_ACCOUNT_FILE` to that path in `.env`.
4. Share the original *EM Scoring Dashboard* with the service-account email as **Viewer** and your live EM sheet as **Editor**.

Without this, those columns show N/A with the reason on the EM page; everything else works. The live sheet gets the values only, without colours.

### 0-B. Daily running
| Task | Command (on the VPS) |
|---|---|
| Status / logs | `systemctl status zv-task-hub` · `journalctl -u zv-task-hub -f` · `server/data/logs/` |
| Restart after an update | upload again (step 2), then `cd /opt/zv-task-hub/server && npm install --omit=dev && systemctl restart zv-task-hub` |
| Counts + settings | `systemctl stop zv-task-hub && sudo -u zvtasks node cli.js status && systemctl start zv-task-hub` |
| Load the old Delegation data again | stop → `sudo -u zvtasks node cli.js reload-delegation` → start |
| Load the PC Checklist again (4 old sheets) | stop → `sudo -u zvtasks node cli.js reload-checklist` → start |
| Backup now / restore | stop → `node cli.js backup` / `node cli.js restore data/backups/<file>.sqlite` → start |

- **Backups:** a full copy every night after 2 AM in `server/data/backups/`, kept 60 days. They are also copied to `/var/backups/zv-task-hub/`.
- **Off-site copy:** also download one copy a week to another place, for example ⚙ → Database → *Open sheet*, which downloads the database.
- **Safety while maintaining:** the CLI refuses to work while the server runs, and only one server can use the database.

**Access:** with no `APP_PASSWORD` the app is open to anyone with the link, same as the Google version. On a public server, **set `APP_PASSWORD`** (username `admin`). Employee email links keep working without it.

---


## 1. Why Google Apps Script (and not a separate website)

| | Apps Script + Google Sheet (chosen) | Custom platform (React + server + DB) |
|---|---|---|
| Cost | **₹0** | Hosting + database + email service every month |
| Email from pc.zvsteels@gmail.com | Built in (MailApp) | Needs SMTP / Gmail API setup |
| Fits your scoring sheets | **Directly** (IMPORTRANGE, same columns) | Needs export or sync jobs |
| Maintenance | Paste code, deploy | Servers, updates, security patches |
| Limits | 100 email recipients/day (free Gmail), 6-min script runs | Practically none |

Your whole MIS (EM Scoring, Delegation Score, Checklist sheets) already runs on Google Sheets. Apps Script keeps everything connected for free. The one real limit is Gmail's 100 recipients per day. The system sends **one email per person** with all of that person's tasks listed. When a day ever needs more than the limit, the most important emails go first and the rest wait safely (section 3a).

---

## 2. What it does

### Delegation
- **Add Task:** pick the doer from a search box (email/phone filled in automatically), set the planned date with quick buttons (Tomorrow, +1 week, End of month…), and optionally add many tasks at once (one per line).
- **Follow Up:** cards for *Overdue*, *Due today* and *Due in the next 2 days*.
- **All Pending:** search by name or task, **Done / Revise**, and **⋯ → Details · Edit · Delete**, plus **Send reminders**. *Edit* corrects the text, the doer or the date. *Revise* postpones the task and keeps a "Week Shifted" record.
- **Completed:** completion date and time, on time or late (in days), proof link, who marked it, and Reopen.
- **Done** saves the click time as the completion date, calculates OnTime / DelayDays, optionally uploads a proof screenshot/PDF, and **removes the task from every pending list automatically**.
- **Revise** works the same as today: the old row becomes `Week Shifted`, a new `Pending` row gets the new date (RevisionNo + 1, linked to the original), and the employee is emailed.

### PC Checklist (different layout, same app)
- **Add Checklist:** Daily / Weekly / Fortnightly / Monthly / Quarterly / Yearly, weekday picker (e.g. *Mehtab · Data entry · every Monday*), day of month (or "last day"), start and end date, and a **live preview of the next 6 due dates**.
- **Today board:** one card per employee with a progress ring and tick-to-complete. Use the day arrows to move between days; overdue items from earlier days are carried over.
- **Schedules:** edit, pause/resume or delete. Future dates are recalculated and completed history is never touched.
- **Pending / History:** with on-time / late flags and proof links.
- **Working days:** Mon–Sat. Sunday plus the **Holidays** list are off. Daily tasks skip them; weekly/monthly tasks move to the **previous** working day (e.g. a Sunday due date → Saturday), exactly like the old checklist system. Adding or removing a holiday recalculates dates automatically.
- **Each due day** is stored as its own row with `Planned = due date 23:30` (same as the old sheet) and `Actual = done time`, so you get both "this week's result" and the full revision history.

### Employee link (no login)
Every email has an **"Open my tasks & mark done"** button. It opens a mobile-friendly page with only that employee's tasks, where they mark tasks done and attach proof (optional). The link is signed, so changing the ID in the URL doesn't show someone else's tasks. Tasks can be marked done both from the app and by the employee from this link.

### Emails (all sent from pc.zvsteels@gmail.com)
| When | What |
|---|---|
| Delegation task added / revised *(automail)* | "New task assigned" / "Planned date updated", within ~10 min |
| **2 days before the planned date**, 9 AM *(automail)* | "Gentle reminder: …" — **one email per person** with all of their tasks due in the next 2 days |
| Delegation **Send Reminders** (top) | **One email per ticked person** with all their ticked tasks (tick just one task to remind for one task) |
| PC Checklist **Send Reminders** (top) | **One email per ticked person** with all their ticked checklist tasks |

**Automail = Delegation only.** The **Automail ON/OFF** switch at the top right of Delegation controls the three automatic Delegation emails (new task, date revised, 2-day reminder). OFF → nothing goes automatically; reminders go only when someone clicks a Send Reminders / Send reminder button. Switching it back ON sends the reminders that are due right now (0–2 days before their date) straight away. **PC Checklist never sends automatic emails** — only its buttons do.

**Company logo in every email.** Every Delegation and PC Checklist email opens with the ZV Steels logo + the exact name **ZV Steels Pvt. Ltd.** (sender name: *ZV Steels Pvt. Ltd. · PC Team*). The logo was redrawn sharp (500 px, same blue Z, dark V and name) and is shown at ~116 px, so it stays crisp on phones and retina screens. It travels **inside** each email (inline image stored in `src/Logo.gs`) — no Drive file or web link, so it can never go missing or blur later. To change the logo: edit/run `python tools/make-logo.py` (writes `src/Logo.gs` + `tools/zv-logo.png`), then deploy.

Accuracy rules: all dates are calculated in IST calendar days. A reminder is **never sent twice** and is never sent for done, shifted or cancelled tasks. If the 9 AM run is ever missed, the reminder goes out the next morning (catch-up). Tasks added with ≤ 2 days left only get the assignment email, which already shows the due date.

---

## 3. Setup (about 15 minutes, done once)

> **Everything must be created while signed in as `pc.zvsteels@gmail.com`.** The account that owns the script is the account that sends the emails. Nobody needs to "give access" to send mail; it happens automatically when that account deploys the script.

### 3-A. The quick way: `clasp` (recommended — one command for every later update)

1. In Chrome, signed in as **pc.zvsteels@gmail.com**, open <https://script.google.com/home/usersettings> and turn **Google Apps Script API → ON**.
2. In PowerShell, in this folder:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\tools\deploy.ps1
   ```
   It installs `clasp` (Google's official tool), opens a browser to log in (**choose pc.zvsteels@gmail.com**), creates the sheet **"ZV Task Hub - Database"** in pc.zvsteels's Drive and uploads all code.
3. `clasp open` → select **`setup`** → **Run** → allow the permissions (Sheets, Drive, email, triggers).
4. Publish:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\tools\deploy.ps1 -Deploy
   ```
   It prints the **app link** (`…/exec`). Every later change: run the same `-Deploy` command — the link stays the same.
5. Continue with step 7 below (Settings + sample email).

If the setup day is after 3 Dec 2026, refresh the data first (section 2a).

The live EM sheet (section 4a) is already shared with pc.zvsteels@gmail.com as Editor, so it fills itself within 10 minutes of the first change (or at once with **Update sheet now**).

### 3-B. The manual way (copy–paste, no tools)

1. Open Chrome **signed in as pc.zvsteels@gmail.com** (use a separate Chrome profile).
2. Create a new Google Sheet named **"ZV Task Hub — Database"**.
3. **Extensions → Apps Script.** Delete the default `Code.gs` content.
4. Create these files (the **+** next to *Files*) and paste each one from the `src` folder:
   - Script files: `Code`, `Delegation`, `Checklist`, `Mailer`, `Employee`, `Scoring`, `SeedData`, `SeedHistory`, `SeedDelegation`, `Seed`, `Logo`
   - HTML files: `Index`, `Styles`, `App`, `EmployeePage`
   - **Project Settings → "Show appsscript.json"**, then paste `src/appsscript.json` (sets the timezone to Asia/Kolkata).
5. Select the function **`setup`** and click **Run**. Allow the permissions it asks for (Sheets, Drive for proofs, send email, triggers).
   It creates all tabs and installs the 3 automatic triggers.
6. **Deploy → New deployment → Web app**
   - Execute as: **Me (pc.zvsteels@gmail.com)**
   - Who has access: **Anyone** (the app opens without login, as decided — anyone with the link can use it, so share the link only inside the team)
   - Copy the **/exec** URL. This is the app link for the team. Open it once.
7. In the app: **⚙ → Settings** → set the **Reply-to email** (employees' replies go here), the **Test email** (your own inbox) and *Who can open proof files* → Save. Then **⚙ → Emails → choose a person → Send sample to test inbox**.
8. Nothing to import: `setup` already loaded all people, tasks and holidays on the first run (section 5). Add / edit / delete everything in the app from now on.

When you change code later, use **Deploy → Manage deployments → Edit → Version: New version**, so the link stays the same.

---

## 2a. Refresh the data right before go-live (2 minutes)

The old system keeps running until you switch. The project holds the real data **up to 3 Dec 2026**. If you set up on a later day, refresh it first so the new system starts with the newest history (otherwise the days in between are missing and the EM Score of those days would be wrong — `setup` warns you if the data is more than 1 day old):

1. **PC Checklist: the 4 old checklist sheets** (every row of their *Master* tab; the old "Checklist Data" copy is no longer used because its rows were mixed up). Open each sheet → **File → Download → Microsoft Excel (.xlsx)** (reading only — the old sheets are never changed):
   *Office -ZV Steels - Checklist v7*, *Factory Checklist Z.V STEEL*, *Alco office Checklist*, *Factory Checklist ALCO*.
2. In PowerShell, in this folder (same order):
   ```powershell
   python tools/extract-checklist.py office.xlsx factory.xlsx alco-office.xlsx alco-factory.xlsx checklist.json
   ```
   ```powershell
   node tools/refresh-checklist.js checklist.json
   ```
   It rebuilds `src/SeedData.gs` + `src/SeedHistory.gs` and `tools/Data-Check-Report.html`, and must print `problems: 0`. What it keeps exactly as in the old sheets:
   - every row up to today + 7 days and every done row: old Task ID, person, task, planned date **and time** (Office / Alco 11:30 PM, Factory 10:59 PM), done time;
   - Task IDs: Office as they are; Factory `F-<id>`, Alco Office `AO-<id>`, Alco Factory `AF-<id>` (the 4 sheets use the same numbers); new rows continue after the highest Office ID;
   - future dates: the old sheet's own dates, exactly (also Sundays the Factory sheet plans), until its last date; after that the task's rule continues;
   - people: Factory / Alco people get the EmpID of the original EM master (Alco Office people are separate, e.g. "Pavitra (Alco Office)").
   On 3 Dec 2026: 29,107 rows read · 984 recurring tasks (930 running) · 11,946 rows loaded (10,150 done) · 17,872 future dates checked, 0 different · row-by-row check 11,946 / 11,946 identical.
3. **Delegation** — open **"Delegation Sheet v7"** (the sheet behind the old Delegation app) → **File → Download → Microsoft Excel (.xlsx)**, then:
   ```powershell
   python tools/refresh-delegation.py "C:\Users\<you>\Downloads\Delegation Sheet v7.xlsx"
   ```
   It rebuilds `src/SeedDelegation.gs` and prints the counts per person (they must equal the old sheet: Pending / Completed / Week Shifted).
4. Then do the setup (section 3) on a **new, empty** database sheet.

**PC Checklist in a database already set up?** Deploy, then run **`reloadChecklistFromOldSystem`** (server: stop → `node cli.js reload-checklist` → start). It **removes every row of the Checklist and Recurring Tasks tabs** and the queued checklist emails, adds the missing Factory / Alco people and holidays, and loads the 4 old sheets again (no email is sent). Delegation, employees' emails / mobiles and settings are not touched. Running it twice gives the same result.

**EM Score:** Factory and Alco people still get their checklist numbers from the original EM Scoring Dashboard (counted once — their tasks in this app are not added on top). Office people are calculated here, as before.

**Database already set up?** Deploy, then in the Apps Script editor run **`reloadDelegationFromOldSystem`** (one click, no questions — read this first): it **removes every row of the Delegation tab** (old checklist copies, test tasks, all of it), removes queued Delegation emails, and loads the real tasks of the old Delegation app again. It also sets every mobile number exactly as in the old **Doer List** (e.g. "9820078069 / 9820222206" stays as it is) and adds people of the old history as inactive. Emails, the PC Checklist and settings are not touched.

### Good to know

**Search** (everywhere: Delegation, PC Checklist, Recurring Tasks, History, Employees, the doer picker): capital or small letters don't matter, extra spaces are ignored, and words can be in any order ("shah mehtab" = "MEHTAB SHAH"). A person is found by full name, short checklist name (e.g. "muffi" finds Muffaddal Lakdawala), email, mobile number or department.

**Send a reminder for ONE task** — use **Send Reminders** at the top and tick only that task (the rows have no separate reminder button any more). Every row shows in its Reminder column whether a reminder went: a green **✓** = sent (date · time), a red **✗** = not sent (with the reason or when it is planned), amber **⋯** = sending now.

**Change a person's email or mobile number** — in **Add New Task** or in **⋯ → Edit** of a task, pick the doer and simply type the new email / number in the two boxes. A blue box shows old → new; click **Save contact** (or just Submit / Save — it is saved first). It is stored in that person's profile, so every pending delegation task, checklist task, queued email and future reminder uses the new contact; completed history keeps the old one. Checks: the email must be valid, the mobile must be a 10-digit Indian number (`+91` / leading `0` are removed automatically), and if the email already belongs to someone else you get an orange warning (emails to a shared inbox go as one combined email; better give each person their own email). **Undo** puts the old values back before saving.

---

## 3a. Emails from pc.zvsteels@gmail.com — and TEST MODE

**How the emails go out from pc.zvsteels@gmail.com:** nothing extra to connect. Google sends every email from the account that **owns and deploys** the script.
1. Sign in to Chrome as **pc.zvsteels@gmail.com** and create the database sheet + script there (section 3).
2. The first time you run `setup`, Google asks *"Allow ZV Task Hub to send email as you, use Sheets and Drive"*. Click **Allow**. This one-time permission is the whole connection.
3. Deploy the web app with **Execute as: Me (pc.zvsteels@gmail.com)**. All reminders, new-task emails and checklist emails now come from that inbox. Replies go to the *Reply-to email* from Settings.
4. Limit: a free Gmail account can send **100 emails per day**. The system sends **one email per person per run**, whatever the number of tasks (10 people with 10 tasks each = **10 emails**, not 100).
   - **⚙ → Emails** shows tomorrow's expected count next to the limit.
   - If a day ever needs more than the limit, emails go in priority order: 2-day reminders → date revised → new tasks → follow-ups → checklist. The rest wait, marked *Daily limit — waiting*, and go automatically when the limit resets. Nothing is lost or sent twice.

**TEST MODE (ON by default) — nobody gets a real email while you test**
- After setup, **Test mode is ON**. Every email (reminders, new tasks, checklist) is delivered **only to the Test email** (default: pc.zvsteels@gmail.com). Its subject shows who it was meant for, e.g. `[TEST → Sachin Mishra <sachin.mishra@zvsteels.com>] Reminder: …`, and an orange banner inside says it was not sent to the employee.
- The app shows an orange **TEST MODE** bar at the top the whole time.
- In the task tables, emails sent in test mode show as **"✓ Sent … (test inbox)"**.
- **⚙ → Emails → Send sample to test inbox:** pick any person and see their exact email (real pending tasks, planned dates, today's checklist).
- **Going live:** ⚙ → Settings → untick *Test mode* → Save → confirm. From then on, employees receive their real emails.

**ONE email per person — with ALL of that person's tasks inside**
- Every run (morning reminders, Send Reminders, new tasks added in one go) groups the emails **by inbox**: a person with 10 due tasks gets **1 email** listing all 10, never 10 separate emails. A shared inbox also gets 1 email, with each task under its owner's name.
- **Several tasks:** subject *Gentle reminder: 5 pending tasks (2 overdue, 3 due today)* / *Task assignment: 3 new tasks*; on top a summary (**overdue · due today · upcoming**), then one clean list sorted by date — most urgent first — each with its date and a coloured status (overdue / due today / N days left), then **Open my tasks · mark as done**, "You also have N other pending tasks", and *Thank you for your cooperation and continued support. Warm regards, PC Team*.
- **Only one task:** the single-task layout below (subject names the task).

Single-task email:
- **Subject names the task and the date**, for example:
  - *Gentle reminder: "Bank Paper Report" is due tomorrow*
  - *New task assigned: "…" — planned 05 Dec 2026*
  - *Planned date updated: "…" — now 05 Jan 2027*
  - *Checklist task due today: "…" (02 Dec 2026)*
  - *Follow-up: "…" — pending since 28 Nov 2026*
- **Body:** *Dear <full name>*, a respectful line ("This is a gentle reminder… We request you to kindly complete it…"), and one card with the **task**, **planned date**, **status** (days left / overdue), the assigned date or frequency, and for a revision the old date and reason. Then a **Mark as done** button (their personal page, with optional proof upload), a short line "You have N other pending tasks", and *With regards, PC Team*.

**Safety checks before EVERY email** (nobody can get a wrong email). Right before sending, the system re-reads the live data and sends only if all of these are true:
1. The person exists and is **active**.
2. The person's **current** email is valid. If you corrected it after the email was queued, the corrected address is used.
4. The task **still belongs to this person**. A re-assigned task never reaches the old person.
5. The task is **still pending**. Done, shifted or cancelled → not sent.
6. A 2-day reminder is **still in its window**. If the date was changed, it is re-planned for the new date.
7. A checklist reminder is for an item that is **still pending**.
- The email text is built from the **live task**, never from an old copy.
- Emails that fail check 2 are **On hold** and listed in ⚙ → Emails with the reason. They go out **automatically** as soon as you fix the email (Edit).
- Emails that are no longer needed are marked **Not sent**, with the reason.

**Shared inboxes → ONE combined email.** When several people use the same inbox, everything due for them in one send goes as **one email**: *Dear Rashida and Riyaz Shaikh*, a polite request, then a **"For <name>"** section per person with each task, its planned/due date and a coloured status (due today / 2 days left / overdue), and a personal *open my tasks / mark as done* button. Subject: *Gentle reminder: 8 tasks for Rashida and Riyaz Shaikh*. Nothing is held. Shared inboxes in the data today (best: give each person their own email):
- Rashida ↔ Riyaz Shaikh (shaikh.riyaz@zvsteels.com)
- Gauri ↔ ZRL Sir (pc.zvsteels@gmail.com)
- Raju ↔ Saransh Gupta ↔ Mehtab Shah (mis@zvsteels.com)
- Vijay Patil ↔ Saroj Choudhary (saroj@zvsteels.com)

To give someone their own address: ⚙ → Employees → Edit (or type it in Add Task / Edit Task).

**Reminder status in the app.** Every row (Delegation and PC Checklist) has a **Reminder** column with a sign: green **✓** = reminder sent, red **✗** = not sent, amber **⋯** = sending, grey — = finished task without a reminder. Next to it: ✓ *Sent* (date · time), 🕘 *Scheduled* (date · 9:00), *Today / Tomorrow* (9:00 run), *Sending*, ⚠ *On hold* (with the reason), *Automail off* (use Send Reminders), ✗ *Failed*, or *Not sent* (with the reason). PC Checklist rows show ✗ *Not sent* until a reminder is sent.
- Under it: the new-task email status.
- The **Email ID** column shows a red note when an email is shared or missing.
- The checklist table has the same Reminder column.
- Employees shows **Email check** (OK / Shared inbox · combined email / Missing / Not valid) and each person's **last email**.

---

## 4. EM Score — exactly like the original EM Scoring Dashboard

A new **EM Score** module (purple pill at the top) and **5 tabs inside this database** (the 4 below + `EM Corrections`; updated within 10 minutes of a change, every night at 1 AM and with **Update sheet now**). The original **EM Scoring Dashboard** is only **read** — never changed.

| Tab | What |
|---|---|
| `EM Score (Last Week)` | previous Monday – Sunday — **the official weekly score, the same numbers as the original "Dashboard (weekly)"** |
| `EM Score (This Week)` | Monday – today, live (same columns) |
| `EM Score (This Month)` | 1st – today, live |
| `EM Score Detail` | per person, per system, per period (counts behind every number) |

**Columns (same design as before):** **EmpID · Name · Location · Final Score · Number of Tasks Assigned · Number of Tasks Completed · Work Completion · Work Done On Time · Delegation · PC Checklist** — grouped by location in Master-doer order. *PC Checklist* = Average (FMS) 80% (checklist + D2C / Hiring / Firing where the person has them), *Delegation* = Average (Delegation) 20%, *Tasks Completed* = done on time, Work Completion / On Time = the checklist (D2C people: their D2C FMS). Every system separately (D2C, Hiring, Firing, Delegation counts) is in the person popup, in `EM Score Detail` and in the Excel *Per system* sheet.

**Formula — the same as the original** (automatic test: for week 23–29 Nov our Last Week = the original *Dashboard (weekly)* for **all 49 people, all 15 columns**, and the summary row 23 · 7 · 1185 · 908):
- **Work Completion** = ROUND(done ÷ planned × 100 − 100, 2) · **Work Done On Time** = ROUND(done by the planned date **and time** (23:30) ÷ done × 100 − 100, 2); nothing done → N/A.
- **Average (FMS) (80%)** = (sum of Work Completion + On Time of every FMS the person has: Checklist, D2C, Hiring, Firing) ÷ 2.
- **Average (Delegation) (20%)** = (Delegation Work Completion + On Time) ÷ 2 — calculated like the checklist (WC / WOT), from the delegation tasks in this app.
- **Final Score** = FMS × 80% + Delegation × 20%; only one of them → that one; location *Delegation* → Delegation only; *AI Automation* / *Delegation* have no FMS. **0 = best, −100 = worst.**
- **Number of Tasks Completed** = done **on time** (like the original). Status: **✓** all on time · **!** some late / not done · **✗** none on time · *No Tasks*.
- **Last week** = planned Monday 00:00 … before **Sunday** 00:00, done before Sunday 00:00 — exactly the original rule (Sunday is not counted). This / month: up to today; a task due today counts once it is done.
- Delegation tasks loaded from the **old Delegation app** count only when their planned date is **on or after the import day** (the old app never recorded *when* a task was done, so older tasks can't be scored fairly — they show "Completed on: not recorded"). An old task that is still pending and is done here, with a planned date on/after the import day, is scored normally. Cancelled tasks are not scored; revised tasks count on their new date.

**Where the numbers come from**
- **Office PC Checklist + Delegation** → this app (every task, live).
- **Factory / ALCO Office / ALCO Factory checklists, D2C FMS, Hiring & Induction, Firing FMS** run in other sheets. The app **reads** their numbers from the original *Dashboard (weekly)* (by EmpID) — **Last Week only**, because those sheets calculate only the previous week. Each source is used only when its own week (D2C / Hiring / Firing cell H1, Factory B1, ALCO E1) is the same last week; a source that has not recalculated yet is shown on the EM page as *"not updated there yet"* (N/A instead of a wrong number) and fills in by itself (checked every 10 minutes until it is up to date, then hourly; **Update sheet now** reads at once).
- **Needed once:** the original EM Scoring Dashboard must be shared with **pc.zvsteels@gmail.com as Viewer** — otherwise the EM page says so and those columns stay N/A (Office numbers are unaffected).
- The live sheet can never be the original dashboard (Settings refuses it, and the writer checks again).

**Last Week vs This Week, in short:** *Last Week* = the finished week, the same score as the original (also Factory / D2C / ALCO / Hiring / Firing); it does not change after the week except through a correction. *This Week* = the same columns, live Monday → today for Office checklist + Delegation (the other systems show N/A there). Every Monday *This Week* becomes *Last Week*.

In the app: period tabs, search, "With a score / All employees", colour-coded scores, ✓ / ! / ✗, and a click on a person opens every system and their late / not-done task list.

**Download Excel** (button on every EM page) saves a real `.xlsx` of the period on screen, e.g. *ZV EM Score - Last Week (2026-11-23 to 2026-11-29).xlsx*, with 4 sheets: **EM Score** (the same 10 columns, grouped by location), **Per system** (counts + every system), **Tasks** (every task of this app behind the score: planned date, done date, On time / Late (n d) / Late (after 23:30) / Not done) and **Corrections**. It is made in the browser from the numbers on screen, so it works even if the live sheet is down, and opens in Excel, Google Sheets and WPS.

### 4a. LIVE EM sheet in Drive (mis@zvsteels.com)

**"ZV EM Scoring — LIVE"** — <https://docs.google.com/spreadsheets/d/1DkdJAPeB4QEw6gQg5pF2L78otaD4KlO0-vizzTPTQks/edit> — owned by mis@zvsteels.com, shared with pc.zvsteels@gmail.com as **Editor**. The app writes the same numbers there:

| Tab | What |
|---|---|
| `EM Score (Last Week)` / `(This Week)` / `(This Month)` | the 10 columns, grouped by location; a **purple EmpID cell** = this row has a manual correction |
| `EM Score Detail` | per person, per system, per period |
| `EM Corrections` | every manual correction: who, system, date, change, reason, when |
| `How the score works` | the formula in plain words |

**When it updates:** within **10 minutes** of any change (task done / added / edited / deleted / restored, checklist edit …), every night at 1 AM, at once after an **EM edit**, and with **Update sheet now**. If the sheet can't be opened (not shared, deleted) the app keeps working, the database tabs are still written, and the error is shown on the EM page. Change or switch off the link in **⚙ → Settings → Live EM Score sheet**. If something is wrong the EM page says exactly what (sheet deleted / not shared with pc.zvsteels / a protected tab / the database's own ID typed by mistake). Two updates never run at the same time; a busy update is simply finished by the next 10-minute run.

**Using your own sheet in mis@ Drive later:** create an empty Google Sheet in mis@zvsteels.com's Drive → **Share** → pc.zvsteels@gmail.com → **Editor** → copy its link → app **⚙ → Settings → Live EM Score sheet** → paste → **Save**. The app checks access at once and fills all 6 tabs; from then on it always has the latest numbers. (Those tabs are rewritten each time — keep your own notes in other tabs.) Don't type in the live sheet — it is overwritten; corrections go through the app (below).

### 4b. Editing an EM row (correction with a reason)

Every row has ✏️ (also **Edit counts** in the person's popup). Type the **correct totals** — Assigned / Completed / On time, per system — plus a **reason**. The preview shows the new score before saving. It is saved as a **correction** (the tasks themselves are not changed), dated inside the period (default: its first day), so it also counts in any other period that contains that date (e.g. a correction dated 1 Dec also shows in *This Month*). Everyone's averages and the live sheet re-calculate at once. **Undo** removes a correction. Rules: whole numbers, Completed ≤ Assigned, On time ≤ Completed, reason required. For Factory / ALCO people the correction is added on top of the counts read from the original; D2C numbers are corrected in the D2C sheet itself. Better for a single wrong task: Edit that task (its date / done date / doer) — the score follows automatically.

---

## 5. All data is loaded ONCE — real data, no sheet connection

The data was copied (refreshed **3 Dec 2026**) from the **real "Checklist Data" sheet** — the same data the old *PC CHECKLIST* report shows (21,788 rows) — plus mobile numbers from the old Doer List. It is stored inside the project (`SeedData.gs`, `SeedHistory.gs`). The **first time `setup` runs**, it loads everything; after that there is **no connection to any sheet**.

| Loaded into | What | Count |
|---|---|---|
| **Employees** (one list for Delegation **and** PC Checklist) | Full name (shown in Delegation, e.g. *Muffaddal Lakdawala*), short name (shown in PC Checklist, e.g. *Muffi*), email, mobile, department, active. Taken from the checklist Doer List + the old Delegation app's Doer List (full names, missing mobiles, and 14 delegation-only people such as Zameer Sir, Vijay Patil, Namdev Lokhande) | 43 people |
| **PC Checklist → Recurring Tasks** | Every running task with its exact repeat pattern | 313 running (+48 that had already ended, kept for history) |
| **PC Checklist → history** | Every real past row with its real Planned and Actual time; not-done rows stay pending, like the old report | 6,881 rows (6,202 done) |
| **Delegation** | The **real tasks of the old Delegation app** ("Delegation Sheet v7" → Master, read 3 Dec 2026): every row with its old Task ID and status. Old revisions (old row *Week Shifted* + new row) are linked again (Revised n×). Old names joined to one person: *Abdul R / Abdul Rehman* → Abdul, *Zaid Nedariya / Zaid Nedariya (ZRL)* → Zaid, *ZRL* → ZRL Sir. 8 people who appear only in the old history (e.g. Santosh Ghadge, Virat Pawar) are added as **inactive** (no email, no score). Every old cell is kept as it was: the Name cell with its number, First Date, Revision 1, Revision 2, Latest Revision (= planned date), Total Revisions — hover a task to see them. Mobile numbers = old Doer List exactly. One broken duplicate row (var235t, no status) is skipped | 3,527 tasks: 109 pending · 1,271 completed · 2,147 week shifted |
| **Holidays** | Holiday list | 9 dates |

**How accuracy was checked** (automated test against the real sheet):
- **Today (3 Dec):** 63 checklist tasks, 2 already done — exactly the same as the old data.
- **Pending up to today:** 679 — the same as the old data.
- **Future dates, from today until the old system's last date (Aug 2027):**
  - **292 / 306 running tasks have exactly the same dates** as the old system.
  - The other 14 differ only where the old date fell on a **Sunday** (e.g. "Income tax returns filing" on Sun 31 Oct 2027). These are moved to the **Saturday before**, which is the rule the old system itself used for every other task.
- **Delegation:** all 313 tasks are on the real next due date.
- **How the rules were found:** for every task, every possible pattern was tested against its real dates (weekday, day of month, 1st/2nd… weekday, quarter, year), using the same engine the app runs.
  - Where the old system had irregular dates, the old dates are copied **1:1** until Aug 2027, and the rule continues after that.
  - Tasks with more than one day (e.g. "ZRL weekly report" on the 3rd, 9th, 16th and 23rd) became separate rules.
- **Sunday / holiday rule:** a due date on a Sunday or holiday moves to the **previous** working day, exactly like the old system.

**See it yourself:** open **`tools/Data-Check-Report.html`**. It lists every task with the old system's next dates next to the new system's next dates, the Delegation planned date, ✓ / note, and a search box.

**Please check in the app (one time):**
- 2 tasks with old codes *E1st / E4th* ("Review Max Level IMS", "Weekly Old stock list") are marked **"Please check"** in *Recurring Tasks*.
- **Shared emails:** see section 3a — a shared inbox gets one combined email that lists each person's tasks under their own name.
- **No mobile number** for Rashida, Samrin Shaikh, Bhagyashri, Sarika and ZRL Sir (neither old list has one). Add them in ⚙ → Employees. Dhiraj Gaud's number was taken from the old Delegation app.
- **Two lists disagree** for Mangesh (9967467901 vs 9820078069), Novena (9987968102 vs 8291446963), Hiten's email (hiten.zvsteels@gmail.com vs admin@zvsteels.com) and Riyaz Shaikh's email (shaikh.riyaz@ vs riyaz.s@). The checklist Doer List values were kept; change them in ⚙ → Employees if needed.
- "Zaid Nedariya (ZRL)" and "Zaid Nedariya (RKL)" in the old Delegation app are the same person (same email and number). They are loaded as one person: *Zaid Nedariya (ZRL)*.

**Details**
- No emails are sent on the setup day; the normal morning reminders start the next day.
- Editing a recurring task's **repeat rule** in the app switches it from the copied old dates to the new rule. Editing only the text or the person keeps the dates.
- Start completely fresh again: run `resetAndReseed_DANGER` in the Apps Script editor.
- No delegation copies wanted: set `SEED_COPY_TO_DELEGATION = false` in `Seed.gs` **before** the first setup.

---

## 6. Database tabs (inside the sheet)

| Tab | Content |
|---|---|
| `Employees` | one shared list for both modules (ID, name, email, phone, department, active) |
| `Delegation` | every delegation task incl. completion time, on time, delay, proof, revision chain |
| `Master` | **auto** view of delegation in the old layout, for later scoring (do not edit; not connected to anything) |
| `ChecklistSchedules` | recurring rules |
| `Checklist` | one row per due day (generated 7 days ahead every night at 1 AM) |
| `Holidays` | dates off (Sundays are automatic) |
| `EmailQueue` | every email with status Sent / Skipped / Failed (auto-cleaned after 90 days) |
| `ActivityLog` | who did what and when |

Don't reorder or delete columns. Edit data through the app, not directly in the sheet.

---

## 6a. Edit · Delete · Restore — in every section

| Section | Edit | Delete | Restore |
|---|---|---|---|
| Delegation – Follow Up / All Pending | ✏️ text, doer, date | 🗑 | Completed → **Deleted** |
| Delegation – Completed | ✏️ planned date, **done date**, doer (on time / late is re-calculated) | 🗑 | Completed → **Deleted** |
| PC Checklist – list | ✏️ this date only: date, doer, task, done date · **tick boxes → Delete selected** | 🗑 | History → **Deleted** |
| PC Checklist – History (done / not done) | ✏️ | 🗑 | History → **Deleted** |
| Recurring Tasks | Edit (all future dates) · Pause | 🗑 | **Deleted** → Restore |
| Employees | Edit | 🗑 = set inactive (history kept) | Edit → Active |

- **Delete never erases**: the row becomes *Cancelled* with the time and reason and leaves every list and the EM Score; **Restore** brings back exactly the previous status (Pending / Completed / Not done).
- **A reason is required** whenever the change touches the EM Score: anything completed / not done, or anything already due. Future pending items can be deleted or moved without a reason. The reason is saved in Remarks and in the Log.
- Moving one checklist date keeps a note "moved from …"; the recurring rule will **not** re-create the old date, and won't put two entries on one day (blocked with a clear message — also on Restore).
- Worst cases blocked: deleting / editing a deleted item, a done date in the future, a pending date in the past, giving a task to an inactive person, restoring a pending task of someone who left, more than 500 / 2000 at once, one bad item in a batch (then nothing is changed).

## 6b. Send Reminders — tick who gets one

**Send Reminders** (Delegation: every pending task; PC Checklist: the current filter) first opens a list of **every person with a tick box**. Untick people who should **not** get a reminder; click a name to see their tasks and untick single tasks. Search, *Tick all / Untick all*, and the count of people / tasks / emails left today are shown. Only the ticked tasks are emailed (shared inboxes still get one combined email).

- **Toggle at the top: *Due tasks only* / *All tasks*.** *Due tasks only* (the default) = overdue + due today. *All tasks* = those plus every other pending task (upcoming dates too). Each button shows its task count; switching re-ticks the list for that choice.
- **Already reminded = shown, not hidden.** A task whose reminder really went (a TEST MODE copy does not count) shows a green **✓ reminded <date · time>** tag; the person shows **✓ reminder sent … · n of m tasks today**.
- **People already reminded today get their own heading** at the bottom: *Already reminded today — tick only if they really need one more email*.
- **Skip tasks already reminded today** (on by default) unticks only those tasks — the person still gets their other, not-yet-reminded tasks. It is only a suggestion: untick the switch, or tick the person/task yourself, and they get one more email. The summary warns in amber how many ticked tasks were already reminded today.

## 6c. Data health (⚙ → Data health)

The messy-data problems that cause wrong reminders or a wrong EM Score, each with a fix button: the **same task given twice**, pending tasks / recurring tasks of **people who are inactive**, checklist items **still pending more than 3 days after their date**, delegation tasks **overdue by more than 30 days**, active people **without a valid email**, recurring tasks marked **"Please check"**. Every fix uses the same Edit / Delete (with reason, restorable).

## 7. Automatic jobs (installed by `setup`)
- **1 AM:** create checklist dates for the next 7 days and update the 4 EM Score tabs.
- **9 AM** (changeable in Settings): 2-day Delegation reminders — only while Delegation **Automail is ON**. (No automatic PC Checklist emails.)
- **Every 10 min:** send queued "new task" emails, and — only if something changed — rewrite the EM Score tabs and the live EM sheet.

Menu **⚙️ Task Hub** in the sheet: run any job by hand, show the app link.

## 8. Security
- **No login (as decided):** anyone with the app link can view, add and mark tasks done, and there is no personal profile. Share the link only inside the team. A PIN can be added back later in one place (`requireAdmin_` in Code.gs).
- Employee links are HMAC-signed per employee and only allow viewing and completing their own tasks.
- Proof files stay private in a Drive folder of pc.zvsteels@gmail.com, shared only with the emails you list.
- All text is escaped in the UI and emails; formula injection into the sheet is blocked.

## 9. Verified before delivery
- 23 unit tests on the date and frequency engine (IST day boundaries, Sunday/holiday shifts, 31st → short months, fortnightly, quarterly, yearly, start/end dates).
- 36-step end-to-end simulation: add (single + bulk) → batched email → 2-day reminder → no duplicate on re-run → catch-up after a missed day → late and on-time completion → employee link security → revise chain → holiday add/remove recalculation → checklist reminders → pause.
- Data-load test against the **real** Checklist Data (see section 5): today's list, the pending count, all future dates until Aug 2027 and all 313 delegation dates match the old system; Delegation **Edit** (text / doer / date; past date blocked; reminder recalculated); the next morning's emails only for that day's checklist and 2-day reminders.
- UI in the style of the old apps: Delegation in blue Material style (Add New Task · Follow Up · All Pending Tasks with DONE / REVISE), PC Checklist in the orange report style (Name / Department / Date filters). The top Delegation | PC Checklist switch stays. Checked in the browser on desktop and phone width.
- **QA suite — "right email to the right person, always" (39 checks on the real data):**
  - every email of a real morning run is checked by its **content**: the inbox belongs to exactly one person, "Dear …" is that person, the task is theirs, and no one else's task is in it;
  - shared inboxes get one combined email naming every person (never someone else's task without their name);
  - a wrong email that is fixed sends to the new address only;
  - a re-assigned task never reaches the old person;
  - an email changed after queueing → the current address is used;
  - done / cancelled / inactive → not sent;
  - no duplicates (morning run twice, follow-up twice);
  - daily limit: priority order, nothing lost;
  - Delegation automail OFF → no new-task / revise / 2-day emails, row button still works; ON → due reminders go at once, no duplicates;
  - PC Checklist: no automatic email; **Send Reminders** sends one per pending item, shared inbox combined;
- **EM Score tests (49 checks):** hand-calculated cases (after 23:30 = late, Sunday not counted, done after the week ≠ completed, due today, Initial data excluded, rounding like the original, FMS 80 / Delegation 20, ✓ / ! / ✗, N/A), Factory / D2C / ALCO / Hiring from the original incl. a source that is not updated yet, corrections on top of them, the 10-column sheet, the original never written, the 10-minute job noticing new numbers in the original, no access → clear reason.
  - Gmail error → Failed → retry once;
  - date changed → old reminder skipped and re-planned for the new date;
  - revise email shows the old date, the new date and the reason;
  - HTML / script injection is escaped;
  - IST midnight boundary (23:59 vs 00:01);
  - checklist emails only on the due day, and none for items already done;
  - test mode delivers only to the test inbox.
- **Edit / delete / EM correction tests (76 checks):** delete + restore in both systems (reason rules, previous status back exactly, EM back to the same numbers, inactive doer, limits, all-or-nothing batches, duplicate ids), completed-task edits (late / on time re-calculated, time of day kept), checklist move (no re-created old date, no duplicates, also on Restore), recurring delete + restore, EM corrections (validation, exact totals even after tasks were deleted, period overlap, undo), the 10-minute sync only when something changed, the live sheet (not shared → app keeps working + error shown; shared → all 6 tabs, same numbers as the app), the live-sheet link in Settings (full link → ID, wrong / not shared → clear message, empty → off), old sheets upgraded with the new columns, and Send Reminders emailing only the ticked tasks.
- **Failure-scenario tests (19 checks):** Last Week = the original *Dashboard (weekly)* for all 49 people × 15 columns + summary row; the sheet write reads the data once; two updates at the same time (busy → finished by the next run, nothing lost); live sheet deleted / not shared / protected / own ID → a clear reason while the database tabs are still written; live sheet fixed → error gone and the same numbers as the app; data older than the setup day is detected; blank dates / unknown people never break the score.
- **Latest-data test (3 Dec):** every row of the 4 old checklist sheets up to today + 7 days and every done row is in the app with the same Task ID, task, planned date + time and done time (11,946 / 11,946); all 17,872 future dates are identical; reloading twice gives the same result.
- **Excel download:** the file opens in Microsoft Excel (4 sheets, numbers as numbers, special characters safe).
- In total **10 suites · 370 checks, all passing**; every screen was also clicked through in a browser copy of the app (removed from the project afterwards).
- **Server version (section 0):** parity 16/16 (byte-identical to the tested code), server tests 38/38.
- **Not yet tested on a real Google account.** Do steps 3.5–3.7 and the sample email first.

## 10. Waiting on Sir
- The **scoring formula and weightage** (the current sheet uses Delegation: Pending −10, Completed +10, score = −100·(|Red| + 0.5·Yellow)/total). The data needed for any rule (on time, delay days, revisions, proof) is already being captured.
