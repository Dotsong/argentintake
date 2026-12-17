/* Argent Intake online demo - service worker.
   Answers every /api/ request inside the browser using SQLite (sql.js), so the
   same front end as the desktop app runs on a static host like Vercel. Each visitor
   gets their own copy of the fictional demo database, kept in this browser only.
   The API below mirrors server.py; keep the two in step. */
importScripts("/vendor/sql-wasm.js", "/medicare.js");

const DEMO_VERSION = "__DEMO_VERSION__";
const IDB_NAME = "argentintake-demo", IDB_STORE = "kv";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

/* ---------------- storage ---------------- */
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(IDB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(IDB_STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function kv(op, key, val) {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction(IDB_STORE, op === "get" ? "readonly" : "readwrite");
    const st = tx.objectStore(IDB_STORE);
    const r = op === "get" ? st.get(key) : op === "del" ? st.delete(key) : st.put(val, key);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

let SQL = null, DB = null, loading = null, queue = Promise.resolve(), saveTimer = null;
async function getDb() {
  if (DB) return DB;
  if (!loading) loading = (async () => {
    SQL = SQL || await initSqlJs({ locateFile: (f) => "/vendor/" + f });
    let saved = null;
    try { saved = await kv("get", "db"); } catch (e) { /* private window: no IndexedDB, keep in memory */ }
    if (saved && saved.version === DEMO_VERSION) DB = new SQL.Database(new Uint8Array(saved.bytes));
    else DB = await freshDb();
    return DB;
  })().finally(() => { loading = null; });
  return loading;
}

/* The demo data was built relative to its build day. Move every date by the number of days
   since then, so appointments, deadlines and enrollment windows line up with the visitor's today. */
const SHIFT = {
  clients: { date: ["dob", "part_a_date", "part_b_date", "ptc_date"], month: [], stamp: ["created_at"] },
  cases: { date: ["follow_up", "completed_at"], month: ["effective_date"], weekLocal: ["appointment_at", "soa_signed_at"], stamp: ["created_at", "updated_at"] },
  appointments: { weekLocal: ["start", "end"], stamp: ["created_at"] },
  tasks: { date: ["due_date"], stamp: ["created_at"] },
  activities: { date: ["date"], stamp: ["created_at"] },
  intakes: { stamp: ["submitted_at"] },
  policies: { month: ["effective_date", "end_date"], stamp: ["created_at"] },
  recommendations: { date: ["date"], stamp: ["created_at"] },
  commissions: { date: ["received_date"], stamp: ["created_at"] },
  licenses: { date: ["issued", "expires"], stamp: ["created_at"] },
  campaign_members: { date: ["letter_sent_at", "contacted_at"], stamp: ["created_at"] },
  messages: { stamp: ["sent_at"] },
  documents: { date: ["retain_until"], stamp: ["uploaded_at"] },
  baas: { date: ["signed", "renews"], stamp: ["created_at"] },
  trainings: { date: ["completed", "expires"], stamp: ["created_at"] },
  incidents: { date: ["discovered", "occurred", "individuals_notified", "hhs_notified", "media_notified", "carriers_notified"], stamp: ["created_at"] },
};
const isoDay = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
function shiftValue(v, days) {
  const m = /^(\d{4}-\d{2}-\d{2})(.*)$/.exec(v || "");
  if (!m) return v;
  const d = new Date(m[1] + "T12:00:00"); d.setDate(d.getDate() + days);
  return isoDay(d) + m[2];
}
async function freshDb() {
  const buf = await fetch("/demo.db?v=" + DEMO_VERSION, { cache: "no-cache" }).then((r) => r.arrayBuffer());
  const db = new SQL.Database(new Uint8Array(buf));
  const base = one(db, "SELECT value FROM settings WHERE key='demo_base'");
  const days = base ? Math.round((Date.now() - Date.parse(base + "T12:00:00")) / 864e5) : 0;
  if (days) {
    const s = (days > 0 ? "+" : "") + days + " days";
    // Appointments (and the case appointment / SOA times that mirror them) move in whole weeks,
    // so a Tuesday 10:00 meeting stays on a Tuesday inside office hours
    const weeks = Math.round(days / 7) * 7, sw = (weeks >= 0 ? "+" : "") + weeks + " days";
    for (const [t, kinds] of Object.entries(SHIFT)) {
      for (const c of kinds.date || []) db.run(`UPDATE ${t} SET ${c}=date(${c}, ?) WHERE ${c} IS NOT NULL AND ${c}!=''`, [s]);
      for (const c of kinds.stamp || []) db.run(`UPDATE ${t} SET ${c}=datetime(${c}, ?) WHERE ${c} IS NOT NULL AND ${c}!=''`, [s]);
      for (const c of kinds.weekLocal || []) db.run(`UPDATE ${t} SET ${c}=strftime('%Y-%m-%dT%H:%M', ${c}, ?) WHERE ${c} IS NOT NULL AND ${c}!=''`, [sw]);
      // Plan dates start on the 1st of a month: keep them on a 1st
      for (const c of kinds.month || []) db.run(`UPDATE ${t} SET ${c}=CASE WHEN substr(${c},9,2)='01' THEN date(${c}, ?, '+15 days', 'start of month') ELSE date(${c}, ?) END WHERE ${c} IS NOT NULL AND ${c}!=''`, [s, s]);
    }
    // commission plan years, certification years and campaign years follow the calendar year
    const dy = new Date().getFullYear() - +base.slice(0, 4);
    if (dy) {
      db.run("UPDATE commissions SET year=year+? WHERE year IS NOT NULL", [dy]);
      db.run("UPDATE licenses SET plan_year=CAST(plan_year AS INTEGER)+? WHERE plan_year GLOB '20[0-9][0-9]'", [dy]);
      db.run("UPDATE campaigns SET year=CAST(year AS INTEGER)+?, name=REPLACE(name, year, CAST(year AS INTEGER)+?) WHERE year GLOB '20[0-9][0-9]'", [dy, dy]);
    }
    // marketing spend months
    db.run("UPDATE marketing_costs SET month=strftime('%Y-%m', month || '-15', ?) WHERE month GLOB '20[0-9][0-9]-[0-9][0-9]'", [s]);
    // HIPAA checklist dates (JSON in settings)
    const chk = one(db, "SELECT value FROM settings WHERE key='hipaa_checklist'");
    if (chk) { try { const j = JSON.parse(chk); for (const k of Object.keys(j)) if (j[k] && j[k].done) j[k].done = shiftValue(j[k].done, days); db.run("UPDATE settings SET value=? WHERE key='hipaa_checklist'", [JSON.stringify(j)]); } catch (e) {} }
    // Dates inside the intake answers (birth dates, coverage end dates, move dates, SOA dates)
    for (const r of all(db, "SELECT id, data FROM intakes")) {
      let a; try { a = JSON.parse(r.data || "{}"); } catch (e) { continue; }
      for (const k of Object.keys(a)) if (typeof a[k] === "string" && /^\d{4}-\d{2}-\d{2}/.test(a[k]) && k !== "original_text") a[k] = shiftValue(a[k], days);
      db.run("UPDATE intakes SET data=? WHERE id=?", [JSON.stringify(a), r.id]);
    }
  }
  db.run("DELETE FROM settings WHERE key='demo_base'");
  await persist(db);
  return db;
}
async function persist(db = DB) {
  try { await kv("put", "db", { version: DEMO_VERSION, bytes: db.export().buffer }); } catch (e) { /* no IndexedDB */ }
}
function schedulePersist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => persist().catch(() => {}), 300);
}

/* ---------------- sql helpers ---------------- */
function all(db, sql, args = []) {
  const st = db.prepare(sql); st.bind(args);
  const out = []; while (st.step()) out.push(st.getAsObject()); st.free(); return out;
}
function get(db, sql, args = []) { return all(db, sql, args)[0] || null; }
function one(db, sql, args = []) { const r = get(db, sql, args); return r ? Object.values(r)[0] : null; }
function run(db, sql, args = []) { db.run(sql, args); return one(db, "SELECT last_insert_rowid()"); }
const nowStamp = () => { const d = new Date(); return isoDay(d) + " " + d.toTimeString().slice(0, 8); };

class Created { constructor(body) { this.body = body; } }
const created = (b) => new Created(b);
class ApiError extends Error { constructor(code, msg) { super(msg); this.code = code; } }

/* ---------------- same rules as server.py ---------------- */
const WRITABLE = {
  clients: ["name", "kind", "email", "phone", "dob", "address", "zip", "county", "state", "mbi", "part_a_date", "part_b_date", "medicaid", "language",
    "preferred_contact", "authorized_rep", "ptc_date", "lead_source", "notes"],
  cases: ["title", "kind", "status", "priority", "client_id", "agent", "appointment_at", "appointment_type", "soa_signed_at", "soa_products",
    "soa_method", "election_period", "effective_date", "follow_up", "description", "goals", "lost_reason", "completed_at", "outcome"],
  tasks: ["case_id", "title", "status", "assignee", "due_date", "sort"],
  activities: ["case_id", "kind", "date", "summary", "direction", "duration_min", "recorded", "disclaimer_read", "outcome", "next_steps", "recording_ref"],
  intakes: ["kind", "status", "name", "email", "phone", "summary", "data", "client_id", "case_id"],
  policies: ["client_id", "case_id", "carrier", "plan_name", "plan_type", "plan_id", "effective_date", "end_date", "status", "confirmation", "premium", "notes"],
  appointments: ["client_id", "case_id", "title", "kind", "status", "start", "end", "duration", "room", "notes"],
  recommendations: ["case_id", "date", "agent", "needs", "current_review", "plans", "recommended", "reason", "decision", "decision_notes"],
  commissions: ["policy_id", "client_id", "carrier", "plan_type", "kind", "year", "expected_cents", "received_cents", "received_date", "status",
    "statement", "agent", "notes"],
  licenses: ["agent", "kind", "state", "carrier", "number", "plan_year", "issued", "expires", "status", "notes"],
  campaigns: ["name", "kind", "year", "notes"],
  campaign_members: ["campaign_id", "client_id", "policy_id", "case_id", "status", "letter_sent_at", "contacted_at", "notes"],
  message_templates: ["name", "channel", "purpose", "subject", "body"],
  messages: ["client_id", "case_id", "campaign_id", "channel", "template", "purpose", "subject", "body", "sent_to", "sent_by", "sent_at"],
  marketing_costs: ["source", "month", "amount_cents", "notes"],
  documents: ["client_id", "case_id", "activity_id", "kind", "name", "retain_until", "notes"],
  baas: ["vendor", "service", "phi", "signed", "renews", "contact", "document_id", "notes"],
  trainings: ["person", "course", "completed", "expires", "document_id", "notes"],
  incidents: ["discovered", "occurred", "description", "phi_involved", "individuals", "risk_assessment", "is_breach",
    "individuals_notified", "hhs_notified", "media_notified", "carriers_notified", "status", "notes"],
};
const READ_ONLY = { outlook_events: "start", plan_catalog: "carrier, plan_name" };
const SEARCH_COLS = {
  clients: ["name", "email", "phone", "zip", "county", "mbi", "notes"], cases: ["title", "description", "goals", "agent", "election_period"],
  intakes: ["name", "email", "phone", "summary", "data"], policies: ["carrier", "plan_name", "plan_id", "confirmation", "notes"],
  activities: ["summary", "outcome", "next_steps"], appointments: ["title", "notes", "room"],
  recommendations: ["needs", "reason", "plans", "decision_notes"], commissions: ["carrier", "statement", "notes"],
  licenses: ["agent", "state", "carrier", "number", "notes"], messages: ["subject", "body", "template"], documents: ["name", "notes"],
  plan_catalog: ["carrier", "plan_name", "plan_type", "contract_id"],
};
const ORDER = { clients: "name COLLATE NOCASE", cases: "updated_at DESC", tasks: "status='done', sort, id", activities: "date DESC, id DESC",
  intakes: "submitted_at DESC", policies: "effective_date DESC, id DESC", appointments: "start IS NULL, start, id",
  recommendations: "date DESC, id DESC", commissions: "year DESC, id DESC", licenses: "agent, kind, expires", campaigns: "id DESC",
  campaign_members: "id", message_templates: "purpose, name", messages: "sent_at DESC, id DESC", marketing_costs: "month DESC, source",
  documents: "uploaded_at DESC, id DESC", baas: "vendor", trainings: "person, course", incidents: "discovered DESC, id DESC" };
const SETTING_KEYS = ["agency_name", "agent_name", "agent_npn", "agency_phone", "agency_email", "states", "tpmo_orgs", "tpmo_plans", "carriers", "seeded",
  "sched_hours", "sched_slot", "sched_days", "sched_rooms", "sched_durations", "commission_rates", "lock_minutes",
  "lead_sources", "birthday_rules", "hipaa_checklist", "outlook_client_id", "outlook_tenant", "outlook_titles", "outlook_days", "outlook_auto"];
const INTAKE_KINDS = ["beneficiary", "referral", "service"];

function clean(table, body) {
  const out = {};
  for (const c of WRITABLE[table]) if (c in body) {
    let v = body[c];
    if (v && typeof v === "object") v = JSON.stringify(v);
    if (v === "" && c.endsWith("_id")) v = null;
    if (typeof v === "boolean") v = v ? 1 : 0;
    if (v === undefined) v = null;
    if (c === "mbi" && typeof v === "string") v = v.replace(/[\s-]/g, "").toUpperCase();
    out[c] = v;
  }
  return out;
}
function touch(db, table, data) {
  if ((table === "tasks" || table === "activities" || table === "recommendations") && data.case_id)
    db.run("UPDATE cases SET updated_at=? WHERE id=?", [nowStamp(), data.case_id]);
}
function listRows(db, table, q) {
  const where = [], args = [];
  const alias = table === "cases" ? "c." : table === "policies" ? "p." : table === "commissions" ? "m." : "";
  const text = (q.q || "").trim();
  if (text && SEARCH_COLS[table]) for (const word of text.split(/\s+/)) {
    where.push("(" + SEARCH_COLS[table].map((c) => `${alias}${c} LIKE ?`).join(" OR ") + ")");
    SEARCH_COLS[table].forEach(() => args.push(`%${word}%`));
  }
  for (const key of ["status", "kind", "case_id", "client_id", "plan_type", "priority", "campaign_id", "activity_id"])
    if (q[key] !== undefined && q[key] !== "" && WRITABLE[table].includes(key)) { where.push(`${alias}${key}=?`); args.push(q[key]); }
  let sql = `SELECT * FROM ${table}`, order = ORDER[table];
  if (table === "cases") {
    sql = "SELECT c.*, cl.name AS client_name, cl.dob AS client_dob, (SELECT COUNT(*) FROM tasks t WHERE t.case_id=c.id) AS task_count, " +
      "(SELECT COUNT(*) FROM tasks t WHERE t.case_id=c.id AND t.status='done') AS tasks_done, " +
      "(SELECT MAX(date) FROM activities a WHERE a.case_id=c.id) AS last_activity FROM cases c LEFT JOIN clients cl ON cl.id=c.client_id";
    order = "c.updated_at DESC";
  }
  if (table === "policies") {
    sql = "SELECT p.*, cl.name AS client_name FROM policies p LEFT JOIN clients cl ON cl.id=p.client_id";
    order = "p.effective_date DESC, p.id DESC";
  }
  if (table === "commissions") {
    sql = "SELECT m.*, cl.name AS client_name, p.plan_name FROM commissions m LEFT JOIN clients cl ON cl.id=m.client_id LEFT JOIN policies p ON p.id=m.policy_id";
    order = "m.year DESC, m.id DESC";
  }
  if (table === "appointments") {
    if (q.from) { where.push("start >= ?"); args.push(q.from); }
    if (q.to) { where.push("start < ?"); args.push(q.to); }
  }
  if (where.length) sql += " WHERE " + where.join(" AND ");
  sql += ` ORDER BY ${order} LIMIT ${Math.min(parseInt(q.limit || 1000, 10) || 1000, 5000)}`;
  return all(db, sql, args);
}
function caseDetail(db, cid) {
  const c = get(db, "SELECT c.*, cl.name AS client_name FROM cases c LEFT JOIN clients cl ON cl.id=c.client_id WHERE c.id=?", [cid]);
  if (!c) throw new ApiError(404, "Case not found");
  c.tasks = all(db, "SELECT * FROM tasks WHERE case_id=? ORDER BY status='done', sort, id", [cid]);
  c.activities = all(db, "SELECT * FROM activities WHERE case_id=? ORDER BY date DESC, id DESC", [cid]);
  c.intakes = all(db, "SELECT * FROM intakes WHERE case_id=?", [cid]);
  c.policies = all(db, "SELECT * FROM policies WHERE case_id=? ORDER BY id DESC", [cid]);
  c.recommendations = all(db, "SELECT * FROM recommendations WHERE case_id=? ORDER BY date DESC, id DESC", [cid]);
  c.documents = all(db, "SELECT * FROM documents WHERE case_id=? ORDER BY uploaded_at DESC, id DESC", [cid]);
  c.client = null;
  if (c.client_id) {
    c.client = get(db, "SELECT * FROM clients WHERE id=?", [c.client_id]);
    if (c.client) c.client_policies = all(db, "SELECT * FROM policies WHERE client_id=? ORDER BY effective_date DESC", [c.client_id]);
  }
  return c;
}
function clientDetail(db, cid) {
  const c = get(db, "SELECT * FROM clients WHERE id=?", [cid]);
  if (!c) throw new ApiError(404, "Not found");
  c.cases = all(db, "SELECT * FROM cases WHERE client_id=? ORDER BY updated_at DESC", [cid]);
  c.intakes = all(db, "SELECT * FROM intakes WHERE client_id=? ORDER BY submitted_at DESC", [cid]);
  c.policies = all(db, "SELECT * FROM policies WHERE client_id=? ORDER BY effective_date DESC", [cid]);
  c.documents = all(db, "SELECT * FROM documents WHERE client_id=? ORDER BY uploaded_at DESC, id DESC", [cid]);
  c.messages = all(db, "SELECT * FROM messages WHERE client_id=? ORDER BY sent_at DESC, id DESC LIMIT 100", [cid]);
  return c;
}

const STARTER = {
  new_to_medicare: ["Confirm Part A / Part B status and effective dates", "Get Scope of Appointment signed (48 h before a personal meeting)",
    "Collect drug list, pharmacy and doctors", "Compare plans for the client's ZIP", "Meeting: review options, read TPMO disclaimer",
    "Submit application", "Confirm enrollment and ID card", "Set 90-day check-in"],
  plan_change: ["Confirm election period (AEP / MA-OEP / SEP) and document the reason", "Get Scope of Appointment signed",
    "Update drug list and doctors", "Compare current plan with alternatives", "Submit change", "Confirm new plan and ID card"],
  annual_review: ["Review the Annual Notice of Change with the client", "Update drug list and doctors", "Re-run plan comparison",
    "Document decision (keep or change)"],
  medigap: ["Check Medigap open enrollment or guaranteed-issue rights", "Collect health questions if underwriting applies",
    "Quote plans (e.g. G, N, High-deductible G)", "Pair with a Part D plan if needed", "Submit application", "Confirm policy and effective date"],
  part_d: ["Collect drug list and pharmacy", "Compare Part D plans", "Get Scope of Appointment signed", "Submit enrollment", "Confirm plan"],
  service: ["Review the request", "Contact the carrier / Medicare if needed", "Update the client", "Close out and note the outcome"],
};
const FIRST_APPT = { new_to_medicare: ["consultation", 60], plan_change: ["plan_review", 45], annual_review: ["annual_review", 30], medigap: ["consultation", 60], part_d: ["plan_review", 45] };
const CASE_LABEL = { new_to_medicare: "New to Medicare", plan_change: "Plan change", annual_review: "Annual review",
  medigap: "Medicare Supplement", part_d: "Part D", service: "Service request" };
const NOTE_FIELDS = [["reason", "Reason"], ["referral_reason", "Reason"], ["reason_detail", "Details"], ["referral_detail", "Details"],
  ["request_type", "Request"], ["request_detail", "Details"], ["current_coverage", "Current coverage"], ["current_carrier", "Carrier"],
  ["current_plan", "Plan"], ["employer_coverage_end", "Employer coverage ends"], ["move_date", "Moved"], ["interested_in", "Interested in"],
  ["doctors", "Doctors"], ["prescriptions", "Prescriptions"], ["pharmacy", "Pharmacy"], ["conditions", "Conditions"], ["tobacco", "Tobacco"],
  ["meeting_preference", "Meeting"], ["preferred_dates", "Availability"], ["best_time", "Best time"],
  ["referrer_org", "Referred by (organization)"], ["referrer_relationship", "Referrer relationship"],
  ["beneficiary_aware", "Agreed to be contacted"], ["paper_consent", "Paper form"]];

function caseKindFor(it, a) {
  if (it.kind === "service") return "service";
  const reason = String(a.reason || a.referral_reason || "").toLowerCase(), interest = String(a.interested_in || "").toLowerCase();
  if (/65|new to medicare|retir|employer/.test(reason)) return "new_to_medicare";
  if (/supplement|medigap/.test(reason) || (interest.includes("medigap") && !interest.includes("advantage"))) return "medigap";
  if (reason.includes("drug") && reason.includes("plan")) return "part_d";
  if (reason.includes("review")) return "annual_review";
  return "plan_change";
}
function convertIntake(db, iid, body) {
  const it = get(db, "SELECT * FROM intakes WHERE id=?", [iid]);
  if (!it) throw new ApiError(404, "Intake not found");
  let a = {}; try { a = JSON.parse(it.data || "{}"); } catch (e) {}
  const bname = it.kind === "referral" ? a.beneficiary_name : null;
  const cname = bname || it.name;
  let clientId = body.client_id || it.client_id;
  if (!clientId) {
    clientId = run(db, "INSERT INTO clients(name,kind,email,phone,dob,address,zip,county,mbi,part_a_date,part_b_date,medicaid,language," +
      "preferred_contact,authorized_rep,ptc_date,notes,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [cname, it.kind === "service" ? "client" : "prospect", (bname ? a.beneficiary_email : a.email) || "", (bname ? a.beneficiary_phone : a.phone) || "",
        a.dob || "", a.address || "", a.zip || "", a.county || "", String(a.mbi || "").replace(/-/g, "").toUpperCase(), a.part_a_date || "",
        a.part_b_date || "", a.medicaid || "", a.language || "", a.preferred_contact || "", a.authorized_rep || "",
        a.permission_to_contact ? String(it.submitted_at).slice(0, 10) : "",
        `Created from intake #${iid}` + (bname ? ` (referred by ${it.name})` : ""), nowStamp()]);
  }
  let kind = body.kind || caseKindFor(it, a);
  if (!STARTER[kind]) kind = "plan_change";
  const title = body.title || `${cname} - ${CASE_LABEL[kind]}`;
  const lines = NOTE_FIELDS.filter(([k]) => String(a[k] || "").trim()).map(([k, l]) => `${l}: ${String(a[k]).trim().replace(/\n/g, "; ")}`);
  if (a.import_source) lines.push(`Source: ${a.import_source}`);
  const soa = a.soa_signature && a.soa_products;
  const meet = { Phone: "phone", "In person": "in_person", Video: "video" }[a.meeting_preference] || "";
  const cid = run(db, "INSERT INTO cases(title,kind,status,priority,client_id,agent,appointment_at,appointment_type,soa_signed_at,soa_products," +
    "soa_method,description,goals,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [title, kind, "new", a.urgency || body.priority || "normal", clientId, body.agent || "", "", meet,
      soa ? String(a.soa_signed_on || it.submitted_at).replace(" ", "T").slice(0, 16) : "", soa ? a.soa_products : "",
      soa ? "Intake form (e-signature)" : "", lines.join("\n"), a.priorities || "", nowStamp(), nowStamp()]);
  STARTER[kind].forEach((t, i) => { if (!(soa && t.startsWith("Get Scope of Appointment"))) db.run("INSERT INTO tasks(case_id,title,sort) VALUES (?,?,?)", [cid, t, i]); });
  const first = FIRST_APPT[kind];
  if (first && !(it.kind === "referral" && !String(a.beneficiary_aware || "").startsWith("Yes")))
    db.run("INSERT INTO appointments(client_id,case_id,kind,status,duration,room,notes,created_at) VALUES (?,?,?,?,?,?,?,?)",
      [clientId, cid, first[0], "waiting", first[1], { Phone: "Phone", Video: "Video", "In person": "Office" }[a.meeting_preference] || "",
        `From intake #${iid}` + (a.preferred_dates ? ` · prefers ${a.preferred_dates}` : ""), nowStamp()]);
  db.run("UPDATE intakes SET status='accepted', client_id=?, case_id=? WHERE id=?", [clientId, cid, iid]);
  return { case_id: cid, client_id: clientId };
}
const premiumCents = (t) => { const m = /(\d+(?:\.\d{1,2})?)/.exec(String(t || "").replace(/,/g, "")); return m ? Math.round(parseFloat(m[1]) * 100) : 0; };
function expectedCommission(db, planType, premium, firstYear) {
  let rates = {}; try { rates = JSON.parse(one(db, "SELECT value FROM settings WHERE key='commission_rates'") || "{}"); } catch (e) {}
  const r = rates[planType] || {}, kind = firstYear ? "initial" : "renewal";
  if (r[kind + "_pct"]) return [kind, Math.round(premiumCents(premium) * 12 * parseFloat(r[kind + "_pct"]) / 100)];
  if (r[kind]) return [kind, Math.round(parseFloat(r[kind]) * 100)];
  return [kind, 0];
}
function recordEnrollment(db, cid, body) {
  const c = get(db, "SELECT * FROM cases WHERE id=?", [cid]);
  if (!c) throw new ApiError(404, "Case not found");
  if (!c.client_id) throw new ApiError(400, "Link the case to a client first");
  const p = { ...clean("policies", body), client_id: c.client_id, case_id: cid };
  if (!p.status) p.status = "pending";
  const cols = Object.keys(p);
  const pid = run(db, `INSERT INTO policies(${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`, Object.values(p));
  db.run("INSERT INTO activities(case_id,kind,date,summary,outcome) VALUES (?,?,?,?,?)",
    [cid, "enrollment", isoDay(new Date()), `Application submitted: ${p.carrier || ""} ${p.plan_name || ""} (${p.plan_type || ""})`.trim(),
      `Effective ${p.effective_date || "TBD"}` + (p.confirmation ? ` · confirmation ${p.confirmation}` : "")]);
  const status = p.status === "active" ? "enrolled" : "submitted";
  db.run("UPDATE cases SET status=?, effective_date=COALESCE(NULLIF(?,''),effective_date), election_period=COALESCE(NULLIF(?,''),election_period), updated_at=? WHERE id=?",
    [status, p.effective_date || "", body.election_period || "", nowStamp(), cid]);
  db.run("UPDATE clients SET kind='client' WHERE id=? AND kind='prospect'", [c.client_id]);
  const [kind, cents] = expectedCommission(db, p.plan_type, p.premium, c.kind === "new_to_medicare");
  if (cents) db.run("INSERT INTO commissions(policy_id,client_id,carrier,plan_type,kind,year,expected_cents,agent,notes) VALUES (?,?,?,?,?,?,?,?,?)",
    [pid, c.client_id, p.carrier || "", p.plan_type || "", kind, +(p.effective_date || isoDay(new Date())).slice(0, 4), cents, c.agent || "", "Expected from your commission rates"]);
  return { policy_id: pid, status, commission_cents: cents };
}

