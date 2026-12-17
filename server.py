"""Argent Intake - local client intake and case management for a Medicare insurance agency.

Run:  python server.py            (opens http://127.0.0.1:8770 in your browser)
      python server.py --lan      (also lets tablets/phones on your office network open
                                   the intake forms - and ONLY the intake forms)
      python server.py --port 9000 --no-browser

Uses only the Python standard library. Data lives in data/argentintake.db.
Built on the same design as MeridianDesk: one small stdlib HTTP server, SQLite,
a whitelist of writable columns per table, a public intake endpoint that is the
only thing other devices can reach, and daily automatic backups.
"""
import argparse
import base64
import datetime as dt
import hashlib
import hmac
import json
import mimetypes
import os
import re
import secrets
import socket
import sqlite3
import sys
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import outlook_sync

mimetypes.add_type("font/woff2", ".woff2")
# Windows' registry sometimes maps these wrongly; browsers refuse modules/wasm with the wrong type
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("application/wasm", ".wasm")
if getattr(sys, "frozen", False):
    # Running as ArgentIntake.exe (PyInstaller): bundled files are unpacked to a temp
    # folder, but the database must live permanently next to the .exe.
    BASE = getattr(sys, "_MEIPASS", os.path.dirname(sys.executable))
    HOME = os.path.dirname(os.path.abspath(sys.executable))
else:
    BASE = os.path.dirname(os.path.abspath(__file__))
    HOME = BASE
DATA_DIR = os.path.join(HOME, "data")
BACKUP_DIR = os.path.join(DATA_DIR, "backups")
STATIC = os.path.join(BASE, "static")
DB_PATH = os.path.join(DATA_DIR, "argentintake.db")
APP_PORT = 8770

SCHEMA = """
PRAGMA foreign_keys = ON;

-- Beneficiaries, prospects and referral partners
CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT DEFAULT 'client',           -- client | prospect | caregiver | partner
  email TEXT, phone TEXT, dob TEXT,
  address TEXT, zip TEXT, county TEXT,
  mbi TEXT,                             -- Medicare Beneficiary Identifier (11 characters)
  part_a_date TEXT, part_b_date TEXT,   -- effective dates
  medicaid TEXT,                        -- '' | Full Medicaid | Medicare Savings Program | Extra Help (LIS) | Not sure
  language TEXT, preferred_contact TEXT,
  authorized_rep TEXT,                  -- POA / authorized representative / caregiver
  ptc_date TEXT,                        -- permission to contact given on (date)
  notes TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

-- A case = one piece of work for a client: new to Medicare, plan change, Medigap, service...
CREATE TABLE IF NOT EXISTS cases (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  kind TEXT DEFAULT 'new_to_medicare',  -- new_to_medicare | plan_change | annual_review | medigap | part_d | service
  status TEXT DEFAULT 'new',            -- new | contacted | appointment | submitted | enrolled | closed | lost
  priority TEXT DEFAULT 'normal',       -- low | normal | high | urgent
  client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  agent TEXT,
  appointment_at TEXT,                  -- 'YYYY-MM-DDTHH:MM'
  appointment_type TEXT,                -- phone | in_person | video
  soa_signed_at TEXT,                   -- Scope of Appointment signed (date-time)
  soa_products TEXT,                    -- comma list of SOA product categories
  soa_method TEXT,                      -- intake form | paper | phone (recorded) | e-signature
  election_period TEXT,                 -- IEP, AEP, MA-OEP, SEP (reason), GI right...
  effective_date TEXT,
  follow_up TEXT,                       -- next follow-up date
  description TEXT,
  goals TEXT,
  lost_reason TEXT,
  completed_at TEXT,                    -- date the case was closed (enrolled / resolved / lost)
  outcome TEXT,                         -- outcome summary written when closing
  created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY,
  case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  status TEXT DEFAULT 'todo',           -- todo | doing | done
  assignee TEXT, due_date TEXT,
  sort INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

-- Calls, meetings, notes and enrollments on a case (the activity log)
CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY,
  case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  kind TEXT DEFAULT 'call',             -- call | meeting | email | note | enrollment | milestone
  date TEXT,
  summary TEXT,
  direction TEXT,                       -- inbound | outbound
  duration_min TEXT,
  recorded TEXT,                        -- yes | no  (marketing/sales calls must be recorded)
  disclaimer_read TEXT,                 -- yes | no  (TPMO disclaimer given)
  outcome TEXT,
  next_steps TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS intakes (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,                   -- beneficiary | referral | service
  status TEXT DEFAULT 'new',            -- new | reviewing | accepted | declined
  name TEXT, email TEXT, phone TEXT,
  summary TEXT,
  data TEXT,                            -- JSON of all answers
  client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  case_id INTEGER REFERENCES cases(id) ON DELETE SET NULL,
  submitted_at TEXT DEFAULT (datetime('now','localtime'))
);

-- Book of business: plans each client holds or applied for
CREATE TABLE IF NOT EXISTS policies (
  id INTEGER PRIMARY KEY,
  client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  case_id INTEGER REFERENCES cases(id) ON DELETE SET NULL,
  carrier TEXT, plan_name TEXT,
  plan_type TEXT,                       -- MAPD | MA | PDP | Medigap | D-SNP | C-SNP | I-SNP | DVH | Hospital indemnity | Other
  plan_id TEXT,                         -- contract-plan, e.g. H1234-005
  effective_date TEXT, end_date TEXT,
  status TEXT DEFAULT 'pending',        -- pending | active | terminated | declined
  confirmation TEXT, premium TEXT,
  notes TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

-- Calendar: consultations, plan reviews, enrollment appointments, service calls, seminars
CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY,
  client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  case_id INTEGER REFERENCES cases(id) ON DELETE SET NULL,
  title TEXT,                           -- for seminars / meetings / blocked time without a client
  kind TEXT DEFAULT 'consultation',     -- consultation | plan_review | enrollment | annual_review | follow_up | service | seminar | meeting | blocked
  status TEXT DEFAULT 'scheduled',      -- waiting (to schedule) | scheduled | confirmed | checked_in | completed | no_show | cancelled
  start TEXT, "end" TEXT,               -- local time 'YYYY-MM-DDTHH:MM'; empty while on the To schedule list
  duration INTEGER DEFAULT 60,          -- minutes
  room TEXT,                            -- where: Office, Phone, Video, Client's home...
  notes TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_appt_start ON appointments(start);
CREATE INDEX IF NOT EXISTS ix_appt_client ON appointments(client_id);
CREATE INDEX IF NOT EXISTS ix_appt_case ON appointments(case_id);

-- Needs analysis and plan recommendation: the record of WHY a plan was recommended
-- (what the client needs, which plans were compared, what was recommended, what they chose)
CREATE TABLE IF NOT EXISTS recommendations (
  id INTEGER PRIMARY KEY,
  case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  date TEXT, agent TEXT,
  needs TEXT,                           -- what matters: doctors, drugs, budget, travel, extras
  current_review TEXT,                  -- how the current coverage measures up
  plans TEXT,                           -- JSON [{carrier, plan, type, premium, drug_cost, moop, doctors, stars, notes}]
  recommended TEXT,                     -- index (0..) into plans, or free text
  reason TEXT,                          -- why this plan fits the client's needs
  decision TEXT,                        -- recommended | other_plan | kept_current | undecided
  decision_notes TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_rec_case ON recommendations(case_id);

-- Commissions: what each plan should pay and what the carrier actually paid
CREATE TABLE IF NOT EXISTS commissions (
  id INTEGER PRIMARY KEY,
  policy_id INTEGER REFERENCES policies(id) ON DELETE SET NULL,
  client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  carrier TEXT, plan_type TEXT,
  kind TEXT DEFAULT 'initial',          -- initial | renewal | chargeback | bonus | adjustment
  year INTEGER,                         -- plan year the payment is for
  expected_cents INTEGER DEFAULT 0,
  received_cents INTEGER DEFAULT 0,
  received_date TEXT,
  status TEXT DEFAULT 'expected',       -- expected | partial | paid | chargeback | written_off
  statement TEXT,                       -- carrier / FMO statement reference
  agent TEXT,
  notes TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_comm_policy ON commissions(policy_id);

-- ---------- sign-in and activity log (same design as MeridianDesk) ----------
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role TEXT NOT NULL DEFAULT 'agent',   -- owner | agent | assistant
  npn TEXT,                             -- licensed agents: National Producer Number
  pin_hash TEXT NOT NULL,               -- pbkdf2-sha256, never the PIN itself
  active INTEGER DEFAULT 1,
  last_login TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  at TEXT DEFAULT (datetime('now','localtime')),
  user_id INTEGER, user_name TEXT,
  action TEXT,                          -- view | create | update | delete | login | login_failed | logout | export | backup | restore | ...
  tbl TEXT, record_id INTEGER,
  client_id INTEGER, client_name TEXT,  -- the client the record belongs to, when there is one
  detail TEXT, ip TEXT
);
CREATE INDEX IF NOT EXISTS ix_audit_at ON audit_log(at);
CREATE INDEX IF NOT EXISTS ix_audit_client ON audit_log(client_id);

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

-- Agent licensing & certification: state licenses, carrier appointments, AHIP, carrier certifications, E&O
CREATE TABLE IF NOT EXISTS licenses (
  id INTEGER PRIMARY KEY,
  agent TEXT,                           -- agent's name
  kind TEXT DEFAULT 'state_license',    -- state_license | carrier_appointment | ahip | carrier_cert | eo | other
  state TEXT, carrier TEXT, number TEXT,
  plan_year TEXT,                       -- for AHIP / carrier certifications (e.g. 2027)
  issued TEXT, expires TEXT,
  status TEXT DEFAULT 'active',         -- active | pending | expired | terminated
  notes TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

-- Outreach campaigns (AEP review, birthday rule, custom) and the clients on each
CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT DEFAULT 'aep',              -- aep | birthday | custom
  year TEXT, notes TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS campaign_members (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  policy_id INTEGER REFERENCES policies(id) ON DELETE SET NULL,
  case_id INTEGER REFERENCES cases(id) ON DELETE SET NULL,
  status TEXT DEFAULT 'to_contact',     -- to_contact | letter_sent | contacted | booked | reviewed | changed | kept | declined
  letter_sent_at TEXT, contacted_at TEXT, notes TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_cm_campaign ON campaign_members(campaign_id);

-- Message templates and every email / text / letter sent to a client
CREATE TABLE IF NOT EXISTS message_templates (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  channel TEXT DEFAULT 'email',         -- email | text | letter
  purpose TEXT DEFAULT 'service',       -- service | marketing (marketing adds the TPMO disclaimer and needs permission to contact)
  subject TEXT, body TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  case_id INTEGER REFERENCES cases(id) ON DELETE SET NULL,
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE SET NULL,
  channel TEXT, template TEXT, purpose TEXT,
  subject TEXT, body TEXT, sent_to TEXT, sent_by TEXT,
  sent_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_messages_client ON messages(client_id);

-- Marketing spend per lead source per month (for cost per enrollment)
CREATE TABLE IF NOT EXISTS marketing_costs (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL, month TEXT,     -- 'YYYY-MM'
  amount_cents INTEGER DEFAULT 0, notes TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

-- Stored documents: signed SOAs, POA copies, confirmations, creditable coverage letters, call recordings...
-- The file itself is kept in document_files inside this database, so backups and restores include it.
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY,
  client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  case_id INTEGER REFERENCES cases(id) ON DELETE SET NULL,
  activity_id INTEGER REFERENCES activities(id) ON DELETE SET NULL,
  kind TEXT DEFAULT 'other',            -- soa | poa | enrollment | confirmation | creditable | id_card | recording | baa | training | other
  name TEXT, mime TEXT, size INTEGER, sha256 TEXT,
  uploaded_by TEXT, retain_until TEXT, notes TEXT,
  uploaded_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_docs_client ON documents(client_id);
CREATE TABLE IF NOT EXISTS document_files (
  id INTEGER PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  data BLOB
);

-- Plans from CMS's yearly landscape files (MA / PDP), used to fill in the recommendation table
CREATE TABLE IF NOT EXISTS plan_catalog (
  id INTEGER PRIMARY KEY,
  year TEXT, state TEXT, county TEXT,
  carrier TEXT, plan_name TEXT, plan_type TEXT,
  contract_id TEXT, plan_id TEXT, segment_id TEXT,
  premium TEXT, drug_deductible TEXT, moop TEXT, stars TEXT, snp TEXT
);
CREATE INDEX IF NOT EXISTS ix_catalog_place ON plan_catalog(state, county);

-- HIPAA binder: business associate agreements, staff training, incidents / possible breaches
CREATE TABLE IF NOT EXISTS baas (
  id INTEGER PRIMARY KEY,
  vendor TEXT NOT NULL, service TEXT, phi TEXT DEFAULT 'yes',
  signed TEXT, renews TEXT, contact TEXT, document_id INTEGER, notes TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS trainings (
  id INTEGER PRIMARY KEY,
  person TEXT NOT NULL, course TEXT,    -- HIPAA privacy & security | Fraud, waste & abuse | Cybersecurity | Other
  completed TEXT, expires TEXT, document_id INTEGER, notes TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS incidents (
  id INTEGER PRIMARY KEY,
  discovered TEXT, occurred TEXT,
  description TEXT, phi_involved TEXT, individuals INTEGER DEFAULT 0,
  risk_assessment TEXT, is_breach TEXT DEFAULT 'unknown',  -- unknown | yes | no (low probability of compromise)
  individuals_notified TEXT, hhs_notified TEXT, media_notified TEXT, carriers_notified TEXT,
  status TEXT DEFAULT 'open',           -- open | closed
  notes TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

-- Outlook / Microsoft 365 calendar: other events in your Outlook calendar, shown as busy time
CREATE TABLE IF NOT EXISTS outlook_events (
  id INTEGER PRIMARY KEY,
  outlook_id TEXT UNIQUE,
  subject TEXT, start TEXT, "end" TEXT, show_as TEXT, all_day INTEGER DEFAULT 0
);
-- Outlook events to remove at the next sync (their appointment was deleted here)
CREATE TABLE IF NOT EXISTS outlook_deletes (outlook_id TEXT PRIMARY KEY);
CREATE INDEX IF NOT EXISTS ix_cases_client ON cases(client_id);
CREATE INDEX IF NOT EXISTS ix_policies_client ON policies(client_id);
CREATE INDEX IF NOT EXISTS ix_intakes_status ON intakes(status);
"""

