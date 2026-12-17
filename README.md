# Argent Intake

Local-first client intake and case management for a Medicare insurance agency.
Runs entirely on your own Windows computer, with no cloud. Built
on the same architecture as [MeridianDesk](https://github.com/Dotsong/meridian-).

**Features**

- **Intake forms**: a client intake (Medicare status, coverage, reason, doctors,
  prescriptions, special-needs screening, Scope of Appointment, permission to
  contact, TPMO disclaimer), a referral form and an existing-client service form.
  Clients can fill them in on a tablet or phone on your office Wi-Fi.
- **Intake inbox**: review submissions, then accept one with one click. That creates a
  client record and a case with starter tasks for the case type (new to Medicare,
  plan change, annual review, Medigap, Part D, service).
- **Import**: turn an email, text, voicemail transcript, referral letter, typed or
  **scanned PDF**, or a photo of a paper form into a pre-filled intake. Parsing and
  OCR run in the browser on this computer. Nothing is sent anywhere.
- **Cases**: a pipeline board (New → Contacted → Appointment set → Application
  submitted → Enrolled, or Closed / lost) with tasks, an activity log for calls,
  meetings, emails and notes, and an appointment with its Scope of Appointment status.
  **Close case** records the result (enrolled, resolved / no change, or lost), the date
  and an outcome note, and can cancel the case's upcoming appointments. **Reopen** puts
  it back in the pipeline.
- **Needs analysis & recommendation** (licensed agents only): the client's needs
  (pre-filled from the intake), a review of current coverage, a side-by-side table of
  the plans compared (premium, yearly drug cost, estimated yearly cost, MOOP, doctors,
  stars), the plan recommended and why, and the client's decision. Compliance checks
  list applications with no recommendation on file.
- **Commissions**: expected and received payments per plan and plan year, filled in
  automatically from your commission rates when you record an application (flat
  amounts for MA / PDP / SNPs, a percentage of premium for Medigap and ancillary).
  Shows outstanding and short payments, possible chargebacks (plans that ended within
  3 months) and active plans with no commission recorded. CSV export.
- **Today's clients**: the day's appointments with each client's case, Scope of
  Appointment status, compliance flags (permission to contact, POA, interpreter,
  dementia...) and one-click Start, Complete, Log call and Open case.
- **Logins, roles and activity log** (optional, from Settings): each person gets a PIN;
  roles are Owner / principal, Licensed agent and Assistant (unlicensed). Assistants
  can schedule, take intakes and log service work, but can't see recommendations or
  commissions or record applications. The screen locks after a few idle minutes; five
  wrong PINs lock the name for a while. The activity log records sign-ins, every
  change and every time a client record is opened.
- **Encrypted backups**: download the whole database locked with a password
  (AES-256-GCM, `.aibackup`), and restore it on this or another computer.
- **Medicare rules engine** (`static/medicare.js`):
  - Enrollment windows for each client: IEP (including the born-on-the-1st rule
    and Part B start dates), GEP, Medigap open enrollment, AEP, MA-OEP, and special
    enrollment periods (loss of employer coverage with the 8-month Part B SEP,
    moves, Medicaid / Extra Help, institutional, C-SNP, 5-star).
  - Compliance flags, such as no permission to contact, referrals without consent,
    POA, dementia, duals, ESRD, interpreter needed and employer coverage ending soon.
  - The Scope of Appointment 48-hour check.
  - Medicare Beneficiary Identifier (MBI) format validation and masking.
- **Schedule** (the same system as MeridianDesk): day, week and month calendar, a timeline,
  a list and day, month and 3-month summaries. Drag clients from the side panel onto the
  calendar, drag appointments between times and days, resize them, or drag them back onto
  the **To schedule** list, where newly accepted cases wait to be booked (drop one on a day in
  the month view to book it at the first free time). Each booking can
  be undone. Sales appointments show their **Scope of Appointment** status (✓, under
  48 hours, or missing), and a case's appointment field follows the calendar.
  Appointment types: consultation, plan review, enrollment, annual review, follow-up call,
  service call, seminar, meeting and blocked time. Office hours, slot size, open days,
  locations and default lengths are in Schedule settings.
- **Book of business**: every plan your clients hold or applied for, with CSV export.
- **Compliance** (three tabs):
  - *Checks*: missing or late SOAs, unrecorded calls or calls without the TPMO
    disclaimer, recorded calls with no recording saved, prospects without permission
    to contact or whose permission has run out (12 months), applications with no
    election period or no recorded recommendation, invalid MBIs, plus anything due in
    licensing and the HIPAA binder.
  - *Licensing & certifications*: state licenses, carrier appointments, yearly AHIP
    and carrier certifications and E&O per agent, a "ready to sell" table by carrier
    and state, expiry warnings, and a warning in "Record application" when the agent
    isn't licensed, appointed or certified for that carrier, state and plan year.
  - *HIPAA binder*: the yearly checklist (risk assessment, policies, encryption,
    backups, access review...), business associate agreements, staff training records,
    and an incident log that works out the breach-notification deadlines.
- **Outreach** (four tabs):
  - *Annual review (AEP)*: builds the year's review list from every client with an
    active MA / Part D / SNP plan; track letter sent, contacted, review booked, changed
    or kept; print mail-merge letters (with the TPMO disclaimer) or export a mailing list;
    "Start review" opens an annual-review case and puts it on the To schedule list.
  - *Birthday rule*: Medigap clients in birthday / anniversary-rule states (17 states,
    editable table) with their next window and what they can switch to.
  - *Messages*: email, text and letter templates with merge fields. Marketing templates
    add the TPMO disclaimer and warn when there's no permission to contact. Every
    message sent is logged on the client.
  - *Lead sources*: leads, appointments, enrollments, commissions and marketing spend
    by source, with cost per lead and per enrollment. The intake form asks "How did you
    hear about us?".
- **Documents**: store signed SOAs, POA papers, confirmations, creditable coverage
  letters and call recordings on the client or case (up to 40 MB each). Files are kept
  inside the database, so every backup includes them, and each one has a keep-until
  date (10 years by default) that blocks early deletion. Calls also take a recording
  link or ID.
- **CMS plan data**: import CMS's yearly Landscape files (MA and PDP) for your states,
  then pick plans straight into a recommendation's comparison table.
- **Outlook / Microsoft 365 calendar sync** (optional): two-way sync with Microsoft 365
  or Outlook.com through Microsoft Graph (see below). Other Outlook events show on the
  schedule as busy time. Or download the schedule as an .ics calendar file.
- **Dashboard**: enrollment-season banner, pipeline, intakes per week, upcoming
  appointments with SOA status, clients turning 65, tasks due and pending applications.
- Light and dark themes, daily automatic backups and a JSON export.

## Outlook calendar sync

Settings → *Outlook / Microsoft 365 calendar*. One-time setup (about 10 minutes):

1. Sign in at [entra.microsoft.com](https://entra.microsoft.com) with the account whose calendar you use
   (Outlook.com accounts work too).
2. App registrations → New registration: name *Argent Intake*, account type *Accounts in any
   organizational directory and personal Microsoft accounts*, no redirect URI.
3. Authentication → *Allow public client flows*: **Yes**.
4. API permissions → Microsoft Graph → Delegated → **Calendars.ReadWrite** (User.Read is already there).
5. Paste the Application (client) ID into Argent Intake and click **Connect**: you get a code to enter at
   microsoft.com/devicelogin. No password is typed into Argent Intake.

After that it syncs every 5 minutes and shortly after any change. Appointments booked here appear in
Outlook; moving or deleting them in Outlook updates them here; if one changed in both places, this app's
version wins. Event titles can show initials, the appointment type only, or full names (use full names only
with a Microsoft 365 business account covered by Microsoft's BAA). The sync code is in `outlook_sync.py`
(standard library only).

## Run

Requires Python 3.10+ (standard library only).

```
python server.py          # opens http://127.0.0.1:8770
python server.py --lan    # also serve the intake form to tablets/phones on your network
```

On Windows, double-click `Start Argent Intake.bat`. To build a standalone
`ArgentIntake.exe`, double-click `Build Argent Intake exe.bat`.

Data is stored in `data/argentintake.db` (git-ignored). See `README.txt` for the user guide.

## Online demo (Vercel)

`web/` is a standalone, static demo of the whole app that any static host can serve.
A service worker (`web_src/sw.js`) answers the app's `/api/` requests inside the
visitor's browser using SQLite compiled to WebAssembly ([sql.js](https://github.com/sql-js/sql.js),
MIT licence). It starts from a database of fictional example clients
(`tools/example_cases.py`), and every date is moved so the examples line up with the
visitor's today. Each visitor's changes stay in their own browser and can be cleared
with **Reset demo**. Intake forms, import with OCR and the Medicare rules all work offline in the browser.

**Deploy:** in Vercel, choose *Add New → Project*, import `Dotsong/argentintake` and keep
the defaults. `vercel.json` serves the `web/` folder with no build step, and
`.vercelignore` uploads only that folder.

**After changing the app:** run `python build_web.py` (needs Node.js), then commit `web/`.

The demo is a showcase only. Don't use a hosted copy for real client records:
there are no logins, and the data lives in the visitor's browser.

## What it shares with MeridianDesk

| MeridianDesk | Argent Intake |
|---|---|
| `server.py`: stdlib HTTP server, SQLite, `WRITABLE` column whitelist, generic CRUD | Same, with clients, cases, tasks, activities, intakes and policies |
| LAN mode: other devices can only reach `/intake` and `POST /api/public/intake` | Same |
| Host-header and JSON-only checks against DNS rebinding and CSRF | Same |
| Intake → project conversion with starter tasks | Intake → case, with tasks for each case type. SOA carried over |
| Patient / client / practice forms (`intake.js`) | Client / referral / service forms, with SOA and TPMO disclaimer |
| Importer: eml decoding, sentence rules, paper-form tidy-up, pdf.js + Tesseract OCR | Same plumbing, with a Medicare vocabulary (carriers, MBI, Part A/B, SEP triggers, drugs, SNP conditions) |
| Safety check (pregnancy, blood thinners) | Compliance flags and enrollment windows (`medicare.js`) |
| Kanban board, tasks, timeline, dashboard, search, themes, backups | Same, with the pipeline stages above |
| Schedule: calendar, timeline, list, drag-and-drop panel, waiting list, summaries (`schedule.js`) | Same, with Medicare appointment types, a "To schedule" list, SOA status on every sales appointment, and case sync |
| Logins, roles, auto-lock, activity log, encrypted backups (`security.js`) | Same, with Owner / Licensed agent / Assistant roles |
| Complete / reopen a case | Close case: enrolled, resolved or lost, with an outcome note |
| SOAP notes | Needs analysis & plan recommendation |
| Superbills | Commissions |
| Today's patients | Today's clients |

## Example cases

`python tools/example_cases.py` (or `Load example cases.bat`) adds 13 fictional
clients with a case of every type at every stage (including closed ones),
recommendations, commissions, appointments, 3 inbox intakes, two Medigap clients in
birthday-rule states, an AEP review list, licensing, HIPAA binder records, documents and
marketing spend. Dates are
relative to today. `--remove` (or `Remove example cases.bat`) deletes them.

## Test files

`samples/` has five made-up messages (turning 65, a doctor leaving the network, a
move between states, a nursing-home referral, and retiring without Part B) and a
scanned two-page paper form for OCR. The import screen can load all of them.
`tools/make_scan_sample.py` regenerates the scan (needs Pillow).

## Disclaimer

Argent Intake is record-keeping and decision support, not legal or compliance
advice. Enrollment-period and compliance rules follow CMS guidance as of 2026
and change every year. Confirm election periods with the carrier or CMS, and
follow your carriers' and FMO's compliance requirements, which may require their
own Scope of Appointment forms and call recording systems.

Fonts: Fraunces and Manrope, SIL Open Font License (see `static/fonts`).
OCR and PDF reading: Tesseract.js and pdf.js (Apache-2.0, `static/vendor`).
