Argent Intake
Client intake and case management for a Medicare insurance agency, running
entirely on your own Windows computer.

------------------------------------------------------------
FIRST-TIME SETUP (about 3 minutes)
------------------------------------------------------------
1. Install Python 3.10 or newer from https://www.python.org/downloads/windows/
   On the first installer screen, tick "Add python.exe to PATH".
2. Unzip this Argent Intake folder somewhere permanent, e.g. Documents\Argent Intake.
3. Double-click "Start Argent Intake.bat".
   A black window opens and your browser shows the app at http://127.0.0.1:8770
   Keep the black window open while you work; close it to stop the app.
4. Go to Settings: enter your agency name, agent name, NPN, the carriers you
   are appointed with, and the TPMO numbers (how many organizations and plans
   you represent). The TPMO disclaimer on the intake forms uses these numbers.

------------------------------------------------------------
WHAT'S INSIDE
------------------------------------------------------------
Today's clients    Today's appointments, each with the client's case, Scope of
                   Appointment status and anything to watch for (permission to
                   contact, POA, interpreter, dementia). Start / Complete, log the
                   call and open the case from here. Arrows move day by day.
Dashboard          Which enrollment season is open (AEP / MA-OEP) and for how long,
                   new intakes, open cases, appointments this week (with any Scope
                   of Appointment problems), clients turning 65, pending
                   applications, tasks due, pipeline and intakes per week.
Intake inbox       Forms submitted by clients, referral partners and existing
                   clients. Each shows compliance flags and the enrollment windows
                   that apply. "Accept -> create case" makes a client record and a
                   case with starter tasks.