/* Clients whose Initial Enrollment Period is open now or opens within `months` months */
function turning65(db, months = 7) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const horizon = new Date(today.getFullYear(), today.getMonth() + months, 1);
  const out = [];
  for (const r of all(db, "SELECT id, name, dob, part_b_date, phone FROM clients WHERE dob IS NOT NULL AND dob!=''")) {
    if (r.part_b_date) continue;
    const elig = MEDICARE.eligibilityMonth(r.dob); if (!elig) continue;
    const start = new Date(elig.getFullYear(), elig.getMonth() - 3, 1), end = new Date(elig.getFullYear(), elig.getMonth() + 4, 0);
    if (end >= today && start <= horizon) out.push({ ...r, eligible_month: MEDICARE.iso(elig), iep_start: MEDICARE.iso(start), iep_end: MEDICARE.iso(end), open: start <= today });
  }
  return out.sort((a, b) => a.iep_start.localeCompare(b.iep_start));
}
function dashboard(db) {
  const n = (sql, a = []) => one(db, sql, a);
  const now = new Date(), today = isoDay(now), week = isoDay(new Date(now.getTime() + 7 * 864e5));
  const pipeline = {}; all(db, "SELECT status, COUNT(*) AS n FROM cases GROUP BY status").forEach((r) => pipeline[r.status] = r.n);
  const wd = (now.getDay() + 6) % 7, start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - wd - 7 * 7);
  const counts = Array(8).fill(0);
  all(db, "SELECT submitted_at FROM intakes WHERE submitted_at >= ?", [isoDay(start)]).forEach((r) => {
    const d = new Date(String(r.submitted_at || "").slice(0, 10) + "T00:00"); if (isNaN(d)) return;
    const i = Math.floor(Math.round((d - start) / 864e5) / 7); if (i >= 0 && i < 8) counts[i]++;
  });
  return {
    counts: {
      new_intakes: n("SELECT COUNT(*) FROM intakes WHERE status='new'"),
      open_cases: n("SELECT COUNT(*) FROM cases WHERE status NOT IN ('enrolled','closed','lost')"),
      appointments_week: n("SELECT COUNT(*) FROM cases WHERE substr(appointment_at,1,10) BETWEEN ? AND ? AND status NOT IN ('enrolled','closed','lost')", [today, week]),
      open_tasks: n("SELECT COUNT(*) FROM tasks WHERE status!='done'"),
      overdue_tasks: n("SELECT COUNT(*) FROM tasks WHERE status!='done' AND due_date!='' AND due_date<?", [today]),
      clients: n("SELECT COUNT(*) FROM clients WHERE kind IN ('client','prospect')"),
      active_policies: n("SELECT COUNT(*) FROM policies WHERE status='active'"),
      pending_policies: n("SELECT COUNT(*) FROM policies WHERE status='pending'"),
    },
    pipeline,
    weekly: counts.map((c, i) => ({ week: isoDay(new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7 * i)), count: c })),   // calendar days, safe across daylight-saving changes
    intakes: all(db, "SELECT id,kind,name,summary,submitted_at FROM intakes WHERE status='new' ORDER BY submitted_at DESC LIMIT 6"),
    appointments: all(db, "SELECT c.id, c.title, c.appointment_at, c.appointment_type, c.soa_signed_at, c.soa_products, cl.name AS client_name FROM cases c " +
      "LEFT JOIN clients cl ON cl.id=c.client_id WHERE c.appointment_at!='' AND c.appointment_at IS NOT NULL AND substr(c.appointment_at,1,10)>=? " +
      "AND c.status NOT IN ('enrolled','closed','lost') ORDER BY c.appointment_at LIMIT 12", [today]),
    due_soon: all(db, "SELECT t.*, c.title AS case_title FROM tasks t JOIN cases c ON c.id=t.case_id WHERE t.status!='done' AND t.due_date!='' " +
      "AND t.due_date IS NOT NULL AND t.due_date<=? ORDER BY t.due_date LIMIT 10", [week]),
    t65: turning65(db).slice(0, 8),
    pending_policies: all(db, "SELECT p.*, cl.name AS client_name FROM policies p LEFT JOIN clients cl ON cl.id=p.client_id WHERE p.status='pending' ORDER BY p.effective_date LIMIT 8"),
  };
}
function publicIntake(db, body) {
  if (!INTAKE_KINDS.includes(body.kind)) throw new ApiError(400, "Unknown intake type");
  const raw = body.answers || {};
  if (typeof raw !== "object" || Array.isArray(raw)) throw new ApiError(400, "Answers must be an object");
  const a = {};
  for (const [k, v] of Object.entries(raw)) a[String(k).slice(0, 60)] = (typeof v === "string" ? v : JSON.stringify(v)).slice(0, 20000);
  const name = String(a.name || "").trim();
  if (!name) throw new ApiError(400, "Name is required");
  const summary = String(a.reason_detail || a.reason || a.request_detail || a.referral_reason || "").slice(0, 300);
  const id = run(db, "INSERT INTO intakes(kind,name,email,phone,summary,data,submitted_at) VALUES (?,?,?,?,?,?,?)",
    [body.kind, name.slice(0, 200), String(a.email || "").slice(0, 200), String(a.phone || "").slice(0, 60), summary, JSON.stringify(a), nowStamp()]);
  return { ok: true, id };
}