# Columns the API may write, per table. Anything else is ignored.
WRITABLE = {
    "clients": ["name", "kind", "email", "phone", "dob", "address", "zip", "county", "state", "mbi", "part_a_date",
                "part_b_date", "medicaid", "language", "preferred_contact", "authorized_rep", "ptc_date", "lead_source", "notes"],
    "cases": ["title", "kind", "status", "priority", "client_id", "agent", "appointment_at", "appointment_type",
              "soa_signed_at", "soa_products", "soa_method", "election_period", "effective_date", "follow_up",
              "description", "goals", "lost_reason", "completed_at", "outcome"],
    "tasks": ["case_id", "title", "status", "assignee", "due_date", "sort"],
    "activities": ["case_id", "kind", "date", "summary", "direction", "duration_min", "recorded",
                   "disclaimer_read", "outcome", "next_steps", "recording_ref"],
    "intakes": ["kind", "status", "name", "email", "phone", "summary", "data", "client_id", "case_id"],
    "policies": ["client_id", "case_id", "carrier", "plan_name", "plan_type", "plan_id", "effective_date",
                 "end_date", "status", "confirmation", "premium", "notes"],
    "appointments": ["client_id", "case_id", "title", "kind", "status", "start", "end", "duration", "room", "notes"],
    "recommendations": ["case_id", "date", "agent", "needs", "current_review", "plans", "recommended", "reason",
                        "decision", "decision_notes"],
    "commissions": ["policy_id", "client_id", "carrier", "plan_type", "kind", "year", "expected_cents", "received_cents",
                    "received_date", "status", "statement", "agent", "notes"],
    "licenses": ["agent", "kind", "state", "carrier", "number", "plan_year", "issued", "expires", "status", "notes"],
    "campaigns": ["name", "kind", "year", "notes"],
    "campaign_members": ["campaign_id", "client_id", "policy_id", "case_id", "status", "letter_sent_at", "contacted_at", "notes"],
    "message_templates": ["name", "channel", "purpose", "subject", "body"],
    "messages": ["client_id", "case_id", "campaign_id", "channel", "template", "purpose", "subject", "body", "sent_to", "sent_by", "sent_at"],
    "marketing_costs": ["source", "month", "amount_cents", "notes"],
    "documents": ["client_id", "case_id", "activity_id", "kind", "name", "retain_until", "notes"],
    "baas": ["vendor", "service", "phi", "signed", "renews", "contact", "document_id", "notes"],
    "trainings": ["person", "course", "completed", "expires", "document_id", "notes"],
    "incidents": ["discovered", "occurred", "description", "phi_involved", "individuals", "risk_assessment", "is_breach",
                  "individuals_notified", "hhs_notified", "media_notified", "carriers_notified", "status", "notes"],
}
# read-only lists the app can GET like the tables above
READ_ONLY = {"outlook_events": "start", "plan_catalog": "carrier, plan_name"}
SEARCH_COLS = {
    "clients": ["name", "email", "phone", "zip", "county", "mbi", "notes"],
    "cases": ["title", "description", "goals", "agent", "election_period"],
    "intakes": ["name", "email", "phone", "summary", "data"],
    "policies": ["carrier", "plan_name", "plan_id", "confirmation", "notes"],
    "activities": ["summary", "outcome", "next_steps"],
    "appointments": ["title", "notes", "room"],
    "recommendations": ["needs", "reason", "plans", "decision_notes"],
    "commissions": ["carrier", "statement", "notes"],
    "licenses": ["agent", "state", "carrier", "number", "notes"],
    "messages": ["subject", "body", "template"],
    "documents": ["name", "notes"],
    "plan_catalog": ["carrier", "plan_name", "plan_type", "contract_id"],
}
ORDER = {
    "clients": "name COLLATE NOCASE",
    "cases": "updated_at DESC",
    "tasks": "status='done', sort, id",
    "activities": "date DESC, id DESC",
    "intakes": "submitted_at DESC",
    "policies": "effective_date DESC, id DESC",
    "appointments": "start IS NULL, start, id",
    "recommendations": "date DESC, id DESC",
    "commissions": "year DESC, id DESC",
    "licenses": "agent, kind, expires",
    "campaigns": "id DESC",
    "campaign_members": "id",
    "message_templates": "purpose, name",
    "messages": "sent_at DESC, id DESC",
    "marketing_costs": "month DESC, source",
    "documents": "uploaded_at DESC, id DESC",
    "baas": "vendor",
    "trainings": "person, course",
    "incidents": "discovered DESC, id DESC",
}
SETTING_KEYS = ("agency_name", "agent_name", "agent_npn", "agency_phone", "agency_email", "states",
                "tpmo_orgs", "tpmo_plans", "carriers", "seeded",
                # scheduling (same settings as MeridianDesk)
                "sched_hours", "sched_slot", "sched_days", "sched_rooms", "sched_durations",
                # commissions: default amounts per plan type (JSON), so expected payments fill in
                "commission_rates",
                # security
                "lock_minutes",
                # lead sources (comma separated), birthday-rule state table (JSON), HIPAA checklist (JSON)
                "lead_sources", "birthday_rules", "hipaa_checklist",
                # Outlook / Microsoft 365 calendar sync
                "outlook_client_id", "outlook_tenant", "outlook_titles", "outlook_days", "outlook_auto")
OWNER_SETTING_KEYS = ("commission_rates", "lock_minutes", "hipaa_checklist", "outlook_client_id", "outlook_tenant")

INTAKE_KINDS = ("beneficiary", "referral", "service")

# Merge fields: {first_name} {name} {plan_name} {carrier} {plan_year} {agent_name} {agent_npn} {agency_name}
# {agency_phone} {agency_email} {appointment} {effective_date}. Marketing templates get the TPMO disclaimer added.
DEFAULT_TEMPLATES = [
    ("Annual review (AEP) letter", "letter", "marketing", "Your {plan_year} Medicare plan review",
     "Dear {first_name},\n\nEvery fall your Medicare plan can change its premium, drug list, doctors and costs for the next year. "
     "Your {carrier} plan ({plan_name}) has sent you an Annual Notice of Change (ANOC) describing what changes on January 1.\n\n"
     "The Annual Enrollment Period runs October 15 to December 7. I'd be glad to review your plan with you, check that your doctors "
     "and prescriptions are still covered, and compare it with other plans available in your area. There is no cost for this review.\n\n"
     "Please call me at {agency_phone} to set up a time.\n\nSincerely,\n{agent_name}\n{agency_name}\nNPN {agent_npn}"),
    ("Annual review (AEP) email", "email", "marketing", "Time for your {plan_year} Medicare plan review",
     "Hi {first_name},\n\nYour {carrier} plan ({plan_name}) can change on January 1. During the Annual Enrollment Period "
     "(October 15 - December 7) I can review your doctors, prescriptions and costs and compare your options at no cost to you.\n\n"
     "Reply to this email or call {agency_phone} to book a time.\n\n{agent_name}\n{agency_name}"),
    ("Birthday card / greeting", "letter", "service", "Happy birthday",
     "Dear {first_name},\n\nWishing you a very happy birthday from all of us at {agency_name}. "
     "If you ever have a question about your coverage, I'm just a phone call away at {agency_phone}.\n\nWarm regards,\n{agent_name}"),
    ("Birthday rule: Medigap review", "letter", "marketing", "Your Medicare Supplement birthday window",
     "Dear {first_name},\n\nIn your state you can change to a Medicare Supplement plan with the same or fewer benefits around your "
     "birthday each year without health questions. Premiums for your {plan_name} with {carrier} may have gone up since you enrolled, "
     "so this is a good time to check whether the same coverage is available for less.\n\nCall me at {agency_phone} and I'll compare "
     "the options for you.\n\n{agent_name}\n{agency_name}"),
    ("Plan change confirmation", "email", "service", "Your new Medicare plan",
     "Hi {first_name},\n\nThis confirms your application for {plan_name} with {carrier}, starting {effective_date}. "
     "You'll receive a welcome kit and member ID card from {carrier} before then. Keep using your current card until it arrives.\n\n"
     "Questions? Call me at {agency_phone}.\n\n{agent_name}\n{agency_name}"),
    ("Appointment reminder", "text", "service", "",
     "Hi {first_name}, this is {agent_name} with {agency_name}. A reminder of our appointment on {appointment}. "
     "Reply or call {agency_phone} if you need to change it."),
    ("Scope of Appointment request", "email", "service", "Scope of Appointment for our meeting",
     "Hi {first_name},\n\nBefore we meet on {appointment}, Medicare asks that you confirm which types of plans you'd like to discuss "
     "(the Scope of Appointment). I'll send the form separately - please sign it at least 48 hours before our meeting if you can.\n\n"
     "{agent_name}\n{agency_name}"),
]