Cases              Board: New, Contacted, Appointment set, Application submitted,
                   Enrolled (closed / lost cases are in the List view). Drag cards
                   between columns. Each case has an Overview (appointment and SOA
                   check, client, enrollment windows), Tasks, Activity (calls,
                   meetings, emails, notes, with "recorded?" and "TPMO disclaimer
                   read?"), Plans, and the original Intake.
                   "Record application" adds the plan to the client's book of
                   business, logs it and moves the case to Application submitted.
                   When the carrier approves it, edit the plan to Active and the
                   case moves to Enrolled.
                   "Close case" records the result (enrolled, resolved / no
                   change, or lost), the date and an outcome note, and can
                   cancel upcoming appointments. "Reopen" brings it back.
                   Recommendation tab (licensed agents): the client's needs, the
                   plans you compared with estimated yearly cost, what you
                   recommended and why, and the client's decision.
Clients            Beneficiaries, prospects, caregivers and referral partners.
                   Medicare numbers are masked until you click "show".
Schedule           Calendar (day / week / month), timeline, list and summaries.
                   Drag a client from the right-hand panel onto a time to book
                   them; drag appointments to move them, drag the bottom edge to
                   make them longer, or drag them onto "To schedule" to unbook.
                   Every change can be undone from the message at the bottom.
                   Accepted intakes land on the "To schedule" list ready to book.
                   Sales appointments show "SOA ✓", "SOA < 48 h" or "No SOA" so
                   you can see Scope of Appointment problems before the meeting.
                   Booking a case's appointment updates the case automatically.
                   Schedule settings: office hours, open days, slot size,
                   locations (Office, Phone, Video...) and default lengths.
Book of business   Every plan your clients hold or applied for. Export to CSV.
Commissions        What each plan should pay and what carriers paid, by plan year.
                   Set your rates once (Commission rates) and recording an
                   application adds the expected amount. Shows what's
                   outstanding, possible chargebacks (plans that ended within 3
                   months) and active plans with nothing recorded. CSV export.
Compliance checks  Upcoming appointments without a Scope of Appointment 48 hours
                   ahead, calls not marked recorded or without the disclaimer,
                   prospects without permission to contact, applications without
                   an election period or without a recorded recommendation, and
                   Medicare numbers in the wrong format.
Settings           Agency details, schedule settings, logins and backups.
                   Logins (optional): turn them on to give each person a PIN and
                   a role (Owner, Licensed agent, Assistant). Assistants can't
                   see recommendations or commissions or record applications.
                   The screen locks after the idle time you choose. The owner can
                   open the Activity log: sign-ins, changes and every time a
                   client record was opened.

------------------------------------------------------------
EXAMPLE CASES
------------------------------------------------------------
Double-click "Load example cases.bat" to add 13 made-up clients with a case of
every type (new to Medicare, plan change, annual review, Medicare Supplement,
Part D, service) at every stage, including closed ones, with tasks, calls,
appointments, Scope of Appointment records, plans, recommendations, commissions
and intakes, plus 3 new intakes in the inbox and
about 28 calendar entries (meetings, calls, seminars, team huddles).
Some examples have deliberate compliance problems (a late SOA, a missing SOA,
an unrecorded call) so the Compliance checks page has something to show.
Then refresh the browser. "Remove example cases.bat" deletes them again.

------------------------------------------------------------
INTAKE FORMS ON A TABLET OR PHONE
------------------------------------------------------------
  - Double-click "Start Argent Intake (network intake).bat"
  - The black window shows an address like http://192.168.1.20:8770/intake
  - Open it on the tablet (same Wi-Fi). Those devices can ONLY see the
    intake forms; everything else stays private to this computer.
  - If Windows asks about the firewall, allow Python on PRIVATE networks only.
  - Three forms: "Get help with Medicare" (new clients), "I'm already a
    client" (service requests) and "Refer someone".
  - The client form includes an optional Scope of Appointment (products +
    typed signature) and a permission-to-contact checkbox. If your carriers
    require their own SOA form, use theirs and record it on the case.

------------------------------------------------------------
IMPORTING FROM AN EMAIL, TEXT, LETTER OR PAPER FORM
------------------------------------------------------------
  - Intake inbox -> "Import email, text or PDF". Paste the message, or drop
    in a file: .txt, .eml (saved from Outlook or Gmail), a PDF, or a photo
    of a paper form (JPG/PNG).
  - Scanned PDFs and photos are read with built-in text recognition (OCR)
    on this computer, offline. It takes a few seconds per page.
  - Argent Intake fills in what it finds: name, contact details, date of
    birth, ZIP, Medicare number, Part A/B dates, current coverage and
    carrier, employer coverage end date, move date, Medicaid / Extra Help,
    the reason, doctors, prescriptions with strength, pharmacy, conditions
    for special needs plans, tobacco, language, power of attorney, and on a
    paper form the ticked Scope of Appointment products. Filled fields are
    highlighted. Check and correct everything, then click "Create intake".
  - Letters that refer someone become a Referral. A referral is NOT
    permission to call the person, unless they asked to be contacted.
  - Six made-up samples are in the samples folder and on the import screen.
    Delete the sample intakes when you're done; they are tagged "sample".

------------------------------------------------------------
ENROLLMENT WINDOWS (decision support only)
------------------------------------------------------------
From a client's date of birth, Medicare dates, coverage and answers, the app
shows which windows are open or coming up: Initial Enrollment Period, General
Enrollment Period, Medigap open enrollment, Annual Enrollment Period, Medicare
Advantage Open Enrollment, and special enrollment periods (losing employer
coverage, moving, Medicaid / Extra Help, living in a facility, chronic
condition C-SNP, 5-star plan). Always confirm the election period with the
carrier or CMS before submitting an application.

------------------------------------------------------------
MAKING AN .EXE (optional)
------------------------------------------------------------
Double-click "Build Argent Intake exe.bat" (needs Python and an internet
connection the first time). ArgentIntake.exe appears in this folder and uses
the same data folder. Windows SmartScreen may warn the first time because the
.exe is not code-signed: choose "More info" > "Run anyway".

------------------------------------------------------------
BACKUPS AND PRIVACY
------------------------------------------------------------
A backup is made automatically the first time you start the app each day
(data\backups, last 30 kept). Settings -> "Back up now" or "Export everything".
Settings -> "Download encrypted backup" saves everything in one file locked
with a password you choose (AES-256). Keep it on a USB drive or in cloud
storage; "Restore from backup" brings it back on this or a new computer.
If you lose the password, nobody can open that backup.
Client data includes Medicare numbers and health information: turn on
BitLocker, use a Windows password, turn on logins, and keep backups encrypted.