function api(db, method, parts, q, body) {
  const head = parts[0];
  if (!head) throw new ApiError(404, "Not found");
  if (head === "public" && parts[1] === "intake" && method === "POST") return created(publicIntake(db, body));
  if (head === "public" && parts[1] === "info") {
    const s = Object.fromEntries(all(db, "SELECT * FROM settings").map((r) => [r.key, r.value]));
    return Object.fromEntries(["agency_name", "agent_name", "agency_phone", "tpmo_orgs", "tpmo_plans"].map((k) => [k, s[k] || ""]));
  }
  if (head === "dashboard" && method === "GET") return dashboard(db);
  if (head === "search" && method === "GET") {
    const t = (q.q || "").trim(); if (!t) return {};
    const out = {}; for (const tb of ["clients", "cases", "intakes", "policies"]) out[tb] = listRows(db, tb, { q: t, limit: "8" });
    return out;
  }
  if (head === "settings") {
    if (method === "GET") return Object.fromEntries(all(db, "SELECT * FROM settings").filter((r) => !r.key.startsWith("_")).map((r) => [r.key, r.value]));
    if (method === "PUT") {
      for (const [k, v] of Object.entries(body)) if (SETTING_KEYS.includes(k)) db.run("INSERT OR REPLACE INTO settings VALUES (?,?)", [k, String(v)]);
      return { ok: true };
    }
  }
  // the online demo has no accounts and keeps no activity log
  if (head === "users") { if (method === "GET") return []; throw new ApiError(403, "Logins aren't available in the online demo"); }
  if (head === "audit" && method === "GET") return [];
  if (head === "restore" && method === "POST") {
    const bin = atob(body.data || ""), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (new TextDecoder().decode(bytes.slice(0, 15)) !== "SQLite format 3") throw new ApiError(400, "That isn't an Argent Intake database");
    return { ok: true, _replace: bytes };
  }
  if (head === "backup") {
    if (method === "POST") return { file: "not needed in the demo: everything is saved in this browser automatically" };
    return { folder: "Online demo: data is saved in this browser only. Use Export to download it.", files: [] };
  }
  if (head === "export" && method === "GET") {
    const out = {}; for (const t of Object.keys(WRITABLE)) out[t] = all(db, `SELECT * FROM ${t}`);
    out.exported_at = new Date().toISOString(); return out;
  }
  if (head === "t65" && method === "GET") return turning65(db, +(q.months || 7));
  // documents: the file is kept in document_files, like the desktop app
  if (head === "documents" && method === "POST" && parts.length === 1) {
    const bin = atob(body.data || ""), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (!bytes.length) throw new ApiError(400, "The file is empty");
    if (bytes.length > 10 * 1048576) throw new ApiError(413, "The online demo keeps files up to 10 MB (the desktop app: 40 MB).");
    const d = clean("documents", body);
    if (!d.retain_until) { const x = new Date(); x.setFullYear(x.getFullYear() + 10); d.retain_until = isoDay(x); }
    const name = String(body.name || "document").replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 150);
    const cols = [...Object.keys(d), "name", "mime", "size", "uploaded_by", "uploaded_at"];
    const id = run(db, `INSERT INTO documents(${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`,
      [...Object.values(d), name, String(body.mime || "application/octet-stream").slice(0, 100), bytes.length, "", nowStamp()]);
    db.run("INSERT INTO document_files(id, data) VALUES (?,?)", [id, bytes]);
    return created(get(db, "SELECT * FROM documents WHERE id=?", [id]));
  }
  if (head === "documents" && method === "DELETE" && parts.length === 2) {
    const row = get(db, "SELECT * FROM documents WHERE id=?", [+parts[1]]);
    if (row && (row.retain_until || "") > isoDay(new Date()) && q.force !== "1")
      throw new ApiError(409, `This document must be kept until ${row.retain_until}. Only the agency owner can delete it early.`);
    db.run("DELETE FROM document_files WHERE id=?", [+parts[1]]);
    db.run("DELETE FROM documents WHERE id=?", [+parts[1]]);
    return { ok: true };
  }
  // CMS plan data
  if (head === "plan_catalog" && parts[1] === "summary") return all(db, "SELECT year, state, COUNT(*) AS plans, COUNT(DISTINCT county) AS counties FROM plan_catalog GROUP BY year, state ORDER BY year DESC, state");
  if (head === "plan_catalog" && parts[1] === "clear" && method === "POST") { db.run("DELETE FROM plan_catalog WHERE year=?", [String(body.year || "")]); return { ok: true }; }
  if (head === "plan_catalog" && parts[1] === "import" && method === "POST") {
    const year = String(body.year || "").trim(); if (!/^20\d\d$/.test(year)) throw new ApiError(400, "Choose the plan year");
    const rows = (body.rows || []).slice(0, 50000);
    if (body.replace) for (const st of [...new Set(rows.map((x) => String(x.state || "").toUpperCase()))]) db.run("DELETE FROM plan_catalog WHERE year=? AND state=?", [year, st]);
    const C = ["year", "state", "county", "carrier", "plan_name", "plan_type", "contract_id", "plan_id", "segment_id", "premium", "drug_deductible", "moop", "stars", "snp"];
    const stmt = db.prepare(`INSERT INTO plan_catalog(${C.join(",")}) VALUES (${C.map(() => "?").join(",")})`);
    for (const x of rows) stmt.run(C.map((c) => c === "year" ? year : c === "state" ? String(x.state || "").toUpperCase().slice(0, 2) : String(x[c] ?? "").slice(0, 200)));
    stmt.free();
    return created({ added: rows.length });
  }
  if (READ_ONLY[head] && method === "GET" && parts.length === 1) {
    const where = [], args = [];
    if (head === "outlook_events") return [];
    for (const k of ["year", "state", "plan_type"]) if (q[k]) { where.push(`${k}=?`); args.push(q[k]); }
    if (q.county) { where.push("(LOWER(county)=LOWER(?) OR county='')"); args.push(q.county); }
    for (const w of (q.q || "").split(/\s+/).filter(Boolean)) { where.push("(" + SEARCH_COLS.plan_catalog.map((c) => `${c} LIKE ?`).join(" OR ") + ")"); SEARCH_COLS.plan_catalog.forEach(() => args.push(`%${w}%`)); }
    return all(db, `SELECT * FROM ${head}${where.length ? " WHERE " + where.join(" AND ") : ""} ORDER BY ${READ_ONLY[head]} LIMIT ${Math.min(+q.limit || 500, 5000)}`, args);
  }
  // Outlook sync needs the desktop app (it signs in to Microsoft from your computer)
  if (head === "outlook") {
    if (parts[1] === "status") return { connected: false, demo: true, client_id_set: false, busy_events: 0, linked: 0, last_result: {} };
    throw new ApiError(403, "Outlook sync works in the desktop app. The online demo can't connect to Microsoft accounts.");
  }
  if (head === "intakes" && parts.length === 3 && parts[2] === "convert" && method === "POST") return created(convertIntake(db, +parts[1], body));
  if (head === "cases" && parts.length === 2 && method === "GET") return caseDetail(db, +parts[1]);
  if (head === "cases" && parts.length === 3 && parts[2] === "enroll" && method === "POST") return created(recordEnrollment(db, +parts[1], body));
  if (head === "clients" && parts.length === 2 && method === "GET") return clientDetail(db, +parts[1]);
  if (!WRITABLE[head]) throw new ApiError(404, "Not found");
  const table = head;
  if (method === "GET" && parts.length === 1) return listRows(db, table, q);
  if (method === "GET" && parts.length === 2) {
    const r = get(db, `SELECT * FROM ${table} WHERE id=?`, [+parts[1]]); if (!r) throw new ApiError(404, "Not found"); return r;
  }
  if (method === "POST" && parts.length === 1) {
    const d = clean(table, body), cols = Object.keys(d);
    if (!cols.length) throw new ApiError(400, "Nothing to save");
    const stampCols = { clients: ["created_at"], cases: ["created_at", "updated_at"], intakes: ["submitted_at"], appointments: ["updated_at"], messages: ["sent_at"] }[table] || [];
    const extra = stampCols.filter((c) => !cols.includes(c));
    const id = run(db, `INSERT INTO ${table}(${[...cols, ...extra].join(",")}) VALUES (${[...cols, ...extra].map(() => "?").join(",")})`,
      [...Object.values(d), ...extra.map(nowStamp)]);
    touch(db, table, d);
    return created(get(db, `SELECT * FROM ${table} WHERE id=?`, [id]));
  }
  if (method === "PUT" && parts.length === 2) {
    const rid = +parts[1], d = clean(table, body), cols = Object.keys(d);
    if (cols.length) {
      const vals = Object.values(d);
      let sets = cols.map((c) => `${c}=?`).join(",");
      if (table === "appointments") { sets += ",updated_at=?"; vals.push(nowStamp()); }
      if (table === "cases") {
        sets += ",updated_at=?"; vals.push(nowStamp());
        if ("status" in d && !("completed_at" in d))
          sets += ["enrolled", "closed", "lost"].includes(d.status) ? `,completed_at=COALESCE(completed_at, '${isoDay(new Date())}')` : ",completed_at=NULL";
      }
      db.run(`UPDATE ${table} SET ${sets} WHERE id=?`, [...vals, rid]);
    }
    const row = get(db, `SELECT * FROM ${table} WHERE id=?`, [rid]);
    if (!row) throw new ApiError(404, "Not found");
    touch(db, table, row); return row;
  }
  if (method === "DELETE" && parts.length === 2) {
    const rid = +parts[1], row = get(db, `SELECT * FROM ${table} WHERE id=?`, [rid]);
    db.run(`DELETE FROM ${table} WHERE id=?`, [rid]);
    if (row) touch(db, table, row);
    return { ok: true };
  }
  throw new ApiError(405, "Method not allowed");
}