def connect():
    con = sqlite3.connect(DB_PATH, timeout=10)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    return con


def init_db():
    os.makedirs(DATA_DIR, exist_ok=True)
    os.makedirs(BACKUP_DIR, exist_ok=True)
    con = connect()
    con.executescript(SCHEMA)
    # migrations for databases created by earlier versions (ALTER TABLE ... ADD COLUMN)
    for table, col in (("cases", "completed_at"), ("cases", "outcome"), ("clients", "lead_source"), ("clients", "state"),
                       ("activities", "recording_ref"), ("appointments", "updated_at"), ("appointments", "outlook_id"),
                       ("appointments", "outlook_synced"), ("appointments", "outlook_modified")):
        if col not in {r["name"] for r in con.execute(f"PRAGMA table_info({table})")}:
            con.execute(f"ALTER TABLE {table} ADD COLUMN {col} TEXT")
    defaults = {"agency_name": "My Medicare Agency", "agent_name": "", "tpmo_orgs": "", "tpmo_plans": "",
                "carriers": "Aetna, Anthem, Cigna, Humana, Mutual of Omaha, UnitedHealthcare, Wellcare"}
    for k, v in defaults.items():
        con.execute("INSERT OR IGNORE INTO settings VALUES (?,?)", (k, v))
    con.execute("CREATE TRIGGER IF NOT EXISTS trg_appt_outlook_delete AFTER DELETE ON appointments "
                "WHEN OLD.outlook_id IS NOT NULL BEGIN INSERT OR IGNORE INTO outlook_deletes VALUES (OLD.outlook_id); END")
    if not con.execute("SELECT 1 FROM message_templates LIMIT 1").fetchone() and not con.execute(
            "SELECT 1 FROM settings WHERE key='templates_seeded'").fetchone():
        for t in DEFAULT_TEMPLATES:
            con.execute("INSERT INTO message_templates(name,channel,purpose,subject,body) VALUES (?,?,?,?,?)", t)
        con.execute("INSERT OR REPLACE INTO settings VALUES ('templates_seeded','1')")
    con.commit()
    con.close()


def make_backup(tag="manual"):
    stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    dest = os.path.join(BACKUP_DIR, f"argentintake-{stamp}-{tag}.db")
    src = connect()
    out = sqlite3.connect(dest)
    src.backup(out)
    out.close()
    src.close()
    # keep the 30 most recent automatic backups
    autos = sorted(f for f in os.listdir(BACKUP_DIR) if f.endswith("-auto.db"))
    for old in autos[:-30]:
        try:
            os.remove(os.path.join(BACKUP_DIR, old))
        except OSError:
            pass
    return os.path.basename(dest)


def daily_backup():
    today = dt.date.today().strftime("%Y%m%d")
    if not any(f.startswith(f"argentintake-{today}") for f in os.listdir(BACKUP_DIR)):
        make_backup("auto")


def rows(cur):
    return [dict(r) for r in cur.fetchall()]


# ---------------- Medicare date logic used by the server (the browser has the full engine) ----------------
def parse_date(s):
    try:
        return dt.date.fromisoformat((s or "")[:10])
    except ValueError:
        return None


def medicare_eligibility_month(dob):
    """First day of the month a person becomes eligible at 65. Medicare treats you as 65 the
    day BEFORE your birthday, so someone born on the 1st is eligible the month before."""
    y, m = dob.year + 65, dob.month
    if dob.day == 1:
        m -= 1
        if m == 0:
            y, m = y - 1, 12
    return dt.date(y, m, 1)


