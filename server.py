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
import datetime as dt
import json
import mimetypes
import os
import socket
import sqlite3
import sys
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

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
  status TEXT DEFAULT 'new',            -- new | contacted | appointment | submitted | enrolled | lost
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

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE INDEX IF NOT EXISTS ix_cases_client ON cases(client_id);
CREATE INDEX IF NOT EXISTS ix_policies_client ON policies(client_id);
CREATE INDEX IF NOT EXISTS ix_intakes_status ON intakes(status);
"""

# Columns the API may write, per table. Anything else is ignored.
WRITABLE = {
    "clients": ["name", "kind", "email", "phone", "dob", "address", "zip", "county", "mbi", "part_a_date",
                "part_b_date", "medicaid", "language", "preferred_contact", "authorized_rep", "ptc_date", "notes"],
    "cases": ["title", "kind", "status", "priority", "client_id", "agent", "appointment_at", "appointment_type",
              "soa_signed_at", "soa_products", "soa_method", "election_period", "effective_date", "follow_up",
              "description", "goals", "lost_reason"],
    "tasks": ["case_id", "title", "status", "assignee", "due_date", "sort"],
    "activities": ["case_id", "kind", "date", "summary", "direction", "duration_min", "recorded",
                   "disclaimer_read", "outcome", "next_steps"],
    "intakes": ["kind", "status", "name", "email", "phone", "summary", "data", "client_id", "case_id"],
    "policies": ["client_id", "case_id", "carrier", "plan_name", "plan_type", "plan_id", "effective_date",
                 "end_date", "status", "confirmation", "premium", "notes"],
    "appointments": ["client_id", "case_id", "title", "kind", "status", "start", "end", "duration", "room", "notes"],
}
SEARCH_COLS = {
    "clients": ["name", "email", "phone", "zip", "county", "mbi", "notes"],
    "cases": ["title", "description", "goals", "agent", "election_period"],
    "intakes": ["name", "email", "phone", "summary", "data"],
    "policies": ["carrier", "plan_name", "plan_id", "confirmation", "notes"],
    "activities": ["summary", "outcome", "next_steps"],
    "appointments": ["title", "notes", "room"],
}
ORDER = {
    "clients": "name COLLATE NOCASE",
    "cases": "updated_at DESC",
    "tasks": "status='done', sort, id",
    "activities": "date DESC, id DESC",
    "intakes": "submitted_at DESC",
    "policies": "effective_date DESC, id DESC",
    "appointments": "start IS NULL, start, id",
}
SETTING_KEYS = ("agency_name", "agent_name", "agent_npn", "agency_phone", "agency_email", "states",
                "tpmo_orgs", "tpmo_plans", "carriers", "seeded",
                # scheduling (same settings as MeridianDesk)
                "sched_hours", "sched_slot", "sched_days", "sched_rooms", "sched_durations")

INTAKE_KINDS = ("beneficiary", "referral", "service")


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
    # migrations for databases created by earlier versions go here (ALTER TABLE ... ADD COLUMN)
    defaults = {"agency_name": "My Medicare Agency", "agent_name": "", "tpmo_orgs": "", "tpmo_plans": "",
                "carriers": "Aetna, Anthem, Cigna, Humana, Mutual of Omaha, UnitedHealthcare, Wellcare"}
    for k, v in defaults.items():
        con.execute("INSERT OR IGNORE INTO settings VALUES (?,?)", (k, v))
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
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 5_000_000:
            raise ApiError(413, "Request too large")
        raw = self.rfile.read(n) if n else b"{}"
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

            con = connect()
            try:
                result = self.api(con, method, parts[1:], q)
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
                return {r["key"]: r["value"] for r in con.execute("SELECT * FROM settings")}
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
        if head == "export" and method == "GET":
            out = {t: rows(con.execute(f"SELECT * FROM {t}")) for t in WRITABLE}
            out["exported_at"] = dt.datetime.now().isoformat()
            return out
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
            return dict(con.execute(f"SELECT * FROM {table} WHERE id=?", (cur.lastrowid,)).fetchone())
        if method == "PUT" and len(parts) == 2:
            rid = int(parts[1])
            data = self.clean(table, self.read_json())
            if data:
                sets = ",".join(f"{c}=?" for c in data)
                if table == "cases":
                    sets += ",updated_at=datetime('now','localtime')"
                con.execute(f"UPDATE {table} SET {sets} WHERE id=?", list(data.values()) + [rid])
            row = con.execute(f"SELECT * FROM {table} WHERE id=?", (rid,)).fetchone()
            if not row:
                raise ApiError(404, "Not found")
            self.touch(con, table, dict(row))
            return dict(row)
        if method == "DELETE" and len(parts) == 2:
            rid = int(parts[1])
            row = con.execute(f"SELECT * FROM {table} WHERE id=?", (rid,)).fetchone()
            con.execute(f"DELETE FROM {table} WHERE id=?", (rid,))
            if row:
                self.touch(con, table, dict(row))
            return {"ok": True}
        raise ApiError(405, "Method not allowed")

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
        for key in ("status", "kind", "case_id", "client_id", "plan_type", "priority"):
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
        return {"policy_id": cur.lastrowid, "status": new_status}

    def dashboard(self, con):
        one = lambda sql, *a: con.execute(sql, a).fetchone()[0]
        today = dt.date.today().isoformat()
        week = (dt.date.today() + dt.timedelta(days=7)).isoformat()
        upcoming = rows(con.execute(
            "SELECT c.id, c.title, c.appointment_at, c.appointment_type, c.soa_signed_at, c.soa_products, "
            "cl.name AS client_name FROM cases c LEFT JOIN clients cl ON cl.id=c.client_id "
            "WHERE c.appointment_at!='' AND c.appointment_at IS NOT NULL AND substr(c.appointment_at,1,10)>=? "
            "AND c.status NOT IN ('enrolled','lost') ORDER BY c.appointment_at LIMIT 12", (today,)))
        return {
            "counts": {
                "new_intakes": one("SELECT COUNT(*) FROM intakes WHERE status='new'"),
                "open_cases": one("SELECT COUNT(*) FROM cases WHERE status NOT IN ('enrolled','lost')"),
                "appointments_week": one("SELECT COUNT(*) FROM cases WHERE substr(appointment_at,1,10) BETWEEN ? AND ? "
                                         "AND status NOT IN ('enrolled','lost')", today, week),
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