/* ---------------- request handling ---------------- */
function jsonResp(obj, code = 200) {
  return new Response(JSON.stringify(obj), { status: code, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}
async function handle(request) {
  const url = new URL(request.url), method = request.method;
  const parts = url.pathname.split("/").filter(Boolean).slice(1);
  const q = Object.fromEntries(url.searchParams);
  let body = {};
  if (method !== "GET" && method !== "HEAD") { try { body = JSON.parse((await request.text()) || "{}"); } catch (e) { return jsonResp({ error: "Invalid JSON" }, 400); } }
  if (parts[0] === "auth") {
    if (parts[1] === "status") return jsonResp({ enabled: false, user: null, lock_minutes: 0, users: [], demo: true });
    if (parts[1] === "logout") return jsonResp({ ok: true });
    return jsonResp({ error: "Logins aren't available in the online demo" }, 403);
  }
  if (parts[0] === "backup" && parts[1] === "raw" && method === "GET") {
    const db = await getDb();
    return new Response(db.export(), { headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" } });
  }
  if (parts[0] === "documents" && parts[2] === "file" && method === "GET") {
    const db = await getDb();
    const d = get(db, "SELECT * FROM documents WHERE id=?", [+parts[1]]), f = get(db, "SELECT data FROM document_files WHERE id=?", [+parts[1]]);
    if (!d || !f) return jsonResp({ error: "Document not found" }, 404);
    const safe = String(d.name).replace(/[^A-Za-z0-9._ -]/g, "_");
    return new Response(f.data, { headers: { "Content-Type": d.mime || "application/octet-stream", "Content-Disposition": `${url.searchParams.get("inline") ? "inline" : "attachment"}; filename="${safe}"`,
      "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox", "Cache-Control": "no-store" } });
  }
  if (parts[0] === "calendar.ics" && method === "GET") {
    const db = await getDb();
    const rows = all(db, "SELECT a.*, cl.name AS client_name FROM appointments a LEFT JOIN clients cl ON cl.id=a.client_id WHERE a.start >= ? AND a.status IN ('scheduled','confirmed','checked_in','completed','no_show') ORDER BY a.start", [isoDay(new Date(Date.now() - 30 * 864e5))]);
    const z = (v) => new Date(v).toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
    const esc = (t) => String(t || "").replace(/\\/g, "\\\\").replace(/[;,]/g, (m) => "\\" + m).replace(/\n/g, "\\n");
    const initials = (n) => n.split(/[\s-]+/).filter((w) => /^[A-Za-z]/.test(w)).map((w) => w[0].toUpperCase()).join(".") + ".";
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Argent Intake//Schedule//EN", "X-WR-CALNAME:Argent Intake"];
    for (const a of rows) lines.push("BEGIN:VEVENT", `UID:argent-appt-${a.id}@argentintake`, `DTSTAMP:${z(new Date())}`, `DTSTART:${z(a.start)}`, `DTEND:${z(a.end || a.start)}`,
      `SUMMARY:${esc(a.client_name ? `${initials(a.client_name)} - ${a.kind.replace(/_/g, " ")}` : a.title || a.kind)}`, `LOCATION:${esc(a.room)}`, "END:VEVENT");
    lines.push("END:VCALENDAR");
    return new Response(lines.join("\r\n") + "\r\n", { headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'attachment; filename="argent-intake-schedule.ics"' } });
  }
  if (parts[0] === "demo" && parts[1] === "reset" && method === "POST") {
    DB = null; try { await kv("del", "db"); } catch (e) {} await getDb(); return jsonResp({ ok: true });
  }
  // One request at a time, like a single database connection.
  const job = queue.then(async () => {
    const db = await getDb();
    try {
      db.run("BEGIN");
      let res = api(db, method, parts, q, body), code = method === "POST" ? 201 : 200;
      if (res instanceof Created) { res = res.body; code = 201; }
      if (res && res._replace) {           // restore: swap in the uploaded database
        db.run("COMMIT"); DB = new SQL.Database(res._replace); await persist(); return jsonResp({ ok: true });
      }
      db.run("COMMIT");
      if (method !== "GET") schedulePersist();
      return jsonResp(res, code);
    } catch (e) {
      try { db.run("ROLLBACK"); } catch (x) {}
      if (e instanceof ApiError) return jsonResp({ error: e.message }, e.code);
      if (/constraint/i.test(e.message)) return jsonResp({ error: "Database rule: " + e.message }, 409);
      return jsonResp({ error: String(e.message || e) }, 500);
    }
  });
  queue = job.catch(() => {});
  return job;
}
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin === self.location.origin && url.pathname.startsWith("/api/")) e.respondWith(handle(e.request));
});