def add_months(d, n):
    m = d.month - 1 + n
    return dt.date(d.year + m // 12, m % 12 + 1, 1)


def turning_65(con, months=7):
    """Clients whose Initial Enrollment Period is open now or opens within `months` months."""
    today = dt.date.today()
    horizon = add_months(today.replace(day=1), months)
    out = []
    for r in con.execute("SELECT id, name, dob, part_b_date, phone FROM clients WHERE dob IS NOT NULL AND dob!=''"):
        dob = parse_date(r["dob"])
        if not dob or r["part_b_date"]:
            continue
        elig = medicare_eligibility_month(dob)
        iep_start, iep_end = add_months(elig, -3), add_months(elig, 4) - dt.timedelta(days=1)
        if iep_end >= today and iep_start <= horizon:
            out.append({**dict(r), "eligible_month": elig.isoformat(), "iep_start": iep_start.isoformat(),
                        "iep_end": iep_end.isoformat(), "open": iep_start <= today})
    return sorted(out, key=lambda x: x["iep_start"])


# ---------------------------------------------------------------------------
# Sign-in, roles and the activity log (same design as MeridianDesk)
# ---------------------------------------------------------------------------
# Logins are off until the owner creates the first account (Settings -> Logins & security).
# PINs/passwords are stored only as salted PBKDF2-SHA256 hashes. Sessions live in memory,
# travel in an HttpOnly SameSite=Strict cookie and end after the idle "lock" time.
PBKDF2_ROUNDS = 240_000
SESSIONS = {}            # token -> {"uid", "name", "role", "seen"}
FAILED = {}              # username -> [count, locked_until]
_auth_lock = threading.Lock()
ROLES = ("owner", "agent", "assistant")
ROLE_LABEL = {"owner": "Owner / principal", "agent": "Licensed agent", "assistant": "Assistant (unlicensed)"}
# what each role may NOT do (everything else is allowed)
OWNER_ONLY = {"users", "audit", "backup", "export", "restore", "baas"}
# Unlicensed staff can book, take intakes and handle service requests, but must not discuss
# plan specifics, recommend plans, take applications or see commission figures.
ASSISTANT_BLOCKED = {"recommendations", "commissions"}


def hash_pin(pin):
    salt = os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", pin.encode("utf-8"), salt, PBKDF2_ROUNDS)
    return f"pbkdf2_sha256${PBKDF2_ROUNDS}${salt.hex()}${dk.hex()}"


def check_pin(pin, stored):
    try:
        _algo, rounds, salt, want = stored.split("$")
        dk = hashlib.pbkdf2_hmac("sha256", pin.encode("utf-8"), bytes.fromhex(salt), int(rounds))
        return hmac.compare_digest(dk.hex(), want)
    except (ValueError, AttributeError):
        return False


def valid_pin(pin):
    pin = str(pin or "")
    if pin.isdigit():
        return 4 <= len(pin) <= 12
    return 6 <= len(pin) <= 128


def lock_seconds(con):
    row = con.execute("SELECT value FROM settings WHERE key='lock_minutes'").fetchone()
    try:
        m = int(row["value"]) if row else 10
    except ValueError:
        m = 10
    return None if m <= 0 else m * 60


def auth_enabled(con):
    return con.execute("SELECT 1 FROM users WHERE active=1 LIMIT 1").fetchone() is not None


def audit(con, user, action, tbl=None, record_id=None, client_id=None, client_name=None, detail=None, ip=None):
    con.execute("INSERT INTO audit_log(user_id,user_name,action,tbl,record_id,client_id,client_name,detail,ip) VALUES (?,?,?,?,?,?,?,?,?)",
                ((user or {}).get("uid"), (user or {}).get("name") or "(no login)", action, tbl, record_id, client_id, client_name,
                 (detail or "")[:500] or None, ip))


CLIENT_TABLES = {"clients", "cases", "tasks", "activities", "intakes", "policies", "appointments", "recommendations", "commissions",
                 "documents", "messages", "campaign_members"}


def record_owner(con, table, rid, row=None):
    """(client_id, client_name) for a record, so the log can answer 'who looked at this client?'"""
    try:
        if row is None:
            r = con.execute(f"SELECT * FROM {table} WHERE id=?", (rid,)).fetchone()
            row = dict(r) if r else {}
        if table == "clients":
            return rid, row.get("name")
        cid = row.get("client_id")
        if table in ("tasks", "activities", "recommendations") and row.get("case_id"):
            r = con.execute("SELECT client_id FROM cases WHERE id=?", (row["case_id"],)).fetchone()
            cid = r["client_id"] if r else None
        if table == "intakes" and not cid:
            return None, row.get("name")
        if cid:
            r = con.execute("SELECT name FROM clients WHERE id=?", (cid,)).fetchone()
            return cid, (r["name"] if r else None)
    except sqlite3.Error:
        pass
    return None, None


# ---------------------------------------------------------------------------
# Commissions: expected amount for a new application, from Settings -> Commission rates.
# Rates are the agency's own contract figures (they change every year and by carrier/state),
# so nothing is assumed: with no rate set, no expected payment is created.
# commission_rates JSON: {"MAPD": {"initial": 611, "renewal": 306}, "PDP": {...},
#                         "Medigap": {"initial_pct": 20, "renewal_pct": 10}, ...}
# ---------------------------------------------------------------------------
def premium_cents(text):
    m = re.search(r"(\d+(?:[.,]\d{1,2})?)", (text or "").replace(",", ""))
    return int(round(float(m.group(1)) * 100)) if m else 0


def expected_commission(con, plan_type, premium, first_year):
    row = con.execute("SELECT value FROM settings WHERE key='commission_rates'").fetchone()
    try:
        rates = json.loads(row["value"]) if row and row["value"] else {}
    except ValueError:
        rates = {}
    r = rates.get(plan_type) or {}
    kind = "initial" if first_year else "renewal"
    if r.get(f"{kind}_pct"):                       # percentage of annual premium (Medigap, DVH...)
        return kind, int(round(premium_cents(premium) * 12 * float(r[f"{kind}_pct"]) / 100))
    if r.get(kind):                                # flat yearly amount (MA, MAPD, PDP, SNPs)
        return kind, int(round(float(r[kind]) * 100))
    return kind, 0


class ApiError(Exception):
    def __init__(self, code, msg):
        super().__init__(msg)
        self.code = code
        self.msg = msg


# Static files other devices on the network may load (the intake page and what it needs)
PUBLIC_PATHS = ("/intake", "/intake.html", "/style.css", "/intake.js", "/medicare.js", "/fonts/", "/icon.svg")


class Handler(BaseHTTPRequestHandler):
    server_version = "ArgentIntake/1.0"

    def log_message(self, fmt, *args):  # quieter console
        if self.path.startswith("/api/") and not self.command == "GET":
            sys.stderr.write("%s %s\n" % (self.command, self.path))

    # ---------- helpers ----------
    def send_json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if getattr(self, "_cookie", None):
            self.send_header("Set-Cookie", self._cookie)
            self._cookie = None
        self.end_headers()
        self.wfile.write(body)

    def read_json(self, limit=5_000_000):
        n = int(self.headers.get("Content-Length") or 0)
        if n > limit:
            raise ApiError(413, "Request too large")
        if hasattr(self, "_body"):
            raw = self._body or b"{}"
        else:
            raw = self.rfile.read(n) if n else b"{}"
            self._body = raw
        try:
            return json.loads(raw.decode("utf-8") or "{}")
        except json.JSONDecodeError:
            raise ApiError(400, "Invalid JSON")

    def is_local(self):
        return self.client_address[0] in ("127.0.0.1", "::1", "localhost")

    def serve_static(self, rel):
        rel = rel.lstrip("/") or "index.html"
        path = os.path.normpath(os.path.join(STATIC, rel))
        if not path.startswith(STATIC) or not os.path.isfile(path):
            path = os.path.join(STATIC, "index.html")
        ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "image/svg+xml"):
            ctype += "; charset=utf-8"
        with open(path, "rb") as fh:
            data = fh.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        self.wfile.write(data)

    # ---------- routing ----------
    def do_GET(self):
        self.dispatch("GET")

    def do_POST(self):
        self.dispatch("POST")

    def do_PUT(self):
        self.dispatch("PUT")

    def do_DELETE(self):
        self.dispatch("DELETE")

    def dispatch(self, method):
        for attr in ("_body", "_deleted_row", "_cookie"):
            self.__dict__.pop(attr, None)
        url = urlparse(self.path)
        parts = [p for p in url.path.split("/") if p]
        q = {k: v[0] for k, v in parse_qs(url.query).items()}
        try:
            if not parts or parts[0] != "api":
                if method != "GET":
                    raise ApiError(405, "Method not allowed")
                # Devices on the LAN may only reach the public intake page.
                if not self.is_local() and not url.path.startswith(PUBLIC_PATHS):
                    self.send_response(302)
                    self.send_header("Location", "/intake")
                    self.end_headers()
                    return
                if url.path.rstrip("/") == "/intake":
                    return self.serve_static("intake.html")
                return self.serve_static(url.path)

            # Public endpoints: intake submission (from a LAN tablet or this computer)
            if parts[1:] == ["public", "intake"] and method == "POST":
                return self.send_json(self.public_intake(self.read_json()), 201)
            if parts[1:] == ["public", "info"] and method == "GET":
                return self.send_json(self.public_info())

            if not self.is_local():
                raise ApiError(403, "The full app is only available on this computer.")
            # Block other websites open in your browser from reaching client data
            # (DNS-rebinding and cross-site request protection).
            host = (self.headers.get("Host") or "").split(":")[0]
            if host not in ("127.0.0.1", "localhost"):
                raise ApiError(403, "Forbidden host")
            if method != "GET" and "application/json" not in (self.headers.get("Content-Type") or ""):
                raise ApiError(415, "JSON required")

            self.user = None
            con = connect()
            try:
                # ---- sign-in ----
                self.user = self.session_user(con)
                if parts[1] == "auth":
                    result = self.auth(con, method, parts[2:])
                    con.commit()
                    return self.send_json(result, 201 if method == "POST" and parts[2:3] == ["setup"] else 200)
                if auth_enabled(con) and not self.user:
                    raise ApiError(401, "Please sign in")
                self.check_role(method, parts[1:])
                if parts[1:3] == ["backup", "raw"] and method == "GET":
                    return self.backup_raw(con)
                if parts[1] == "documents" and parts[3:4] == ["file"] and method == "GET":
                    return self.document_file(con, int(parts[2]))
                if parts[1] == "calendar.ics" and method == "GET":
                    data = outlook_sync.ics(con, q.get("titles") or outlook_sync._get(con, "outlook_titles") or "initials").encode()
                    self.send_response(200)
                    self.send_header("Content-Type", "text/calendar; charset=utf-8")
                    self.send_header("Content-Disposition", 'attachment; filename="argent-intake-schedule.ics"')
                    self.send_header("Content-Length", str(len(data)))
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    self.wfile.write(data)
                    return
                result = self.api(con, method, parts[1:], q)
                self.log_access(con, method, parts[1:], result)
                con.commit()
            finally:
                con.close()
            code = 201 if method == "POST" else 200
            self.send_json(result, code)
        except ApiError as e:
            self.send_json({"error": e.msg}, e.code)
        except (ValueError, KeyError) as e:
            self.send_json({"error": f"Bad request: {e}"}, 400)
        except sqlite3.IntegrityError as e:
            self.send_json({"error": f"Database rule: {e}"}, 409)
        except Exception as e:  # pragma: no cover
            import traceback
            traceback.print_exc()
            self.send_json({"error": str(e)}, 500)

    # ---------- sign-in ----------
    def session_token(self):
        for part in (self.headers.get("Cookie") or "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == "argent_session":
                return v
        return None

    def session_user(self, con):
        tok = self.session_token()
        if not tok:
            return None
        with _auth_lock:
            s = SESSIONS.get(tok)
            if not s:
                return None
            limit = lock_seconds(con)
            if limit and time.time() - s["seen"] > limit + 30:
                SESSIONS.pop(tok, None)
                return None
            s["seen"] = time.time()
            return dict(s, token=tok)

    def set_cookie_header(self, token, clear=False):
        self._cookie = (f"argent_session={token}; Path=/; HttpOnly; SameSite=Strict" + ("; Max-Age=0" if clear else ""))

    def start_session(self, con, u):
        tok = secrets.token_urlsafe(32)
        with _auth_lock:
            SESSIONS[tok] = {"uid": u["id"], "name": u["name"], "username": u["username"], "role": u["role"], "seen": time.time()}
        con.execute("UPDATE users SET last_login=datetime('now','localtime') WHERE id=?", (u["id"],))
        self.set_cookie_header(tok)
        return {"id": u["id"], "name": u["name"], "username": u["username"], "role": u["role"]}

    def auth(self, con, method, parts):
        sub = parts[0] if parts else "status"
        ip = self.client_address[0]
        if sub == "status" and method == "GET":
            on = auth_enabled(con)
            me = self.user
            return {"enabled": on, "user": {"id": me["uid"], "name": me["name"], "username": me.get("username"), "role": me["role"]} if me else None,
                    "lock_minutes": (lock_seconds(con) or 0) // 60,
                    "users": [dict(r) for r in con.execute("SELECT name, username FROM users WHERE active=1 ORDER BY name")] if on else []}
        if sub == "setup" and method == "POST":
            if auth_enabled(con):
                raise ApiError(409, "Logins are already set up")
            b = self.read_json()
            name, username, pin = (b.get("name") or "").strip(), (b.get("username") or "").strip(), str(b.get("pin") or "")
            if not name or not re.match(r"^[A-Za-z0-9._-]{2,32}$", username):
                raise ApiError(400, "Enter a name and a user name (letters, numbers, dot, dash)")
            if not valid_pin(pin):
                raise ApiError(400, "Use a PIN of 4-12 digits or a password of at least 6 characters")
            con.execute("DELETE FROM users WHERE username=? COLLATE NOCASE AND active=0", (username,))
            cur = con.execute("INSERT INTO users(name,username,role,pin_hash) VALUES (?,?,?,?)", (name, username, "owner", hash_pin(pin)))
            u = dict(con.execute("SELECT * FROM users WHERE id=?", (cur.lastrowid,)).fetchone())
            audit(con, {"uid": u["id"], "name": name}, "logins_on", detail="Owner account created; logins turned on", ip=ip)
            return {"user": self.start_session(con, u)}
        if sub == "login" and method == "POST":
            b = self.read_json()
            username, pin = (b.get("username") or "").strip().lower(), str(b.get("pin") or "")
            with _auth_lock:
                cnt, until = FAILED.get(username, [0, 0])
            if until > time.time():
                raise ApiError(429, f"Too many attempts. Try again in {int(until - time.time()) + 1} seconds.")
            r = con.execute("SELECT * FROM users WHERE username=? COLLATE NOCASE AND active=1", (username,)).fetchone()
            if not r or not check_pin(pin, r["pin_hash"]):
                cnt += 1
                wait = 0 if cnt < 5 else min(300, 30 * 2 ** (cnt - 5))
                with _auth_lock:
                    FAILED[username] = [cnt, time.time() + wait]
                audit(con, None, "login_failed", detail=f"User name: {username[:40]}", ip=ip)
                con.commit()
                raise ApiError(401, "That user name and PIN don't match" + (f". Locked for {wait} seconds." if wait else "."))
            with _auth_lock:
                FAILED.pop(username, None)
            u = dict(r)
            out = self.start_session(con, u)
            audit(con, {"uid": u["id"], "name": u["name"]}, "login", ip=ip)
            return {"user": out}
        if sub == "logout" and method == "POST":
            b = self.read_json()
            if self.user:
                with _auth_lock:
                    SESSIONS.pop(self.user["token"], None)
                audit(con, self.user, "lock" if b.get("lock") else "logout", ip=ip)
            self.set_cookie_header("", clear=True)
            return {"ok": True}
        if sub == "pin" and method == "PUT":
            if not self.user:
                raise ApiError(401, "Please sign in")
            b = self.read_json()
            r = con.execute("SELECT * FROM users WHERE id=?", (self.user["uid"],)).fetchone()
            if not r or not check_pin(str(b.get("current") or ""), r["pin_hash"]):
                raise ApiError(400, "Your current PIN isn't right")
            if not valid_pin(b.get("new")):
                raise ApiError(400, "Use a PIN of 4-12 digits or a password of at least 6 characters")
            con.execute("UPDATE users SET pin_hash=? WHERE id=?", (hash_pin(str(b["new"])), r["id"]))
            audit(con, self.user, "pin_changed", "users", r["id"], ip=ip)
            return {"ok": True}
        raise ApiError(404, "Not found")

    def check_role(self, method, parts):
        u = self.user
        if not u:
            return                     # logins off: everything allowed, as before
        head = parts[0] if parts else ""
        role = u["role"]
        if role == "owner":
            return
        if head in OWNER_ONLY:
            raise ApiError(403, "Only the agency owner can do this")
        if head == "settings" and method == "PUT":
            try:
                keys = set(json.loads(self.peek_body() or "{}"))
            except ValueError:
                keys = set()
            if keys & set(OWNER_SETTING_KEYS) or role == "assistant":
                raise ApiError(403, "Only the agency owner can change these settings")
        if role == "assistant":
            if head in ASSISTANT_BLOCKED:
                raise ApiError(403, "Plan recommendations and commissions are only available to licensed agents")
            if head == "cases" and parts[2:3] == ["enroll"]:
                raise ApiError(403, "Only a licensed agent can record an application")

    def peek_body(self):
        if not hasattr(self, "_body"):
            n = int(self.headers.get("Content-Length") or 0)
            self._body = self.rfile.read(n) if n else b""
        return self._body.decode("utf-8", "replace")

    def log_access(self, con, method, parts, result):
        """Activity log: every change, and every opening of an individual client record."""
        head = parts[0] if parts else ""
        if head not in CLIENT_TABLES and head not in ("settings", "export", "backup"):
            return                     # accounts and restores write their own, more specific entries
        ip = self.client_address[0]
        if method == "GET":
            if head in CLIENT_TABLES and len(parts) == 2 and parts[1].isdigit():
                rid = int(parts[1])
                cid, cname = record_owner(con, head, rid, result if isinstance(result, dict) else None)
                audit(con, self.user, "view", head, rid, cid, cname, ip=ip)
            elif head == "export":
                audit(con, self.user, "export", detail="Full data export (JSON)", ip=ip)
            return
        action = {"POST": "create", "PUT": "update", "DELETE": "delete"}[method]
        if head == "intakes" and len(parts) == 3 and parts[2] == "convert":
            rid = int(parts[1]); action = "convert"
        elif head == "cases" and len(parts) == 3 and parts[2] == "enroll":
            rid = int(parts[1]); action = "application"
        elif len(parts) >= 2 and parts[1].isdigit():
            rid = int(parts[1])
        else:
            rid = result.get("id") if isinstance(result, dict) else None
        if head == "settings":
            try:
                keys = ", ".join(sorted(json.loads(self.peek_body() or "{}")))[:300]
            except ValueError:
                keys = ""
            return audit(con, self.user, "settings", detail=f"Changed: {keys}", ip=ip)
        if head == "backup":
            return audit(con, self.user, "backup", detail=str((result or {}).get("file", "")), ip=ip)
        cid, cname = (None, None)
        if head in CLIENT_TABLES and rid:
            row = result if isinstance(result, dict) and "id" in result else (getattr(self, "_deleted_row", None) if method == "DELETE" else None)
            cid, cname = record_owner(con, head, rid, row)
        detail = None
        if method == "PUT":
            try:
                detail = "Fields: " + ", ".join(sorted(json.loads(self.peek_body() or "{}")))[:300]
            except ValueError:
                pass
        audit(con, self.user, action, head, rid, cid, cname, detail, ip)

    def backup_raw(self, con):
        """A consistent copy of the database, for the browser to encrypt and download."""
        tmp = os.path.join(BACKUP_DIR, f".raw-{secrets.token_hex(6)}.db")
        try:
            out = sqlite3.connect(tmp)
            con.backup(out)
            out.close()
            with open(tmp, "rb") as fh:
                data = fh.read()
        finally:
            try:
                os.remove(tmp)
            except OSError:
                pass
        audit(con, self.user, "backup", detail="Encrypted backup downloaded", ip=self.client_address[0])
        con.commit()
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def restore(self, con, body):
        raw = base64.b64decode(body.get("data") or "", validate=False)
        if not raw.startswith(b"SQLite format 3\x00"):
            raise ApiError(400, "That isn't an Argent Intake database")
        tmp = os.path.join(BACKUP_DIR, f".restore-{secrets.token_hex(6)}.db")
        with open(tmp, "wb") as fh:
            fh.write(raw)
        try:
            src = sqlite3.connect(tmp)
            ok = src.execute("PRAGMA integrity_check").fetchone()[0]
            tables = {r[0] for r in src.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if ok != "ok" or not {"clients", "cases", "settings"} <= tables:
                src.close()
                raise ApiError(400, "That backup is damaged or isn't an Argent Intake database")
            safety = make_backup("before-restore")
            con.commit()
            src.backup(con)            # copies the backup into the live database
            src.close()
        finally:
            try:
                os.remove(tmp)
            except OSError:
                pass
        with _auth_lock:
            SESSIONS.clear()           # accounts may differ in the restored data: everyone signs in again
        self.set_cookie_header("", clear=True)
        return {"ok": True, "safety_copy": safety}

    # ---------- public intake ----------
    def public_info(self):
        con = connect()
        try:
            s = {r["key"]: r["value"] for r in con.execute("SELECT * FROM settings")}
        finally:
            con.close()
        keys = ("agency_name", "agent_name", "agency_phone", "tpmo_orgs", "tpmo_plans")
        return {k: s.get(k, "") for k in keys}

    def public_intake(self, body):
        kind = body.get("kind")
        if kind not in INTAKE_KINDS:
            raise ApiError(400, "Unknown intake type")
        answers = body.get("answers") or {}
        if not isinstance(answers, dict):
            raise ApiError(400, "Answers must be an object")
        answers = {str(k)[:60]: (v if isinstance(v, str) else json.dumps(v))[:20000] for k, v in answers.items()}
        name = (answers.get("name") or "").strip()
        if not name:
            raise ApiError(400, "Name is required")
        summary = (answers.get("reason_detail") or answers.get("reason") or answers.get("request_detail")
                   or answers.get("referral_reason") or "")[:300]
        con = connect()
        try:
            cur = con.execute(
                "INSERT INTO intakes(kind,name,email,phone,summary,data) VALUES (?,?,?,?,?,?)",
                (kind, name[:200], answers.get("email", "")[:200], answers.get("phone", "")[:60], summary,
                 json.dumps(answers, ensure_ascii=False)))
            con.commit()
            return {"ok": True, "id": cur.lastrowid}
        finally:
            con.close()

    # ---------- private API ----------
    def api(self, con, method, parts, q):
        if not parts:
            raise ApiError(404, "Not found")
        head = parts[0]

        if head == "dashboard" and method == "GET":
            return self.dashboard(con)
        if head == "search" and method == "GET":
            return self.global_search(con, q.get("q", ""))
        if head == "settings":
            if method == "GET":
                return {r["key"]: r["value"] for r in con.execute("SELECT * FROM settings") if not r["key"].startswith("_")}
            if method == "PUT":
                for k, v in self.read_json().items():
                    if k in SETTING_KEYS:
                        con.execute("INSERT OR REPLACE INTO settings VALUES (?,?)", (k, str(v)))
                return {"ok": True}
        if head == "backup":
            if method == "POST":
                return {"file": make_backup("manual"), "folder": BACKUP_DIR}
            if method == "GET":
                files = sorted(os.listdir(BACKUP_DIR), reverse=True)
                return {"folder": BACKUP_DIR, "files": files[:50]}
        if head == "users":
            return self.users_api(con, method, parts, q)
        if head == "audit" and method == "GET":
            return self.audit_list(con, q)
        if head == "restore" and method == "POST":
            out = self.restore(con, self.read_json(limit=600_000_000))
            audit(con, self.user, "restore", detail=f"Database restored from an encrypted backup (previous data kept as {out['safety_copy']})", ip=self.client_address[0])
            return out
        if head == "export" and method == "GET":
            out = {t: rows(con.execute(f"SELECT * FROM {t}")) for t in WRITABLE}
            out["exported_at"] = dt.datetime.now().isoformat()
            return out
        if head == "documents" and method == "POST" and len(parts) == 1:
            return self.document_upload(con, self.read_json(limit=60_000_000))
        if head == "plan_catalog" and parts[1:2] == ["import"] and method == "POST":
            return self.catalog_import(con, self.read_json(limit=60_000_000))
        if head == "plan_catalog" and parts[1:2] == ["summary"] and method == "GET":
            return rows(con.execute("SELECT year, state, COUNT(*) AS plans, COUNT(DISTINCT county) AS counties "
                                    "FROM plan_catalog GROUP BY year, state ORDER BY year DESC, state"))
        if head == "plan_catalog" and parts[1:2] == ["clear"] and method == "POST":
            b = self.read_json()
            con.execute("DELETE FROM plan_catalog WHERE year=?", (str(b.get("year", "")),))
            return {"ok": True}
        if head == "outlook":
            return self.outlook_api(con, method, parts[1:])
        if head in READ_ONLY and method == "GET" and len(parts) == 1:
            return self.read_only_list(con, head, q)
        if head == "t65" and method == "GET":
            return turning_65(con, int(q.get("months", 7)))
        if head == "intakes" and len(parts) == 3 and parts[2] == "convert" and method == "POST":
            return self.convert_intake(con, int(parts[1]), self.read_json())
        if head == "cases" and len(parts) == 2 and method == "GET":
            return self.case_detail(con, int(parts[1]))
        if head == "cases" and len(parts) == 3 and parts[2] == "enroll" and method == "POST":
            return self.record_enrollment(con, int(parts[1]), self.read_json())
        if head == "clients" and len(parts) == 2 and method == "GET":
            return self.client_detail(con, int(parts[1]))

        if head not in WRITABLE:
            raise ApiError(404, "Not found")
        table = head

        if method == "GET" and len(parts) == 1:
            return self.list_rows(con, table, q)
        if method == "GET" and len(parts) == 2:
            r = con.execute(f"SELECT * FROM {table} WHERE id=?", (int(parts[1]),)).fetchone()
            if not r:
                raise ApiError(404, "Not found")
            return dict(r)
        if method == "POST" and len(parts) == 1:
            data = self.clean(table, self.read_json())
            if not data:
                raise ApiError(400, "Nothing to save")
            cols = ",".join(data)
            qs = ",".join("?" * len(data))
            cur = con.execute(f"INSERT INTO {table}({cols}) VALUES ({qs})", list(data.values()))
            self.touch(con, table, data)
            if table == "appointments":
                con.execute("UPDATE appointments SET updated_at=datetime('now','localtime') WHERE id=?", (cur.lastrowid,))
                outlook_sync.nudge()
            return dict(con.execute(f"SELECT * FROM {table} WHERE id=?", (cur.lastrowid,)).fetchone())
        if method == "PUT" and len(parts) == 2:
            rid = int(parts[1])
            data = self.clean(table, self.read_json())
            if data:
                sets = ",".join(f"{c}=?" for c in data)
                if table == "appointments":
                    sets += ",updated_at=datetime('now','localtime')"
                    outlook_sync.nudge()
                if table == "cases":
                    sets += ",updated_at=datetime('now','localtime')"
                    # keep the completion date in step with the status (board drags, the stepper, Edit...)
                    if "status" in data and "completed_at" not in data:
                        sets += (",completed_at=COALESCE(completed_at, date('now','localtime'))"
                                 if data["status"] in ("enrolled", "closed", "lost") else ",completed_at=NULL")
                con.execute(f"UPDATE {table} SET {sets} WHERE id=?", list(data.values()) + [rid])
            row = con.execute(f"SELECT * FROM {table} WHERE id=?", (rid,)).fetchone()
            if not row:
                raise ApiError(404, "Not found")
            self.touch(con, table, dict(row))
            return dict(row)
        if method == "DELETE" and len(parts) == 2:
            rid = int(parts[1])
            row = con.execute(f"SELECT * FROM {table} WHERE id=?", (rid,)).fetchone()
            self._deleted_row = dict(row) if row else None
            if table == "documents" and row and (row["retain_until"] or "") > dt.date.today().isoformat():
                if q.get("force") != "1" or (self.user and self.user["role"] != "owner"):
                    raise ApiError(409, f"This document must be kept until {row['retain_until']}. "
                                        "Only the agency owner can delete it early.")
            con.execute(f"DELETE FROM {table} WHERE id=?", (rid,))
            if table == "appointments":
                outlook_sync.nudge()
            if row:
                self.touch(con, table, dict(row))
            return {"ok": True}
        raise ApiError(405, "Method not allowed")

    # ---------- documents (kept inside the database, so backups include them) ----------
    DOC_MAX = 40 * 1024 * 1024

    def document_upload(self, con, b):
        try:
            data = base64.b64decode(b.get("data") or "", validate=True)
        except ValueError:
            raise ApiError(400, "The file couldn't be read")
        if not data:
            raise ApiError(400, "The file is empty")
        if len(data) > self.DOC_MAX:
            raise ApiError(413, "Files up to 40 MB can be stored. For long call recordings, save a link to your recording system instead.")
        name = re.sub(r"[\\/:*?\"<>|\x00-\x1f]", "_", (b.get("name") or "document").strip())[:150] or "document"
        meta = self.clean("documents", b)
        meta.setdefault("retain_until", "")
        if not meta["retain_until"]:
            d = dt.date.today()
            meta["retain_until"] = d.replace(year=d.year + 10).isoformat() if not (d.month == 2 and d.day == 29) else f"{d.year + 10}-02-28"
        meta.update(name=name, mime=(b.get("mime") or mimetypes.guess_type(name)[0] or "application/octet-stream")[:100],
                    size=len(data), sha256=hashlib.sha256(data).hexdigest(),
                    uploaded_by=(self.user or {}).get("name") or "")
        cols = list(meta)
        cur = con.execute(f"INSERT INTO documents({','.join(cols)}) VALUES ({','.join('?' * len(cols))})", [meta[c] for c in cols])
        con.execute("INSERT INTO document_files(id, data) VALUES (?,?)", (cur.lastrowid, sqlite3.Binary(data)))
        return dict(con.execute("SELECT * FROM documents WHERE id=?", (cur.lastrowid,)).fetchone())

    def document_file(self, con, did):
        try:
            d = con.execute("SELECT * FROM documents WHERE id=?", (did,)).fetchone()
            f = con.execute("SELECT data FROM document_files WHERE id=?", (did,)).fetchone()
            if not d or not f:
                raise ApiError(404, "Document not found")
            cid, cname = record_owner(con, "documents", did, dict(d))
            audit(con, self.user, "view", "documents", did, cid, cname, f"Opened file: {d['name']}", self.client_address[0])
            con.commit()
        finally:
            con.close()
        data = bytes(f["data"])
        safe = re.sub(r'[^A-Za-z0-9._ -]', "_", d["name"])
        self.send_response(200)
        self.send_header("Content-Type", d["mime"] or "application/octet-stream")
        self.send_header("Content-Disposition", f'{"inline" if self.path.endswith("inline=1") else "attachment"}; filename="{safe}"')
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "sandbox")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    # ---------- CMS plan data (landscape files), mapped in the browser ----------
    CATALOG_COLS = ("year", "state", "county", "carrier", "plan_name", "plan_type", "contract_id", "plan_id", "segment_id",
                    "premium", "drug_deductible", "moop", "stars", "snp")

    def catalog_import(self, con, b):
        year = str(b.get("year") or "").strip()
        if not re.match(r"^20\d\d$", year):
            raise ApiError(400, "Choose the plan year")
        items = b.get("rows") or []
        if b.get("replace"):
            states = sorted({(x.get("state") or "").upper() for x in items})
            con.executemany("DELETE FROM plan_catalog WHERE year=? AND state=?", [(year, st) for st in states])
        vals = []
        for x in items[:50000]:
            x = dict(x, year=year, state=(x.get("state") or "").upper()[:2])
            vals.append([str(x.get(c) if x.get(c) is not None else "")[:200] for c in self.CATALOG_COLS])
        con.executemany(f"INSERT INTO plan_catalog({','.join(self.CATALOG_COLS)}) VALUES ({','.join('?' * len(self.CATALOG_COLS))})", vals)
        return {"added": len(vals)}

    def read_only_list(self, con, table, q):
        where, args = [], []
        if table == "outlook_events":
            if q.get("from"):
                where.append('"end" > ?'); args.append(q["from"])
            if q.get("to"):
                where.append("start < ?"); args.append(q["to"])
        if table == "plan_catalog":
            for k in ("year", "state", "plan_type"):
                if q.get(k):
                    where.append(f"{k}=?"); args.append(q[k])
            if q.get("county"):
                where.append("(LOWER(county)=LOWER(?) OR county='')"); args.append(q["county"])
            for word in (q.get("q") or "").split():
                where.append("(" + " OR ".join(f"{c} LIKE ?" for c in SEARCH_COLS["plan_catalog"]) + ")")
                args += [f"%{word}%"] * len(SEARCH_COLS["plan_catalog"])
        sql = f"SELECT * FROM {table}" + (" WHERE " + " AND ".join(where) if where else "")
        sql += f" ORDER BY {READ_ONLY[table]} LIMIT {min(int(q.get('limit', 500)), 5000)}"
        return rows(con.execute(sql, args))

    # ---------- Outlook / Microsoft 365 ----------
    def outlook_api(self, con, method, parts):
        action = parts[0] if parts else "status"
        owner_ok = not self.user or self.user["role"] == "owner"
        try:
            if action == "status" and method == "GET":
                return outlook_sync.status(con)
            if action == "sync" and method == "POST":
                try:
                    out = outlook_sync.sync(con)
                except outlook_sync.SyncError as e:
                    con.rollback()
                    outlook_sync._set(con, "_outlook_error", str(e))
                    con.commit()
                    raise
                return dict(out, status=outlook_sync.status(con))
            if not owner_ok:
                raise ApiError(403, "Only the agency owner can connect or disconnect Outlook")
            if action == "connect" and method == "POST":
                return outlook_sync.start_sign_in(con)
            if action == "poll" and method == "POST":
                return outlook_sync.poll_sign_in(con)
            if action == "disconnect" and method == "POST":
                audit(con, self.user, "settings", detail="Outlook calendar disconnected", ip=self.client_address[0])
                return outlook_sync.disconnect(con)
        except outlook_sync.SyncError as e:
            raise ApiError(502, str(e))
        raise ApiError(404, "Not found")

    def users_api(self, con, method, parts, q):
        ip = self.client_address[0]
        cols = "id, name, username, role, npn, active, last_login, created_at"
        if method == "GET":
            return rows(con.execute(f"SELECT {cols} FROM users ORDER BY active DESC, name"))
        b = self.read_json()
        if not auth_enabled(con):
            raise ApiError(409, "Turn on logins first (create the owner account)")
        if method == "POST" and len(parts) == 1:
            name, username, pin, role = (b.get("name") or "").strip(), (b.get("username") or "").strip(), str(b.get("pin") or ""), b.get("role")
            if not name or not re.match(r"^[A-Za-z0-9._-]{2,32}$", username):
                raise ApiError(400, "Enter a name and a user name (letters, numbers, dot, dash)")
            if role not in ROLES:
                raise ApiError(400, "Choose a role")
            if not valid_pin(pin):
                raise ApiError(400, "Use a PIN of 4-12 digits or a password of at least 6 characters")
            if con.execute("SELECT 1 FROM users WHERE username=? COLLATE NOCASE", (username,)).fetchone():
                raise ApiError(409, "That user name is taken")
            cur = con.execute("INSERT INTO users(name,username,role,npn,pin_hash) VALUES (?,?,?,?,?)", (name, username, role, (b.get("npn") or "").strip(), hash_pin(pin)))
            audit(con, self.user, "user_added", "users", cur.lastrowid, detail=f"{name} · {ROLE_LABEL[role]}", ip=ip)
            return dict(con.execute(f"SELECT {cols} FROM users WHERE id=?", (cur.lastrowid,)).fetchone())
        if method == "PUT" and len(parts) == 2:
            uid = int(parts[1])
            u = con.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
            if not u:
                raise ApiError(404, "Not found")
            role = b.get("role", u["role"]); active = int(b.get("active", u["active"]))
            if role not in ROLES:
                raise ApiError(400, "Choose a role")
            owners = con.execute("SELECT COUNT(*) FROM users WHERE role='owner' AND active=1 AND id!=?", (uid,)).fetchone()[0]
            if (u["role"] == "owner" and u["active"]) and (role != "owner" or not active) and owners == 0:
                raise ApiError(400, "Keep at least one active owner account")
            name = (b.get("name") or u["name"]).strip()
            con.execute("UPDATE users SET name=?, role=?, active=?, npn=? WHERE id=?", (name, role, active, (b.get("npn", u["npn"]) or "").strip(), uid))
            changes = []
            if b.get("pin"):
                if not valid_pin(b["pin"]):
                    raise ApiError(400, "Use a PIN of 4-12 digits or a password of at least 6 characters")
                con.execute("UPDATE users SET pin_hash=? WHERE id=?", (hash_pin(str(b["pin"])), uid))
                changes.append("PIN reset")
            if role != u["role"]:
                changes.append(f"role -> {ROLE_LABEL[role]}")
            if active != u["active"]:
                changes.append("reactivated" if active else "deactivated")
            if not active or role != u["role"] or b.get("pin"):
                with _auth_lock:       # sign them out everywhere
                    for t in [t for t, sv in SESSIONS.items() if sv["uid"] == uid]:
                        SESSIONS.pop(t, None)
            audit(con, self.user, "user_changed", "users", uid, detail=f"{name}: {', '.join(changes) or 'details'}", ip=ip)
            return dict(con.execute(f"SELECT {cols} FROM users WHERE id=?", (uid,)).fetchone())
        raise ApiError(405, "Method not allowed")

    def audit_list(self, con, q):
        where, args = [], []
        for k, col in (("user_id", "user_id"), ("client_id", "client_id"), ("action", "action")):
            if q.get(k):
                where.append(f"{col}=?"); args.append(q[k])
        if q.get("from"):
            where.append("at >= ?"); args.append(q["from"])
        if q.get("to"):
            where.append("at < ?"); args.append(q["to"])
        if q.get("q"):
            where.append("(client_name LIKE ? OR user_name LIKE ? OR detail LIKE ?)"); args += [f"%{q['q']}%"] * 3
        limit = min(int(q.get("limit") or 500), 20000)
        sql = "SELECT * FROM audit_log" + (" WHERE " + " AND ".join(where) if where else "") + f" ORDER BY id DESC LIMIT {limit}"
        return rows(con.execute(sql, args))

    @staticmethod
    def clean(table, body):
        out = {}
        for c in WRITABLE[table]:
            if c in body:
                v = body[c]
                if isinstance(v, (list, dict)):
                    v = json.dumps(v, ensure_ascii=False)
                if v == "" and c.endswith("_id"):
                    v = None
                if c == "mbi" and isinstance(v, str):
                    v = v.replace("-", "").replace(" ", "").upper()
                out[c] = v
        return out

    @staticmethod
    def touch(con, table, data):
        cid = data.get("case_id")
        if table in ("tasks", "activities") and cid:
            con.execute("UPDATE cases SET updated_at=datetime('now','localtime') WHERE id=?", (cid,))

    def list_rows(self, con, table, q):
        where, args = [], []
        text = q.get("q", "").strip()
        alias = "c." if table == "cases" else ("p." if table == "policies" else "")
        if text and table in SEARCH_COLS:
            for word in text.split():
                like = f"%{word}%"
                where.append("(" + " OR ".join(f"{alias}{c} LIKE ?" for c in SEARCH_COLS[table]) + ")")
                args += [like] * len(SEARCH_COLS[table])
        for key in ("status", "kind", "case_id", "client_id", "plan_type", "priority", "campaign_id", "activity_id"):
            if key in q and q[key] != "" and key in WRITABLE[table]:
                where.append(f"{alias}{key}=?")
                args.append(q[key])
        sql = f"SELECT * FROM {table}"
        order = ORDER[table]
        if table == "cases":
            sql = ("SELECT c.*, cl.name AS client_name, cl.dob AS client_dob, "
                   "(SELECT COUNT(*) FROM tasks t WHERE t.case_id=c.id) AS task_count, "
                   "(SELECT COUNT(*) FROM tasks t WHERE t.case_id=c.id AND t.status='done') AS tasks_done, "
                   "(SELECT MAX(date) FROM activities a WHERE a.case_id=c.id) AS last_activity "
                   "FROM cases c LEFT JOIN clients cl ON cl.id=c.client_id")
            order = "c.updated_at DESC"
        if table == "policies":
            sql = "SELECT p.*, cl.name AS client_name FROM policies p LEFT JOIN clients cl ON cl.id=p.client_id"
            order = "p.effective_date DESC, p.id DESC"
        if table == "appointments":           # date range: ?from=YYYY-MM-DD&to=YYYY-MM-DD (to is exclusive)
            if q.get("from"):
                where.append("start >= ?"); args.append(q["from"])
            if q.get("to"):
                where.append("start < ?"); args.append(q["to"])
        if where:
            sql += " WHERE " + " AND ".join(where)
        sql += f" ORDER BY {order} LIMIT {min(int(q.get('limit', 1000)), 5000)}"
        return rows(con.execute(sql, args))

    def case_detail(self, con, cid):
        c = con.execute(
            "SELECT c.*, cl.name AS client_name FROM cases c LEFT JOIN clients cl ON cl.id=c.client_id "
            "WHERE c.id=?", (cid,)).fetchone()
        if not c:
            raise ApiError(404, "Case not found")
        c = dict(c)
        c["tasks"] = rows(con.execute("SELECT * FROM tasks WHERE case_id=? ORDER BY status='done', sort, id", (cid,)))
        c["activities"] = rows(con.execute("SELECT * FROM activities WHERE case_id=? ORDER BY date DESC, id DESC", (cid,)))
        c["intakes"] = rows(con.execute("SELECT * FROM intakes WHERE case_id=?", (cid,)))
        c["policies"] = rows(con.execute("SELECT * FROM policies WHERE case_id=? ORDER BY id DESC", (cid,)))
        c["recommendations"] = rows(con.execute("SELECT * FROM recommendations WHERE case_id=? ORDER BY date DESC, id DESC", (cid,)))
        c["documents"] = rows(con.execute("SELECT * FROM documents WHERE case_id=? ORDER BY uploaded_at DESC, id DESC", (cid,)))
        if self.user and self.user["role"] == "assistant":
            c["recommendations"] = []
            c["recs_hidden"] = True
        c["client"] = None
        if c.get("client_id"):
            cl = con.execute("SELECT * FROM clients WHERE id=?", (c["client_id"],)).fetchone()
            c["client"] = dict(cl) if cl else None
            if cl:
                c["client_policies"] = rows(con.execute(
                    "SELECT * FROM policies WHERE client_id=? ORDER BY effective_date DESC", (c["client_id"],)))
        return c

    def client_detail(self, con, cid):
        c = con.execute("SELECT * FROM clients WHERE id=?", (cid,)).fetchone()
        if not c:
            raise ApiError(404, "Not found")
        c = dict(c)
        c["documents"] = rows(con.execute("SELECT * FROM documents WHERE client_id=? ORDER BY uploaded_at DESC, id DESC", (cid,)))
        c["messages"] = rows(con.execute("SELECT * FROM messages WHERE client_id=? ORDER BY sent_at DESC, id DESC LIMIT 100", (cid,)))
        c["cases"] = rows(con.execute("SELECT * FROM cases WHERE client_id=? ORDER BY updated_at DESC", (cid,)))
        c["intakes"] = rows(con.execute("SELECT * FROM intakes WHERE client_id=? ORDER BY submitted_at DESC", (cid,)))
        c["policies"] = rows(con.execute("SELECT * FROM policies WHERE client_id=? ORDER BY effective_date DESC", (cid,)))
        return c

    # Which case type an intake becomes, from the answer to "What can we help with?"
    @staticmethod
    def case_kind_for(it, answers):
        if it["kind"] == "service":
            return "service"
        reason = (answers.get("reason") or answers.get("referral_reason") or "").lower()
        interest = (answers.get("interested_in") or "").lower()
        if "65" in reason or "new to medicare" in reason or "retir" in reason or "employer" in reason:
            return "new_to_medicare"
        if "supplement" in reason or "medigap" in reason or ("medigap" in interest and "advantage" not in interest):
            return "medigap"
        if "drug" in reason and "plan" in reason:
            return "part_d"
        if "review" in reason:
            return "annual_review"
        return "plan_change"

    STARTER = {
        "new_to_medicare": ["Confirm Part A / Part B status and effective dates",
                            "Get Scope of Appointment signed (48 h before a personal meeting)",
                            "Collect drug list, pharmacy and doctors", "Compare plans for the client's ZIP",
                            "Meeting: review options, read TPMO disclaimer", "Submit application",
                            "Confirm enrollment and ID card", "Set 90-day check-in"],
        "plan_change": ["Confirm election period (AEP / MA-OEP / SEP) and document the reason",
                        "Get Scope of Appointment signed", "Update drug list and doctors",
                        "Compare current plan with alternatives", "Submit change", "Confirm new plan and ID card"],
        "annual_review": ["Review the Annual Notice of Change with the client", "Update drug list and doctors",
                          "Re-run plan comparison", "Document decision (keep or change)"],
        "medigap": ["Check Medigap open enrollment or guaranteed-issue rights",
                    "Collect health questions if underwriting applies", "Quote plans (e.g. G, N, High-deductible G)",
                    "Pair with a Part D plan if needed", "Submit application", "Confirm policy and effective date"],
        "part_d": ["Collect drug list and pharmacy", "Compare Part D plans", "Get Scope of Appointment signed",
                   "Submit enrollment", "Confirm plan"],
        "service": ["Review the request", "Contact the carrier / Medicare if needed", "Update the client",
                    "Close out and note the outcome"],
    }
    # First appointment for each case type: (kind, minutes). Service requests get none.
    FIRST_APPT = {"new_to_medicare": ("consultation", 60), "plan_change": ("plan_review", 45),
                  "annual_review": ("annual_review", 30), "medigap": ("consultation", 60), "part_d": ("plan_review", 45)}
    CASE_LABEL = {"new_to_medicare": "New to Medicare", "plan_change": "Plan change", "annual_review": "Annual review",
                  "medigap": "Medicare Supplement", "part_d": "Part D", "service": "Service request"}

    # Intake answers copied into the case notes (client details go on the client record instead)
    NOTE_FIELDS = (("reason", "Reason"), ("referral_reason", "Reason"), ("reason_detail", "Details"),
                   ("referral_detail", "Details"), ("request_type", "Request"), ("request_detail", "Details"),
                   ("current_coverage", "Current coverage"), ("current_carrier", "Carrier"), ("current_plan", "Plan"),
                   ("employer_coverage_end", "Employer coverage ends"), ("move_date", "Moved"),
                   ("interested_in", "Interested in"), ("doctors", "Doctors"), ("prescriptions", "Prescriptions"),
                   ("pharmacy", "Pharmacy"), ("conditions", "Conditions"), ("tobacco", "Tobacco"),
                   ("meeting_preference", "Meeting"), ("preferred_dates", "Availability"), ("best_time", "Best time"),
                   ("referrer_org", "Referred by (organization)"), ("referrer_relationship", "Referrer relationship"),
                   ("beneficiary_aware", "Agreed to be contacted"), ("paper_consent", "Paper form"))

    def convert_intake(self, con, iid, body):
        it = con.execute("SELECT * FROM intakes WHERE id=?", (iid,)).fetchone()
        if not it:
            raise ApiError(404, "Intake not found")
        it = dict(it)
        answers = json.loads(it["data"] or "{}")
        # A referral intake is about the beneficiary, not the person who sent it
        bname = answers.get("beneficiary_name") if it["kind"] == "referral" else None
        cname = bname or it["name"]
        client_id = body.get("client_id") or it.get("client_id")
        if not client_id:
            ptc = answers.get("permission_to_contact")
            cur = con.execute(
                "INSERT INTO clients(name,kind,email,phone,dob,address,zip,county,mbi,part_a_date,part_b_date,"
                "medicaid,language,preferred_contact,authorized_rep,ptc_date,notes) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (cname, "client" if it["kind"] == "service" else "prospect",
                 answers.get("beneficiary_email" if bname else "email", ""),
                 answers.get("beneficiary_phone" if bname else "phone", ""),
                 answers.get("dob", ""), answers.get("address", ""), answers.get("zip", ""), answers.get("county", ""),
                 (answers.get("mbi") or "").replace("-", "").upper(), answers.get("part_a_date", ""),
                 answers.get("part_b_date", ""), answers.get("medicaid", ""), answers.get("language", ""),
                 answers.get("preferred_contact", ""), answers.get("authorized_rep", ""),
                 it["submitted_at"][:10] if ptc else "",
                 f"Created from intake #{iid}" + (f" (referred by {it['name']})" if bname else "")))
            client_id = cur.lastrowid
            # where the lead came from (for Outreach -> Lead sources)
            src = (answers.get("how_heard") or "").strip()
            if it["kind"] == "referral":
                src = "Referral: " + (answers.get("referrer_org") or answers.get("referrer_relationship") or it["name"] or "").strip()
            elif answers.get("import_source") and not src:
                src = ""
            if src:
                con.execute("UPDATE clients SET lead_source=? WHERE id=?", (src[:120], client_id))
        kind = body.get("kind") or self.case_kind_for(it, answers)
        if kind not in self.STARTER:
            kind = "plan_change"
        title = body.get("title") or f"{cname} - {self.CASE_LABEL[kind]}"
        desc_lines = []
        for k, label in self.NOTE_FIELDS:
            v = (answers.get(k) or "").strip()
            if v:
                v = v.replace("\n", "; ")
                desc_lines.append(f"{label}: {v}")
        if answers.get("import_source"):
            desc_lines.append(f"Source: {answers['import_source']}")
        soa_signed = answers.get("soa_signature") and answers.get("soa_products")
        cur = con.execute(
            "INSERT INTO cases(title,kind,status,priority,client_id,agent,appointment_at,appointment_type,"
            "soa_signed_at,soa_products,soa_method,description,goals) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (title, kind, "new", answers.get("urgency") or body.get("priority") or "normal", client_id,
             body.get("agent", ""), "", answers.get("meeting_preference", "").lower().replace(" ", "_")
             if answers.get("meeting_preference", "") in ("Phone", "In person", "Video") else "",
             (answers.get("soa_signed_on") or it["submitted_at"]).replace(" ", "T")[:16] if soa_signed else "",
             answers.get("soa_products", "") if soa_signed else "",
             "Intake form (e-signature)" if soa_signed else "",
             "\n".join(desc_lines), answers.get("priorities", "")))
        cid = cur.lastrowid
        for i, t in enumerate(self.STARTER[kind]):
            if soa_signed and t.startswith("Get Scope of Appointment"):
                continue
            con.execute("INSERT INTO tasks(case_id,title,sort) VALUES (?,?,?)", (cid, t, i))
        # Ready to book: the new case goes on the calendar's "To schedule" list - unless it's a
        # referral the person hasn't agreed to (they must not be called) or a quick service request
        appt = self.FIRST_APPT.get(kind)
        if appt and not (it["kind"] == "referral" and not str(answers.get("beneficiary_aware", "")).startswith("Yes")):
            con.execute("INSERT INTO appointments(client_id,case_id,kind,status,duration,room,notes) VALUES (?,?,?,?,?,?,?)",
                        (client_id, cid, appt[0], "waiting", appt[1],
                         {"phone": "Phone", "video": "Video", "in_person": "Office"}.get(
                             (answers.get("meeting_preference") or "").lower().replace(" ", "_"), ""),
                         f"From intake #{iid}" + (f" · prefers {answers['preferred_dates']}" if answers.get("preferred_dates") else "")))
        con.execute("UPDATE intakes SET status='accepted', client_id=?, case_id=? WHERE id=?", (client_id, cid, iid))
        return {"case_id": cid, "client_id": client_id}

    def record_enrollment(self, con, cid, body):
        """Application submitted: add the policy (pending), log it, and move the case forward."""
        c = con.execute("SELECT * FROM cases WHERE id=?", (cid,)).fetchone()
        if not c:
            raise ApiError(404, "Case not found")
        if not c["client_id"]:
            raise ApiError(400, "Link the case to a client first")
        pol = self.clean("policies", body)
        pol.update({"client_id": c["client_id"], "case_id": cid})
        pol.setdefault("status", "pending")
        cols = ",".join(pol)
        cur = con.execute(f"INSERT INTO policies({cols}) VALUES ({','.join('?' * len(pol))})", list(pol.values()))
        con.execute(
            "INSERT INTO activities(case_id,kind,date,summary,outcome) VALUES (?,?,?,?,?)",
            (cid, "enrollment", dt.date.today().isoformat(),
             f"Application submitted: {pol.get('carrier', '')} {pol.get('plan_name', '')} ({pol.get('plan_type', '')})".strip(),
             f"Effective {pol.get('effective_date') or 'TBD'}" + (f" · confirmation {pol['confirmation']}" if pol.get("confirmation") else "")))
        new_status = "enrolled" if pol["status"] == "active" else "submitted"
        con.execute("UPDATE cases SET status=?, effective_date=COALESCE(NULLIF(?,''),effective_date), "
                    "election_period=COALESCE(NULLIF(?,''),election_period), updated_at=datetime('now','localtime') WHERE id=?",
                    (new_status, pol.get("effective_date", ""), body.get("election_period", ""), cid))
        con.execute("UPDATE clients SET kind='client' WHERE id=? AND kind='prospect'", (c["client_id"],))
        # expected commission for the plan year (first year in Medicare / first enrollment = initial)
        kind, cents = expected_commission(con, pol.get("plan_type"), pol.get("premium"), c["kind"] == "new_to_medicare")
        if cents:
            year = int((pol.get("effective_date") or dt.date.today().isoformat())[:4])
            con.execute("INSERT INTO commissions(policy_id,client_id,carrier,plan_type,kind,year,expected_cents,agent,notes) VALUES (?,?,?,?,?,?,?,?,?)",
                        (cur.lastrowid, c["client_id"], pol.get("carrier"), pol.get("plan_type"), kind, year, cents, c["agent"],
                         "Expected from your commission rates"))
        return {"policy_id": cur.lastrowid, "status": new_status, "commission_cents": cents}

    def dashboard(self, con):
        one = lambda sql, *a: con.execute(sql, a).fetchone()[0]
        today = dt.date.today().isoformat()
        week = (dt.date.today() + dt.timedelta(days=7)).isoformat()
        upcoming = rows(con.execute(
            "SELECT c.id, c.title, c.appointment_at, c.appointment_type, c.soa_signed_at, c.soa_products, "
            "cl.name AS client_name FROM cases c LEFT JOIN clients cl ON cl.id=c.client_id "
            "WHERE c.appointment_at!='' AND c.appointment_at IS NOT NULL AND substr(c.appointment_at,1,10)>=? "
            "AND c.status NOT IN ('enrolled','closed','lost') ORDER BY c.appointment_at LIMIT 12", (today,)))
        return {
            "counts": {
                "new_intakes": one("SELECT COUNT(*) FROM intakes WHERE status='new'"),
                "open_cases": one("SELECT COUNT(*) FROM cases WHERE status NOT IN ('enrolled','closed','lost')"),
                "appointments_week": one("SELECT COUNT(*) FROM cases WHERE substr(appointment_at,1,10) BETWEEN ? AND ? "
                                         "AND status NOT IN ('enrolled','closed','lost')", today, week),
                "open_tasks": one("SELECT COUNT(*) FROM tasks WHERE status!='done'"),
                "overdue_tasks": one("SELECT COUNT(*) FROM tasks WHERE status!='done' AND due_date!='' AND due_date<?", today),
                "clients": one("SELECT COUNT(*) FROM clients WHERE kind IN ('client','prospect')"),
                "active_policies": one("SELECT COUNT(*) FROM policies WHERE status='active'"),
                "pending_policies": one("SELECT COUNT(*) FROM policies WHERE status='pending'"),
            },
            "pipeline": {r["status"]: r["n"] for r in con.execute("SELECT status, COUNT(*) AS n FROM cases GROUP BY status")},
            "weekly": self.weekly_intakes(con),
            "intakes": rows(con.execute("SELECT id,kind,name,summary,submitted_at FROM intakes WHERE status='new' "
                                        "ORDER BY submitted_at DESC LIMIT 6")),
            "appointments": upcoming,
            "due_soon": rows(con.execute(
                "SELECT t.*, c.title AS case_title FROM tasks t JOIN cases c ON c.id=t.case_id "
                "WHERE t.status!='done' AND t.due_date!='' AND t.due_date IS NOT NULL AND t.due_date<=? "
                "ORDER BY t.due_date LIMIT 10", (week,))),
            "t65": turning_65(con)[:8],
            "pending_policies": rows(con.execute(
                "SELECT p.*, cl.name AS client_name FROM policies p LEFT JOIN clients cl ON cl.id=p.client_id "
                "WHERE p.status='pending' ORDER BY p.effective_date LIMIT 8")),
        }

    @staticmethod
    def weekly_intakes(con, weeks=8):
        """Intakes received per week (Monday start) for the last N weeks, oldest first."""
        today = dt.date.today()
        start = today - dt.timedelta(days=today.weekday()) - dt.timedelta(weeks=weeks - 1)
        counts = [0] * weeks
        for r in con.execute("SELECT submitted_at FROM intakes WHERE submitted_at >= ?", (start.isoformat(),)):
            d = parse_date(r["submitted_at"])
            if d:
                i = (d - start).days // 7
                if 0 <= i < weeks:
                    counts[i] += 1
        return [{"week": (start + dt.timedelta(weeks=i)).isoformat(), "count": c} for i, c in enumerate(counts)]

    def global_search(self, con, text):
        text = text.strip()
        if not text:
            return {}
        return {t: self.list_rows(con, t, {"q": text, "limit": "8"}) for t in ("clients", "cases", "intakes", "policies")}


def lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return "your-computer-ip"


def main():
    ap = argparse.ArgumentParser(description="Argent Intake local server")
    ap.add_argument("--port", type=int, default=APP_PORT)
    ap.add_argument("--lan", action="store_true", help="allow intake forms from other devices on your network")
    ap.add_argument("--no-browser", action="store_true")
    args = ap.parse_args()

    init_db()
    daily_backup()
    outlook_sync.start_background(connect)
    host = "0.0.0.0" if args.lan else "127.0.0.1"
    try:
        httpd = ThreadingHTTPServer((host, args.port), Handler)
    except OSError:
        print(f"Port {args.port} is already in use - Argent Intake may already be running.")
        print(f"Opening http://127.0.0.1:{args.port} in your browser.")
        if not args.no_browser:
            webbrowser.open(f"http://127.0.0.1:{args.port}")
        if getattr(sys, "frozen", False):
            try:
                input("Press Enter to close this window.")
            except EOFError:
                pass
        return
    url = f"http://127.0.0.1:{args.port}"
    print("=" * 60)
    print(" Argent Intake is running")
    print(f" Open:      {url}")
    if args.lan:
        print(f" Intake form for other devices: http://{lan_ip()}:{args.port}/intake")
        print(" (Other devices can ONLY see the intake form.)")
    print(f" Data file: {DB_PATH}")
    print(" Close this window or press Ctrl+C to stop.")
    print("=" * 60)
    if not args.no_browser:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
