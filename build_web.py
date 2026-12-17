"""Build the online demo of Argent Intake into the  web/  folder.

    python build_web.py

The result is a static website (no Python server needed) that Vercel, Netlify or
GitHub Pages can host. A service worker (web_src/sw.js) runs the same API as
server.py inside each visitor's browser, on SQLite compiled to WebAssembly
(sql.js), starting from a database of FICTIONAL example clients
(tools/example_cases.py). Visitors' changes stay in their own browser.

Needs: Python 3, Node.js (to run the importer on the sample messages) and the
sql.js files in web_src/vendor (sql-wasm.js, sql-wasm.wasm from the sql.js package).
"""
import datetime as dt
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(ROOT, "web_src")
OUT = os.path.join(ROOT, "web")
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "tools"))

import server  # noqa: E402

DEMO_SETTINGS = {
    "agency_name": "Harbor Point Medicare Advisors (demo)", "agent_name": "Jordan Lee", "agent_npn": "00000000 (demo)",
    "agency_phone": "(555) 610-4400", "agency_email": "hello@harborpoint.example.com", "states": "FL, GA, OR",
    "tpmo_orgs": "6", "tpmo_plans": "48",
    "carriers": "Aetna, Anthem, Cigna, Devoted Health, Humana, Mutual of Omaha, UnitedHealthcare, Wellcare",
}


def build_db(path):
    server.DATA_DIR = os.path.dirname(path)
    server.BACKUP_DIR = os.path.join(server.DATA_DIR, "backups")
    server.DB_PATH = path
    server.init_db()
    import example_cases
    con = server.connect()
    for k, v in DEMO_SETTINGS.items():
        con.execute("INSERT OR REPLACE INTO settings VALUES (?,?)", (k, v))
    con.execute("INSERT OR REPLACE INTO settings VALUES ('demo_base', ?)", (dt.date.today().isoformat(),))
    example_cases.add(con)
    # Two more inbox items, read from sample messages by the real importer, to show what an import looks like
    parsed = {s["title"]: s for s in parse_samples()}
    for n, title in enumerate(("Text message: doctor leaving network", "Website form: moved states")):
        s = parsed[title]
        a = dict(s["answers"], import_source=f"Imported from {title.split(':')[0].lower()}", original_text=s["text"], sample="yes",
                 contact_basis="The person contacted us - you may respond to their request. Get permission before marketing other products.")
        a = {k: v for k, v in a.items() if not k.startswith("_")}
        summary = (a.get("reason_detail") or a.get("reason") or "")[:300]
        con.execute("INSERT INTO intakes(kind,name,email,phone,summary,data,submitted_at) VALUES (?,?,?,?,?,?,?)",
                    (s["kind"], a.get("name", ""), a.get("email", ""), a.get("phone", ""), summary, json.dumps(a),
                     f"{dt.date.today().isoformat()} {8 + n:02d}:{20 + n * 17:02d}:00"))
    # The demo doesn't need the "[example]" tags the desktop loader uses for removal
    con.execute("UPDATE clients SET notes='Fictional demo client.' WHERE notes LIKE '%[example]%'")
    con.execute("UPDATE policies SET notes='' WHERE notes='[example]'")
    con.execute("UPDATE appointments SET notes=TRIM(REPLACE(notes, '[example]', ''))")
    for t in ("licenses", "baas", "trainings", "incidents", "marketing_costs", "campaigns", "documents", "commissions"):
        con.execute(f"UPDATE {t} SET notes=TRIM(REPLACE(notes, '[example]', ''))")
    con.execute("DELETE FROM settings WHERE key='examples_hipaa'")
    con.commit()
    con.execute("VACUUM")
    con.close()


def parse_samples():
    js = r"""
const fs = require('fs');
global.window = global; global.document = { addEventListener() {} };
global.splitList = (s) => (s || "").split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);
const files = process.argv.slice(1).map((f) => fs.readFileSync(f, 'utf8')).join(';\n');
const [S, P] = new Function(files + ';return [IMPORT_SAMPLES, parseIntakeText];')();
console.log(JSON.stringify(S.map((s) => { const r = P(s.text); return { title: s.title, text: s.text, kind: r.kind, answers: r.answers }; })));
"""
    files = [os.path.join(ROOT, "static", f) for f in ("intake.js", "medicare.js", "importer.js")]
    out = subprocess.run(["node", "-e", js, *files], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


DEMO_HEAD = '<link rel="stylesheet" href="/style.css">\n<link rel="stylesheet" href="/demo.css">\n<script src="/demo.js"></script>'
REPLACE = {
    "app.js": [('document.addEventListener("DOMContentLoaded", function boot() {', 'demoReady(function boot() {')],
    "intake.js": [('document.addEventListener("DOMContentLoaded", bootIntakePage);', 'demoReady(bootIntakePage);'),
                  ("Everything you share stays on this agency's computer.",
                   "This is a demo: please use made-up details, not your real Medicare number or health information.")],
    "index.html": [('<link rel="stylesheet" href="/style.css">', DEMO_HEAD),
                   ("<title>Argent Intake</title>", "<title>Argent Intake - live demo</title>\n<meta name=\"description\" content=\"Argent Intake: client intake and case management for Medicare insurance agencies. Live demo with fictional data.\">"),
                   ("Runs only on this computer.<br>Data: data/argentintake.db", "Online demo with fictional data.<br>Saved in this browser only.")],
    "intake.html": [('<link rel="stylesheet" href="/style.css">', DEMO_HEAD)],
}


def build_site():
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    shutil.copytree(os.path.join(ROOT, "static"), OUT)
    for name, pairs in REPLACE.items():
        p = os.path.join(OUT, name)
        text = open(p, encoding="utf-8").read()
        for a, b in pairs:
            if a not in text:
                raise SystemExit(f"build_web: could not find expected text in {name}: {a[:60]}")
            text = text.replace(a, b)
        open(p, "w", encoding="utf-8", newline="\n").write(text)
    for f in ("demo.js", "demo.css"):
        shutil.copy(os.path.join(SRC, f), OUT)
    shutil.copytree(os.path.join(SRC, "vendor"), os.path.join(OUT, "vendor"), dirs_exist_ok=True)
    db = os.path.join(OUT, "demo.db")
    tmp = tempfile.mkdtemp()
    try:
        build_db(os.path.join(tmp, "demo.db"))
        shutil.copy(os.path.join(tmp, "demo.db"), db)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    # Version = content hash, so visitors get the new demo data after each rebuild
    hsh = hashlib.sha256()
    for root, dirs, files in os.walk(OUT):
        dirs.sort()
        for f in sorted(files):
            if f != "demo.db":
                hsh.update(open(os.path.join(root, f), "rb").read())
    hsh.update(open(os.path.join(ROOT, "tools", "example_cases.py"), "rb").read())
    hsh.update(open(os.path.join(SRC, "sw.js"), "rb").read())
    sw = open(os.path.join(SRC, "sw.js"), encoding="utf-8").read().replace("__DEMO_VERSION__", hsh.hexdigest()[:12])
    open(os.path.join(OUT, "sw.js"), "w", encoding="utf-8", newline="\n").write(sw)
    size = sum(os.path.getsize(os.path.join(r, f)) for r, _, fs in os.walk(OUT) for f in fs)
    print(f"Built {OUT}  ({size / 1e6:.1f} MB, demo.db {os.path.getsize(db) / 1e3:.0f} KB)")


if __name__ == "__main__":
    build_site()
