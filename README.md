# Argent Intake

Local-first client intake and case management for a Medicare insurance agency.
Runs entirely on your own Windows computer, with no cloud and no accounts. Built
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
  the **To schedule** list, where newly accepted cases wait to be booked. Each booking can
  be undone. Sales appointments show their **Scope of Appointment** status (✓, under
  48 hours, or missing), and a case's appointment field follows the calendar.
  Appointment types: consultation, plan review, enrollment, annual review, follow-up call,
  service call, seminar, meeting and blocked time. Office hours, slot size, open days,
  locations and default lengths are in Schedule settings.
- **Book of business**: every plan your clients hold or applied for, with CSV export.
- **Compliance checks**: missing or late SOAs, unrecorded calls or calls without the
  TPMO disclaimer, prospects without permission to contact, applications with no
  election period, and invalid MBIs.
- **Dashboard**: enrollment-season banner, pipeline, intakes per week, upcoming
  appointments with SOA status, clients turning 65, tasks due and pending applications.
- Light and dark themes, daily automatic backups and a JSON export.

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

## Example cases

`python tools/example_cases.py` (or `Load example cases.bat`) adds 12 fictional
clients with a case of every type at every stage, plus 3 inbox intakes. Dates are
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
