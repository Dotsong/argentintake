/* Argent Intake front end - plain JavaScript, no build step (same structure as MeridianDesk). */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const h = escHtml;
const view = () => $("#view");

const CASE_KINDS = [["new_to_medicare", "New to Medicare"], ["plan_change", "Plan change"], ["annual_review", "Annual review"],
  ["medigap", "Medicare Supplement"], ["part_d", "Part D"], ["service", "Service request"]];
const PIPELINE = [["new", "New"], ["contacted", "Contacted"], ["appointment", "Appointment set"], ["submitted", "Application submitted"], ["enrolled", "Enrolled"], ["lost", "Closed / lost"]];
const PLAN_TYPES = ["MAPD", "MA", "PDP", "Medigap", "D-SNP", "C-SNP", "I-SNP", "Dental / vision / hearing", "Hospital indemnity", "Other"];
const ELECTION_PERIODS = ["", "IEP (turning 65)", "ICEP", "AEP", "MA-OEP", "GEP", "SEP - moved", "SEP - loss of employer coverage", "SEP - Medicaid / Extra Help",
  "SEP - institutional", "SEP - chronic condition (C-SNP)", "SEP - 5-star plan", "SEP - other", "Medigap open enrollment", "Medigap guaranteed issue", "Medigap underwritten", "Not needed (service)"];
const LABELS = {
  kind: { ...Object.fromEntries(CASE_KINDS), ...INTAKE_KIND_LABEL, client: "Client", prospect: "Prospect", caregiver: "Caregiver", partner: "Referral partner" },
  status: { ...Object.fromEntries(PIPELINE), reviewing: "Reviewing", accepted: "Accepted", declined: "Declined", todo: "To do", doing: "Doing", done: "Done",
    pending: "Pending", active: "Active", terminated: "Terminated" },
  priority: { low: "Low", normal: "Normal", high: "High", urgent: "Urgent" },
  appointment_type: { phone: "Phone", video: "Video", in_person: "In person" },
  x: { open: "Open now", upcoming: "Upcoming", closed: "Closed" },
};
const lab = (group, v) => (LABELS[group] && LABELS[group][v]) || v || "";
const pill = (group, v, extra = "") => (v ? `<span class="pill ${h(v)} ${extra}">${h(lab(group, v))}</span>` : "");
const pad2 = (n) => String(n).padStart(2, "0");
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const fmtDate = (d) => {
  if (!d) return "";
  const x = new Date(d.length <= 10 ? d + "T00:00" : d.replace(" ", "T"));
  return isNaN(x) ? d : x.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
};
const fmtDT = (d) => {
  if (!d) return "";
  const x = new Date(d.replace(" ", "T"));
  return isNaN(x) ? d : x.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
};
const fmtShort = (d) => { const x = new Date((d || "").replace(" ", "T")); return isNaN(x) ? d : x.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); };
const nl = (s) => h(s || "");
const cap = (s) => (s || "").replace(/^./, (c) => c.toUpperCase());
const splitList = (s) => (s || "").split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);
const ageOf = (dob) => MEDICARE.age(dob);

async function api(path, opts = {}) {
  const init = { method: opts.method || "GET", headers: {} };
  if (init.method !== "GET") { init.body = JSON.stringify(opts.body ?? {}); init.headers["Content-Type"] = "application/json"; }
  const r = await fetch("/api/" + path, init);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { toast(data.error || "Something went wrong"); throw new Error(data.error); }
  return data;
}
function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast"; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2600);
}

/* ---------------- modal ---------------- */
function fieldHtml(f, v) {
  v = v ?? "";
  const cls = f.full ? "full" : "";
  const hint = f.hint ? ` <span class="hint">${h(f.hint)}</span>` : "";
  const L = `${h(f.label)}${f.req ? " *" : ""}${hint}`;
  if (f.type === "textarea") return `<label class="${cls}">${L}<textarea name="${f.k}" rows="${f.rows || 3}">${h(v)}</textarea></label>`;
  if (f.type === "select") {
    const opts = f.opts.map((o) => (Array.isArray(o) ? o : [o, lab(f.group || f.k, o) || o || "—"]));
    return `<label class="${cls}">${L}<select name="${f.k}">${opts.map(([val, txt]) => `<option value="${h(val)}"${String(val) === String(v) ? " selected" : ""}>${h(txt)}</option>`).join("")}</select></label>`;
  }
  if (f.type === "datetime-local") v = String(v).replace(" ", "T").slice(0, 16);
  return `<label class="${cls}">${L}<input type="${f.type || "text"}" name="${f.k}" value="${h(v)}"${f.req ? " required" : ""}${f.list ? ` list="${f.list}"` : ""}></label>`;
}
function openModal({ title, fields, values = {}, saveLabel = "Save", onSave, extra = "", onInput, wide }) {
  const bg = document.createElement("div");
  bg.className = "modal-bg";
  bg.innerHTML = `<div class="modal" ${wide ? 'style="width:min(920px,100%)"' : ""}><header><h2>${h(title)}</h2><button class="btn ghost" data-x>✕</button></header>
    <form class="body"><div class="form">${extra}${fields.map((f) => fieldHtml(f, values[f.k])).join("")}</div></form>
    <footer><button class="btn ghost" data-x>Cancel</button><button class="btn primary" data-save>${h(saveLabel)}</button></footer></div>`;
  document.body.appendChild(bg);
  const form = $("form", bg);
  const close = () => bg.remove();
  $$("[data-x]", bg).forEach((b) => b.onclick = close);
  bg.addEventListener("mousedown", (e) => { if (e.target === bg) close(); });
  const read = () => Object.fromEntries(fields.map((f) => [f.k, form.elements[f.k].value.trim()]));
  const save = async () => {
    const vals = read();
    const missing = fields.find((f) => f.req && !vals[f.k]);
    if (missing) { toast(`${missing.label} is required`); return; }
    try { await onSave(vals); close(); } catch (e) { /* toast shown */ }
  };
  $("[data-save]", bg).onclick = save;
  form.addEventListener("submit", (e) => { e.preventDefault(); save(); });
  if (onInput) { form.addEventListener("input", () => onInput(read(), bg)); onInput(read(), bg); }
  setTimeout(() => { const first = form.querySelector("input,textarea,select"); first && first.focus(); }, 30);
  return { bg, form, close, read };
}
const confirmBox = (msg) => window.confirm(msg);

/* ---------------- router ---------------- */
async function route() {
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const key = parts[0] || "";
  $$("#nav a").forEach((a) => a.classList.toggle("on", a.dataset.r === key));
  $("#gresults").hidden = true;
  // Redrawing the page you're already on (after a drag, a save, a status change...): keep the old
  // content until the new one is ready and stay at the same scroll position.
  const samePage = location.hash === route.lastHash && view().dataset.section === key;
  route.lastHash = location.hash;
  const y0 = window.scrollY;
  if (!samePage) view().innerHTML = `<p class="muted">Loading...</p>`;
  try {
    switch (parts[0]) {
      case undefined: await dashboardView(); break;
      case "intakes": parts[1] ? await intakeDetail(+parts[1]) : await intakesView(); break;
      case "cases": parts[1] ? await caseDetail(+parts[1], parts[2] || "overview") : await casesView(); break;
      case "clients": parts[1] ? await clientDetail(+parts[1]) : await clientsView(); break;
      case "policies": await policiesView(); break;
      case "schedule": await scheduleView(parts); break;
      case "compliance": await complianceView(); break;
      case "settings": await settingsView(); break;
      default: view().innerHTML = `<p>Page not found.</p>`;
    }
  } catch (e) { console.error(e); view().innerHTML = `<div class="card">Could not load this page: ${h(e.message)}</div>`; }
  if (samePage) window.scrollTo({ top: y0, behavior: "instant" });
  const v = view();
  if (v.dataset.section !== key) {
    v.classList.remove("enter"); void v.offsetWidth; v.classList.add("enter"); v.dataset.section = key;
    clearTimeout(v._enterT); v._enterT = setTimeout(() => v.classList.remove("enter"), 900);
  }
  countUp(v);
  refreshBadge();
}
async function refreshBadge() {
  const d = await api("intakes?status=new&limit=500").catch(() => []);
  const b = $("#nb-intake"); b.hidden = !d.length; b.textContent = d.length;
}
function countUp(root) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  $$("[data-count]", root).forEach((el) => {
    const n = +el.dataset.count; if (!n) return;
    const t0 = performance.now();
    const step = (t) => { const p = Math.min(1, (t - t0) / 600); el.textContent = Math.round(n * (1 - Math.pow(1 - p, 3))); if (p < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
}

/* ---------------- shared Medicare panels ---------------- */
// The facts the rules engine needs, merged from the client record and their intake answers
function medicareFacts(client, intakes = []) {
  const ans = Object.assign({}, ...intakes.map((i) => JSON.parse(i.data || "{}")));
  const c = client || {};
  return { ...ans, dob: c.dob || ans.dob, part_a_date: c.part_a_date || ans.part_a_date, part_b_date: c.part_b_date || ans.part_b_date,
    medicaid: c.medicaid || ans.medicaid, mbi: c.mbi || ans.mbi, authorized_rep: c.authorized_rep || ans.authorized_rep, language: c.language || ans.language };
}
function windowsHtml(facts, { compact } = {}) {
  const ws = MEDICARE.windows(facts).filter((w) => w.status !== "closed" && (!compact || w.status !== "info"));
  if (!ws.length) return `<div class="muted small">Add a date of birth and Medicare dates to see enrollment windows.</div>`;
  return `<ul class="windows">${ws.map((w) => `<li class="${w.status}"><div class="row"><b>${h(w.name)}</b><span class="grow"></span>
    ${w.status === "info" ? "" : pill("x", w.status, "win")}</div>
    ${w.start ? `<div class="small">${fmtDate(w.start)} – ${fmtDate(w.end)}${w.effective ? ` · coverage from ${fmtDate(w.effective)}` : ""}${w.status === "open" && w.end ? ` · <b>${Math.max(0, Math.round((new Date(w.end + "T23:59") - new Date()) / 864e5))} days left</b>` : ""}</div>` : ""}
    ${compact ? "" : `<div class="small muted">${h(w.note)}</div>`}</li>`).join("")}</ul>
    <div class="disclaimer" style="margin-top:8px">Decision support only. Confirm the election period with the carrier or CMS before submitting.</div>`;
}
function flagsHtml(facts, kind) {
  const fl = MEDICARE.flags(facts, { kind });
  if (!fl.length) return "";
  const warn = fl.filter((f) => f.level === "warn"), info = fl.filter((f) => f.level === "info");
  return `${warn.length ? `<div class="caution"><b>Before contacting or selling</b><ul>${warn.map((f) => `<li>${h(f.text)}</li>`).join("")}</ul></div>` : ""}
    ${info.length ? `<div class="notebox"><b>Notes for the agent</b><ul>${info.map((f) => `<li>${h(f.text)}</li>`).join("")}</ul></div>` : ""}`;
}
function soaPill(c) {
  const s = MEDICARE.soaCheck(c);
  const map = { ok: ["open", "SOA ✓"], late: ["urgent", "SOA < 48 h"], missing: ["urgent", "No SOA"], na: ["", ""] };
  const [cls, txt] = map[s.status];
  return txt ? `<span class="pill ${cls}" title="${h(s.text)}">${txt}</span>` : "";
}

/* ---------------- dashboard ---------------- */
function seasonBanner() {
  const ws = MEDICARE.windows({ current_coverage: "Medicare Advantage" });
  const aep = ws.find((w) => w.code === "AEP"), oep = ws.find((w) => w.code === "MA-OEP");
  const left = (w) => Math.max(0, Math.round((new Date(w.end + "T23:59") - new Date()) / 864e5));
  const until = (w) => Math.max(0, Math.round((new Date(w.start + "T00:00") - new Date()) / 864e5));
  if (aep.status === "open") return `<div class="season on"><b>Annual Enrollment Period is open</b> · ends ${fmtDate(aep.end)} (${left(aep)} days left) · changes start ${fmtDate(aep.effective)}</div>`;
  if (oep.status === "open") return `<div class="season on"><b>Medicare Advantage Open Enrollment is open</b> · ends ${fmtDate(oep.end)} (${left(oep)} days left) · MA members can make one change</div>`;
  const next = [aep, oep].filter((w) => w.status === "upcoming").sort((a, b) => a.start.localeCompare(b.start))[0];
  return next ? `<div class="season"><b>${h(next.name)}</b> opens ${fmtDate(next.start)} (in ${until(next)} days). Until then, clients need an IEP or a special enrollment period to change plans.</div>` : "";
}
async function dashboardView() {
  const d = await api("dashboard");
  const c = d.counts;
  const t65open = d.t65.filter((x) => x.open).length;
  const soaIssues = d.appointments.filter((a) => ["missing", "late"].includes(MEDICARE.soaCheck(a).status)).length;
  view().innerHTML = `
  <div class="page-head"><div><h1>Good ${greeting()}</h1><p>${new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</p></div></div>
  ${seasonBanner()}
  <div class="stats">
    <a class="stat ${c.new_intakes ? "alert" : ""}" href="#/intakes"><b data-count="${c.new_intakes}">${c.new_intakes}</b><span>New intakes</span></a>
    <a class="stat" href="#/cases"><b data-count="${c.open_cases}">${c.open_cases}</b><span>Open cases</span></a>
    <a class="stat ${soaIssues ? "alert" : ""}" href="#/compliance"><b data-count="${c.appointments_week}">${c.appointments_week}</b><span>Appointments this week${soaIssues ? ` · ${soaIssues} SOA issue${soaIssues > 1 ? "s" : ""}` : ""}</span></a>
    <a class="stat" href="#/clients"><b data-count="${d.t65.length}">${d.t65.length}</b><span>Turning 65 soon${t65open ? ` · ${t65open} in IEP now` : ""}</span></a>
    <a class="stat" href="#/policies"><b data-count="${c.pending_policies}">${c.pending_policies}</b><span>Pending applications</span></a>
    <a class="stat ${c.overdue_tasks ? "alert" : ""}" href="#/cases"><b data-count="${c.open_tasks}">${c.open_tasks}</b><span>Open tasks${c.overdue_tasks ? ` · ${c.overdue_tasks} overdue` : ""}</span></a>
  </div>
  <div class="viz-row two">${pipelineCard(d.pipeline)}${weeklyCard(d.weekly)}</div>
  <div class="grid g2">
    <div id="dash-today"></div>
    <div class="card"><h3>New intakes <a class="small" href="#/intakes">Inbox →</a></h3>
      ${d.intakes.length ? `<ul class="list">${d.intakes.map((i) => `<li>${pill("kind", i.kind)}<a href="#/intakes/${i.id}">${h(i.name)}</a><span class="muted small grow">${h((i.summary || "").slice(0, 70))}</span><span class="muted small">${fmtDate(i.submitted_at)}</span></li>`).join("")}</ul>` : `<div class="empty">No new intakes. Share the intake form or import an email.</div>`}
    </div>
    <div class="card"><h3>Upcoming appointments</h3>
      ${d.appointments.length ? `<ul class="list">${d.appointments.map((a) => `<li><span class="small when">${fmtDT(a.appointment_at)}</span><a class="grow" href="#/cases/${a.id}">${h(a.client_name || a.title)}</a>${pill("appointment_type", a.appointment_type)}${soaPill(a)}</li>`).join("")}</ul>` : `<div class="empty">No appointments scheduled.</div>`}
    </div>
    <div class="card"><h3>Turning 65 <span class="small muted">Initial Enrollment Period</span></h3>
      ${d.t65.length ? `<ul class="list">${d.t65.map((x) => `<li><a class="grow" href="#/clients/${x.id}">${h(x.name)}</a><span class="small muted">eligible ${fmtDate(x.eligible_month)}</span>${x.open ? `<span class="pill open">IEP open · ends ${fmtDate(x.iep_end)}</span>` : `<span class="pill upcoming">opens ${fmtDate(x.iep_start)}</span>`}</li>`).join("")}</ul>` : `<div class="empty">No clients turning 65 in the next 7 months (needs a date of birth and no Part B date).</div>`}
    </div>
    <div class="card"><h3>Due this week</h3>
      ${d.due_soon.length ? `<ul class="list">${d.due_soon.map((t) => `<li><span class="pill ${t.due_date < today() ? "urgent" : ""}">${fmtDate(t.due_date)}</span><span class="grow">${h(t.title)}</span><a class="small" href="#/cases/${t.case_id}/tasks">${h(t.case_title)}</a></li>`).join("")}</ul>` : `<div class="empty">Nothing due in the next 7 days.</div>`}
    </div>
    ${d.pending_policies.length ? `<div class="card"><h3>Pending applications <a class="small" href="#/policies">Book →</a></h3><ul class="list">${d.pending_policies.map((p) => `<li><a href="#/clients/${p.client_id}">${h(p.client_name || "")}</a><span class="grow small">${h(p.carrier || "")} ${h(p.plan_name || "")} ${p.plan_type ? `(${h(p.plan_type)})` : ""}</span><span class="small muted">eff. ${fmtDate(p.effective_date) || "TBD"}</span></li>`).join("")}</ul></div>` : ""}
  </div>`;
  todayScheduleCard($("#dash-today")).catch((e) => console.error(e));
}
function greeting() { const hr = new Date().getHours(); return hr < 12 ? "morning" : hr < 18 ? "afternoon" : "evening"; }
function pipelineCard(p) {
  const max = Math.max(1, ...PIPELINE.map(([k]) => p[k] || 0));
  return `<div class="card"><h3>Pipeline <a class="small" href="#/cases">Board →</a></h3>
    <div class="funnel">${PIPELINE.map(([k, t], i) => `<a class="frow" href="#/cases" style="--i:${i}"><span class="small">${t}</span><span class="track"><i class="${k}" style="width:${Math.round(100 * (p[k] || 0) / max)}%"></i></span><b>${p[k] || 0}</b></a>`).join("")}</div></div>`;
}
function weeklyCard(weeks) {
  const max = Math.max(1, ...weeks.map((w) => w.count));
  const W = 320, H = 130, bw = W / weeks.length;
  return `<div class="card"><h3>Intakes per week <span class="small muted">last 8 weeks</span></h3>
    <svg class="weekly" viewBox="0 0 ${W} ${H + 22}" role="img" aria-label="Intakes per week">
    ${weeks.map((w, i) => { const bh = Math.max(2, (H - 16) * w.count / max); return `<g><rect class="wbar" style="--i:${i}" x="${i * bw + 6}" y="${H - bh}" width="${bw - 12}" height="${bh}" rx="4"><title>${w.count} in week of ${fmtDate(w.week)}</title></rect>
      <text x="${i * bw + bw / 2}" y="${H - bh - 4}" class="v">${w.count || ""}</text><text x="${i * bw + bw / 2}" y="${H + 16}" class="d">${new Date(w.week + "T00:00").toLocaleDateString(undefined, { month: "numeric", day: "numeric" })}</text></g>`; }).join("")}
    </svg></div>`;
}

/* ---------------- intakes ---------------- */
const IS = { status: "new", kind: "" };
async function intakesView() {
  const list = await api(`intakes?status=${IS.status}&kind=${IS.kind}`);
  view().innerHTML = `
  <div class="page-head"><div><h1>Intake inbox</h1><p>Forms from clients, referral partners and existing members. Review, then turn them into cases.</p></div>
    <div class="row"><button class="btn primary" id="imp-open">Import email, text or PDF</button><a class="btn" href="/intake?kind=beneficiary" target="_blank">Client form</a><a class="btn" href="/intake?kind=referral" target="_blank">Referral form</a><a class="btn" href="/intake?kind=service" target="_blank">Service form</a></div></div>
  <div class="row" style="margin-bottom:12px">
    <div class="seg" id="st">${["new", "reviewing", "accepted", "declined", ""].map((s) => `<button data-v="${s}" class="${IS.status === s ? "on" : ""}">${s ? lab("status", s) : "All"}</button>`).join("")}</div>
    <div class="seg" id="kd">${[["", "All types"], ["beneficiary", "Clients"], ["referral", "Referrals"], ["service", "Service"]].map(([v, t]) => `<button data-v="${v}" class="${IS.kind === v ? "on" : ""}">${t}</button>`).join("")}</div>
  </div>
  ${list.length ? `<table class="tbl"><thead><tr><th>Received</th><th>Type</th><th>Name</th><th>Summary</th><th>Flags</th><th>Status</th></tr></thead><tbody>
    ${list.map((i) => { const a = JSON.parse(i.data || "{}"); const warn = MEDICARE.flags(a, { kind: i.kind }).filter((f) => f.level === "warn").length;
      return `<tr class="click" data-id="${i.id}"><td class="muted">${fmtDate(i.submitted_at)}</td><td>${pill("kind", i.kind)}</td><td><b>${h(i.kind === "referral" ? a.beneficiary_name || i.name : i.name)}</b>${a.sample ? ' <span class="pill" title="Demo data from the sample messages">sample</span>' : ""}<div class="muted small">${i.kind === "referral" ? `referred by ${h(i.name)}` : h(i.phone || i.email || "")}</div></td><td>${h((i.summary || "").slice(0, 110))}</td><td>${warn ? `<span class="pill urgent">${warn} to check</span>` : ""}${a.soa_signature ? ' <span class="pill open">SOA</span>' : ""}</td><td>${pill("status", i.status)}</td></tr>`; }).join("")}
  </tbody></table>` : `<div class="card empty">Nothing here.</div>`}`;
  $("#imp-open").onclick = () => openIntakeImport();
  $$("#st button").forEach((b) => b.onclick = () => { IS.status = b.dataset.v; intakesView(); });
  $$("#kd button").forEach((b) => b.onclick = () => { IS.kind = b.dataset.v; intakesView(); });
  $$("tr.click").forEach((r) => r.onclick = () => location.hash = `#/intakes/${r.dataset.id}`);
}

function answersHtml(kind, answers) {
  const hidden = ["original_text", "import_source", "sample", "paper_consent", "contact_basis", "soa_paper_date"];
  const ptc = answers.permission_to_contact ? `<span class="pill open">Permission to contact given</span>` : answers.contact_basis ? `<span class="pill upcoming" title="${h(answers.contact_basis)}">They contacted us</span>` : kind !== "referral" ? `<span class="pill urgent">No permission to contact</span>` : "";
  const paper = answers.paper_consent ? `<span class="pill planned" title="Check the signature on the original paper form">${h(answers.paper_consent)}</span>` : "";
  const src = `<div class="row small" style="margin-bottom:10px">${answers.import_source ? `<span class="pill client">${h(answers.import_source)}</span>` : ""}${ptc}${paper}</div>`;
  const orig = answers.original_text ? `<details class="orig"><summary>${/scan|pdf|photo/i.test(answers.import_source || "") ? "Text read from the document" : "Original message"}</summary><pre>${h(answers.original_text)}</pre></details>` : "";
  const fmt = (k, v) => k === "mbi" ? `${h(MEDICARE.mbiFormat(v))}${MEDICARE.mbiValid(v) ? "" : ' <span class="pill urgent">check format</span>'}` : /_date$|^dob$|_end$/.test(k) ? `${fmtDate(v)}${k === "dob" ? ` (age ${ageOf(v)})` : ""}` : h(v);
  return src + `<dl class="kv">${Object.entries(answers).filter(([k, v]) => v !== "" && v != null && !hidden.includes(k)).map(([k, v]) => `<dt>${h(intakeLabel(kind, k))}</dt><dd>${fmt(k, v)}</dd>`).join("")}</dl>` + orig;
}

async function intakeDetail(id) {
  const it = await api(`intakes/${id}`);
  const a = JSON.parse(it.data || "{}");
  const who = it.kind === "referral" ? a.beneficiary_name || it.name : it.name;
  view().innerHTML = `
  <div class="page-head"><div><a class="small" href="#/intakes">← Intake inbox</a><h1>${h(who)}</h1>
    <div class="row">${pill("kind", it.kind)}${pill("status", it.status)}${it.kind === "referral" ? `<span class="muted small">referred by ${h(it.name)}${a.referrer_org ? `, ${h(a.referrer_org)}` : ""}</span>` : ""}<span class="muted small">Received ${fmtDate(it.submitted_at)}</span></div></div>
    <div class="row no-print">
      ${it.case_id ? `<a class="btn jade" href="#/cases/${it.case_id}">Open case</a>` : `<button class="btn primary" id="conv">Accept → create case</button>`}
      ${it.status === "new" ? `<button class="btn" id="rev">Mark reviewing</button>` : ""}
      ${!it.case_id && it.status !== "declined" ? `<button class="btn" id="dec">Decline</button>` : ""}
      <button class="btn" onclick="print()">Print</button>
      <button class="btn danger" id="del">Delete</button></div></div>
  ${flagsHtml(a, it.kind)}
  <div class="grid g2 wide-left"><div class="card">${answersHtml(it.kind, a)}</div>
    ${it.kind !== "service" ? `<div class="card"><h3>Enrollment windows</h3>${windowsHtml(a)}</div>` : ""}</div>`;
  const set = async (status) => { await api(`intakes/${id}`, { method: "PUT", body: { status } }); route(); };
  $("#rev") && ($("#rev").onclick = () => set("reviewing"));
  $("#dec") && ($("#dec").onclick = () => set("declined"));
  $("#del").onclick = async () => { if (confirmBox("Delete this intake permanently?")) { await api(`intakes/${id}`, { method: "DELETE" }); location.hash = "#/intakes"; } };
  $("#conv") && ($("#conv").onclick = async () => {
    const [clients, s] = await Promise.all([api("clients"), api("settings")]);
    const email = it.kind === "referral" ? a.beneficiary_email : it.email;
    const match = clients.find((c) => (email && c.email === email) || (c.name.toLowerCase() === (who || "").toLowerCase() && (!a.dob || !c.dob || c.dob === a.dob)));
    openModal({
      title: "Create case from intake", saveLabel: "Create case",
      fields: [
        { k: "kind", label: "Case type", type: "select", opts: [["", "Automatic (from the intake)"], ...CASE_KINDS] },
        { k: "client_id", label: "Client record", type: "select", full: true,
          opts: [["", `Create new record for ${who}`], ...clients.map((c) => [c.id, `${c.name}${c.dob ? " · " + fmtDate(c.dob) : ""}${c.email ? " · " + c.email : ""}`])] },
        { k: "agent", label: "Agent" },
        { k: "title", label: "Title (optional)", hint: "Default: name - case type" },
      ],
      values: { client_id: match ? match.id : "", agent: s.agent_name || "" },
      extra: match ? `<div class="full small notebox" style="grid-column:1/-1">Matched an existing record: <b>${h(match.name)}</b>. Choose "Create new record" if it's a different person.</div>` : "",
      onSave: async (v) => {
        const r = await api(`intakes/${id}/convert`, { method: "POST", body: v });
        toast("Case created"); location.hash = `#/cases/${r.case_id}`;
      },
    });
  });
}

/* ---------------- cases ---------------- */
const CS = { kind: "", mode: "board", q: "" };
const BOARD = ["new", "contacted", "appointment", "submitted", "enrolled"];
async function casesView() {
  const list = await api(`cases?kind=${CS.kind}&q=${encodeURIComponent(CS.q)}`);
  view().innerHTML = `
  <div class="page-head compact"><div><h1>Cases</h1><p>From first contact to enrollment. Drag cards to move them along.</p></div></div>
  <div class="row case-filters">
    <div class="seg" id="ck">${[["", "All"], ...CASE_KINDS].map(([v, t]) => `<button data-v="${v}" class="${CS.kind === v ? "on" : ""}">${t}</button>`).join("")}</div>
    <input id="cq" placeholder="Filter..." value="${h(CS.q)}" style="width:180px">
    <span class="grow"></span>
    <div class="seg" id="cm">${[["board", "Board"], ["list", "List"]].map(([v, t]) => `<button data-v="${v}" class="${CS.mode === v ? "on" : ""}">${t}</button>`).join("")}</div>
  </div>
  <div id="cbody"></div>`;
  $$("#ck button").forEach((b) => b.onclick = () => { CS.kind = b.dataset.v; casesView(); });
  $$("#cm button").forEach((b) => b.onclick = () => { CS.mode = b.dataset.v; casesView(); });
  let tmr; $("#cq").oninput = (e) => { clearTimeout(tmr); tmr = setTimeout(() => { CS.q = e.target.value; casesView().then(() => { const i = $("#cq"); i.focus(); i.setSelectionRange(99, 99); }); }, 300); };
  const body = $("#cbody");
  if (CS.mode === "list") {
    body.innerHTML = list.length ? `<table class="tbl"><thead><tr><th>Case</th><th>Type</th><th>Client</th><th>Stage</th><th>Appointment</th><th>Election period</th><th>Tasks</th><th>Last activity</th></tr></thead><tbody>
      ${list.map((c) => `<tr class="click" data-id="${c.id}"><td><b>${h(c.title)}</b> ${c.priority !== "normal" ? pill("priority", c.priority) : ""}</td><td>${pill("kind", c.kind)}</td><td>${h(c.client_name || "")}</td><td>${pill("status", c.status)}</td><td>${c.appointment_at ? `${fmtDT(c.appointment_at)} ${soaPill(c)}` : ""}</td><td class="small">${h(c.election_period || "")}</td><td>${c.tasks_done}/${c.task_count}</td><td class="muted">${fmtDate(c.last_activity)}</td></tr>`).join("")}</tbody></table>` : `<div class="card empty">No cases yet. Accept an intake to create one.</div>`;
    $$("tr.click", body).forEach((r) => r.onclick = () => location.hash = `#/cases/${r.dataset.id}`);
    return;
  }
  body.innerHTML = `<div class="board">${BOARD.map((s) => {
    const items = list.filter((c) => c.status === s);
    return `<div class="col" data-s="${s}"><h4>${lab("status", s)}<span>${items.length}</span></h4>${items.map((c) => `
      <div class="kcard" draggable="true" data-id="${c.id}">${pill("kind", c.kind)} ${c.priority !== "normal" ? pill("priority", c.priority) : ""}
        <b>${h(c.client_name || c.title)}</b><div class="meta">${c.appointment_at ? `<span>${fmtShort(c.appointment_at)}</span>${soaPill(c)}` : ""}${c.effective_date && !c.appointment_at ? `<span>Eff. ${fmtDate(c.effective_date)}</span>` : ""}${c.election_period ? `<span class="ep" title="${h(c.election_period)}">${h(c.election_period)}</span>` : ""}</div>
        ${c.task_count ? `<div class="bar"><i style="width:${Math.round(100 * c.tasks_done / c.task_count)}%"></i></div>` : ""}</div>`).join("")}</div>`;
  }).join("")}</div>
  ${list.some((c) => c.status === "lost") ? `<p class="small muted">${list.filter((c) => c.status === "lost").length} closed / lost case(s) are in the List view.</p>` : ""}`;
  $$(".kcard", body).forEach((k) => {
    k.onclick = () => location.hash = `#/cases/${k.dataset.id}`;
    k.ondragstart = (e) => e.dataTransfer.setData("text/plain", k.dataset.id);
  });
  $$(".col", body).forEach((col) => {
    col.ondragover = (e) => { e.preventDefault(); col.classList.add("drop"); };
    col.ondragleave = () => col.classList.remove("drop");
    col.ondrop = async (e) => { e.preventDefault(); col.classList.remove("drop"); const id = e.dataTransfer.getData("text/plain"); await api(`cases/${id}`, { method: "PUT", body: { status: col.dataset.s } }); casesView(); };
  });
}

async function caseFields() {
  const clients = await api("clients");
  return [
    { k: "title", label: "Title", full: true, req: true },
    { k: "kind", label: "Case type", type: "select", opts: CASE_KINDS },
    { k: "client_id", label: "Client", type: "select", opts: [["", "None"], ...clients.map((c) => [c.id, c.name])] },
    { k: "status", label: "Stage", type: "select", opts: PIPELINE },
    { k: "priority", label: "Priority", type: "select", opts: [["low", "Low"], ["normal", "Normal"], ["high", "High"], ["urgent", "Urgent"]] },
    { k: "agent", label: "Agent" },
    { k: "election_period", label: "Election period", type: "select", opts: ELECTION_PERIODS },
    { k: "appointment_at", label: "Appointment", type: "datetime-local" },
    { k: "appointment_type", label: "Appointment type", type: "select", opts: [["", "—"], ["phone", "Phone"], ["video", "Video"], ["in_person", "In person"]] },
    { k: "soa_signed_at", label: "Scope of Appointment signed", type: "datetime-local" },
    { k: "soa_method", label: "SOA method", type: "select", opts: ["", "Intake form (e-signature)", "Paper", "Phone (recorded)", "Carrier e-SOA", "Email / text link"] },
    { k: "soa_products", label: "SOA products", full: true, hint: "Comma separated" },
    { k: "effective_date", label: "Effective date", type: "date" },
    { k: "follow_up", label: "Next follow-up", type: "date" },
    { k: "description", label: "Notes", type: "textarea", full: true, rows: 4 },
    { k: "goals", label: "What matters to the client", type: "textarea", full: true, rows: 2 },
    { k: "lost_reason", label: "Closed / lost reason", full: true },
  ];
}
async function newCase(preset = {}) {
  const s = await api("settings");
  openModal({
    title: "New case", fields: await caseFields(), wide: true,
    values: { kind: CS.kind || "plan_change", status: "new", priority: "normal", agent: s.agent_name || "", ...preset },
    onSave: async (v) => { const c = await api("cases", { method: "POST", body: v }); location.hash = `#/cases/${c.id}`; },
  });
}

async function caseDetail(id, tab) {
  const c = await api(`cases/${id}`);
  const facts = medicareFacts(c.client, c.intakes);
  const tabs = [["overview", "Overview"], ["tasks", `Tasks (${c.tasks.filter((t) => t.status !== "done").length})`],
    ["log", `Activity (${c.activities.length})`], ["plans", `Plans (${c.policies.length})`], ["intake", "Intake"]];
  view().innerHTML = `
  <div class="page-head"><div><a class="small" href="#/cases">← Cases</a><h1>${h(c.title)}</h1>
    <div class="row">${pill("kind", c.kind)}${pill("status", c.status)}${c.priority !== "normal" ? pill("priority", c.priority) : ""}
      ${c.client_name ? `<a href="#/clients/${c.client_id}">${h(c.client_name)}</a>` : ""}
      ${c.agent ? `<span class="muted small">Agent: ${h(c.agent)}</span>` : ""}
      ${c.election_period ? `<span class="pill">${h(c.election_period)}</span>` : ""}</div></div>
    <div class="row no-print"><button class="btn" id="appt">Book appointment</button><button class="btn jade" id="enr">Record application</button><button class="btn" id="edit">Edit</button><button class="btn" onclick="print()">Print</button><button class="btn danger" id="del">Delete</button></div></div>
  <div class="stepper">${PIPELINE.slice(0, 5).map(([k, t], i) => { const cur = PIPELINE.findIndex(([x]) => x === c.status); return `<button data-s="${k}" class="${i < cur ? "past" : i === cur ? "on" : ""}">${t}</button>`; }).join("")}<button data-s="lost" class="${c.status === "lost" ? "on lost" : "lostbtn"}">Close / lost</button></div>
  <div class="tabs">${tabs.map(([k, t]) => `<a href="#/cases/${id}/${k}" class="${tab === k ? "on" : ""}">${t}</a>`).join("")}</div>
  <div id="tab"></div>`;
  $$(".stepper button").forEach((b) => b.onclick = async () => {
    const body = { status: b.dataset.s };
    if (b.dataset.s === "lost") { const r = prompt("Why is this case closed? (e.g. kept current plan, went with another agent, not eligible)"); if (r === null) return; body.lost_reason = r; }
    await api(`cases/${id}`, { method: "PUT", body }); route();
  });
  $("#edit").onclick = async () => openModal({ title: "Edit case", fields: await caseFields(), values: c, wide: true,
    onSave: async (v) => { await api(`cases/${id}`, { method: "PUT", body: v }); route(); } });
  $("#del").onclick = async () => { if (confirmBox("Delete this case with its tasks and activity log? Plans stay on the client's record.")) { await api(`cases/${id}`, { method: "DELETE" }); location.hash = "#/cases"; } };
  $("#appt").onclick = () => apptEditor({ client_id: c.client_id || "", case_id: c.id, kind: KIND_FOR_CASE[c.kind] || "consultation", date: today() });
  $("#enr").onclick = () => enrollModal(c);
  const T = $("#tab");
  if (tab === "tasks") return caseTasks(c, T);
  if (tab === "log") return caseLog(c, T);
  if (tab === "plans") return casePlans(c, T);
  if (tab === "intake") {
    T.innerHTML = c.intakes.length ? c.intakes.map((it) => { const a = JSON.parse(it.data || "{}"); return `<div class="card"><h3>${h(lab("kind", it.kind))} · ${fmtDate(it.submitted_at)} <a class="small" href="#/intakes/${it.id}">Open →</a></h3>${answersHtml(it.kind, a)}</div>`; }).join("")
      : `<div class="card empty">This case wasn't created from an intake form.</div>`;
    return;
  }
  // overview
  const soa = MEDICARE.soaCheck(c);
  const cl = c.client || {};
  const done = c.tasks.filter((t) => t.status === "done").length;
  T.innerHTML = `
  ${flagsHtml({ ...facts, soa_signature: c.soa_signed_at || facts.soa_signature, soa_products: c.soa_products || facts.soa_products, contact_basis: facts.contact_basis || (c.client && c.client.ptc_date ? "ptc" : "") },
    c.kind === "service" ? "service" : c.intakes[0] ? c.intakes[0].kind : "beneficiary")}
  <div class="grid g2">
    <div>
      <div class="card"><h3>Appointment &amp; Scope of Appointment</h3>
        ${c.appointment_at ? `<div class="big-when">${fmtDT(c.appointment_at)} ${pill("appointment_type", c.appointment_type)}</div>` : ""}
        ${soa.text && c.appointment_at ? `<div class="soa ${soa.status}">${h(soa.text)}</div>` : ""}
        <div id="case-sched"></div>
        ${c.soa_method ? `<div class="small muted">Method: ${h(c.soa_method)}</div>` : ""}
        ${!c.soa_signed_at && c.kind !== "service" ? `<div class="row" style="margin-top:8px"><button class="btn sm" id="soa-now">Record SOA signed now</button></div>` : ""}
      </div>
      <div class="card"><h3>Client <a class="small" href="#/clients/${c.client_id}">${c.client ? "Record →" : ""}</a></h3>
        ${c.client ? `<dl class="kv"><dt>Name</dt><dd>${h(cl.name)}</dd>${cl.dob ? `<dt>Date of birth</dt><dd>${fmtDate(cl.dob)} (age ${ageOf(cl.dob)})</dd>` : ""}
          ${cl.phone ? `<dt>Phone</dt><dd>${h(cl.phone)}</dd>` : ""}${cl.email ? `<dt>Email</dt><dd>${h(cl.email)}</dd>` : ""}${cl.zip ? `<dt>ZIP / county</dt><dd>${h(cl.zip)}${cl.county ? ` · ${h(cl.county)}` : ""}</dd>` : ""}
          ${cl.mbi ? `<dt>Medicare number</dt><dd><span class="mbi" data-mbi="${h(cl.mbi)}">${h(MEDICARE.mbiMask(cl.mbi))}</span> <button class="btn ghost sm" data-show>show</button></dd>` : ""}
          ${cl.part_a_date || cl.part_b_date ? `<dt>Part A / B</dt><dd>${fmtDate(cl.part_a_date) || "—"} / ${fmtDate(cl.part_b_date) || "—"}</dd>` : ""}
          ${cl.medicaid ? `<dt>Medicaid / LIS</dt><dd>${h(cl.medicaid)}</dd>` : ""}${cl.authorized_rep ? `<dt>Authorized rep</dt><dd>${h(cl.authorized_rep)}</dd>` : ""}</dl>` : `<div class="muted">No client linked.</div>`}
        ${(c.client_policies || []).filter((p) => p.status === "active").length ? `<h3 style="margin-top:12px">Current plans</h3><ul class="list">${c.client_policies.filter((p) => p.status === "active").map((p) => `<li><span class="grow">${h(p.carrier)} ${h(p.plan_name)}</span>${p.plan_type ? `<span class="pill">${h(p.plan_type)}</span>` : ""}</li>`).join("")}</ul>` : ""}
      </div>
      <div class="card"><h3>Notes</h3><div class="pre small">${nl(c.description) || '<span class="muted">No notes.</span>'}</div>
        ${c.goals ? `<h3 style="margin-top:14px">What matters to the client</h3><div>${splitList(c.goals).map((g) => `<span class="chip">${h(g)}</span>`).join("")}</div>` : ""}
        ${c.lost_reason ? `<h3 style="margin-top:14px">Closed / lost reason</h3><div>${h(c.lost_reason)}</div>` : ""}</div>
    </div>
    <div>
      <div class="card"><h3>Enrollment windows</h3>${windowsHtml(facts)}</div>
      <div class="card"><h3>Progress</h3>
        <dl class="kv"><dt>Tasks</dt><dd>${done} of ${c.tasks.length} done</dd><dt>Activity</dt><dd>${c.activities.length}${c.activities[0] ? ` · last ${fmtDate(c.activities[0].date)}` : ""}</dd>
        ${c.effective_date ? `<dt>Effective</dt><dd>${fmtDate(c.effective_date)}</dd>` : ""}${c.follow_up ? `<dt>Follow-up</dt><dd>${fmtDate(c.follow_up)}</dd>` : ""}<dt>Created</dt><dd>${fmtDate(c.created_at)}</dd></dl>
        ${c.tasks.length ? `<div class="bar"><i style="width:${Math.round(100 * done / c.tasks.length)}%"></i></div>` : ""}</div>
    </div></div>`;
  caseScheduleCard(c, $("#case-sched", T)).catch((e) => console.error(e));
  $("[data-show]", T) && ($("[data-show]", T).onclick = (e) => { const m = $(".mbi", T); m.textContent = MEDICARE.mbiFormat(m.dataset.mbi); e.target.remove(); });
  $("#soa-now") && ($("#soa-now").onclick = () => openModal({
    title: "Record Scope of Appointment", saveLabel: "Save",
    fields: [{ k: "soa_signed_at", label: "Signed", type: "datetime-local", req: true }, { k: "soa_method", label: "Method", type: "select", opts: ["Paper", "Phone (recorded)", "Carrier e-SOA", "Email / text link", "Intake form (e-signature)"] },
      { k: "soa_products", label: "Products", full: true, hint: SOA_PRODUCTS.join(" · ") }],
    values: { soa_signed_at: new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16), soa_products: SOA_PRODUCTS.slice(0, 2).join(", ") },
    onSave: async (v) => { await api(`cases/${id}`, { method: "PUT", body: v }); route(); },
  }));
}

async function enrollModal(c) {
  const s = await api("settings");
  const ws = MEDICARE.windows(medicareFacts(c.client, c.intakes)).filter((w) => w.status === "open");
  const next = new Date(); next.setMonth(next.getMonth() + 1, 1);
  openModal({
    title: "Record application", saveLabel: "Save application", wide: true,
    fields: [
      { k: "carrier", label: "Carrier", req: true, list: "carrier-list" }, { k: "plan_name", label: "Plan name", req: true },
      { k: "plan_type", label: "Plan type", type: "select", opts: PLAN_TYPES }, { k: "plan_id", label: "Contract-plan ID", hint: "e.g. H1234-005" },
      { k: "effective_date", label: "Effective date", type: "date" }, { k: "election_period", label: "Election period", type: "select", opts: ELECTION_PERIODS },
      { k: "confirmation", label: "Confirmation / application #" }, { k: "premium", label: "Monthly premium" },
      { k: "status", label: "Status", type: "select", opts: [["pending", "Submitted - pending"], ["active", "Approved - active"]] },
      { k: "notes", label: "Notes", type: "textarea", full: true, rows: 2 },
    ],
    values: { plan_type: "MAPD", effective_date: (ws.find((w) => w.effective) || {}).effective || `${next.getFullYear()}-${pad2(next.getMonth() + 1)}-01`, election_period: c.election_period || "", status: "pending" },
    extra: `<datalist id="carrier-list">${splitList(s.carriers).map((x) => `<option value="${h(x)}">`).join("")}</datalist>${ws.length ? `<div class="full notebox small" style="grid-column:1/-1">Open now for this client: ${ws.map((w) => h(w.name)).join(" · ")}</div>` : ""}`,
    onSave: async (v) => { await api(`cases/${c.id}/enroll`, { method: "POST", body: v }); toast("Application recorded"); location.hash = `#/cases/${c.id}/plans`; route(); },
  });
}

function caseTasks(c, T) {
  T.innerHTML = `<div class="card">
    <form id="tf" class="row" style="margin-bottom:8px"><input name="title" class="grow" placeholder="Add a task and press Enter"><input name="due" type="date"><input name="who" placeholder="Assignee" style="width:140px"><button class="btn primary">Add</button></form>
    ${c.tasks.length ? c.tasks.map((t) => `<div class="task ${t.status}" data-id="${t.id}">
      <input type="checkbox" ${t.status === "done" ? "checked" : ""}><span class="t">${h(t.title)}</span>
      ${t.assignee ? `<span class="muted small">${h(t.assignee)}</span>` : ""}
      <input type="date" value="${h(t.due_date || "")}" class="small" style="padding:3px 6px;${t.due_date && t.due_date < today() && t.status !== "done" ? "border-color:var(--warn);color:var(--warn)" : ""}">
      <button class="btn ghost sm" data-ed>Edit</button><button class="btn ghost sm danger" data-del>✕</button></div>`).join("") : `<div class="empty">No tasks yet.</div>`}</div>`;
  $("#tf").onsubmit = async (e) => {
    e.preventDefault(); const f = e.target;
    if (!f.title.value.trim()) return;
    await api("tasks", { method: "POST", body: { case_id: c.id, title: f.title.value.trim(), due_date: f.due.value, assignee: f.who.value, sort: c.tasks.length } });
    route();
  };
  $$(".task", T).forEach((row) => {
    const id = row.dataset.id;
    $("input[type=checkbox]", row).onchange = async (e) => { await api(`tasks/${id}`, { method: "PUT", body: { status: e.target.checked ? "done" : "todo" } }); route(); };
    $("input[type=date]", row).onchange = async (e) => { await api(`tasks/${id}`, { method: "PUT", body: { due_date: e.target.value } }); toast("Due date saved"); };
    $("[data-del]", row).onclick = async () => { await api(`tasks/${id}`, { method: "DELETE" }); route(); };
    $("[data-ed]", row).onclick = () => { const t = c.tasks.find((x) => x.id == id); openModal({ title: "Edit task", values: t,
      fields: [{ k: "title", label: "Task", full: true, req: true }, { k: "status", label: "Status", type: "select", opts: ["todo", "doing", "done"], group: "status" }, { k: "assignee", label: "Assignee" }, { k: "due_date", label: "Due", type: "date" }],
      onSave: async (v) => { await api(`tasks/${id}`, { method: "PUT", body: v }); route(); } }); };
  });
}

function activityHtml(e) {
  const meta = [e.direction && cap(e.direction), e.duration_min && `${e.duration_min} min`].filter(Boolean).join(" · ");
  const chk = (v, yes, no) => v === "yes" ? `<span class="pill open">${yes}</span>` : v === "no" ? `<span class="pill urgent">${no}</span>` : "";
  return `<div class="entry ${h(e.kind)}"><div class="when">${fmtDate(e.date)} · ${h(cap(e.kind))}${meta ? ` · ${h(meta)}` : ""} ${["call", "meeting"].includes(e.kind) ? chk(e.recorded, "recorded", "not recorded") + " " + chk(e.disclaimer_read, "TPMO disclaimer read", "no disclaimer") : ""}</div>
    ${e.summary ? `<div class="pre"><b>${nl(e.summary)}</b></div>` : ""}
    ${e.outcome || e.next_steps ? `<dl class="kv">${e.outcome ? `<dt>Outcome</dt><dd>${nl(e.outcome)}</dd>` : ""}${e.next_steps ? `<dt>Next steps</dt><dd>${nl(e.next_steps)}</dd>` : ""}</dl>` : ""}</div>`;
}
function caseLog(c, T) {
  T.innerHTML = `<div class="row no-print" style="margin-bottom:14px">
      <button class="btn primary" data-k="call">+ Call</button><button class="btn" data-k="meeting">+ Meeting</button><button class="btn" data-k="email">+ Email / text</button><button class="btn" data-k="note">+ Note</button></div>
    <div class="card">${c.activities.length ? c.activities.map((e) => `<div style="position:relative">${activityHtml(e)}<div class="no-print" style="position:absolute;top:0;right:0"><button class="btn ghost sm" data-ed="${e.id}">Edit</button><button class="btn ghost sm danger" data-del="${e.id}">✕</button></div></div>`).join("")
      : `<div class="empty">No activity yet. Log calls and meetings here (sales calls must be recorded and kept for 10 years).</div>`}</div>`;
  const open = (kind, e = {}) => {
    const talk = ["call", "meeting"].includes(kind);
    const fields = [
      { k: "date", label: "Date", type: "date" },
      { k: "kind", label: "Type", type: "select", opts: [["call", "Call"], ["meeting", "Meeting"], ["email", "Email / text"], ["note", "Note"], ["enrollment", "Enrollment"], ["milestone", "Milestone"]] },
      { k: "summary", label: "Summary", type: "textarea", full: true, rows: 3 },
    ];
    if (talk) fields.push(
      { k: "direction", label: "Direction", type: "select", opts: [["outbound", "Outbound"], ["inbound", "Inbound"]] },
      { k: "duration_min", label: "Minutes", type: "number" },
      { k: "recorded", label: "Recorded?", type: "select", opts: [["", "—"], ["yes", "Yes"], ["no", "No"]], hint: "Required for marketing & enrollment calls" },
      { k: "disclaimer_read", label: "TPMO disclaimer read?", type: "select", opts: [["", "—"], ["yes", "Yes"], ["no", "No"]], hint: "Within the first minute" });
    fields.push({ k: "outcome", label: "Outcome", full: true }, { k: "next_steps", label: "Next steps", full: true });
    openModal({
      title: e.id ? "Edit activity" : `New ${kind === "email" ? "email / text" : kind}`, fields,
      values: { date: today(), kind, direction: "outbound", ...e },
      onSave: async (v) => {
        v.case_id = c.id;
        if (e.id) await api(`activities/${e.id}`, { method: "PUT", body: v }); else await api("activities", { method: "POST", body: v });
        if (c.status === "new" && ["call", "meeting", "email"].includes(v.kind)) await api(`cases/${c.id}`, { method: "PUT", body: { status: "contacted" } });
        route();
      },
    });
  };
  $$("[data-k]", T).forEach((b) => b.onclick = () => open(b.dataset.k));
  $$("[data-ed]", T).forEach((b) => b.onclick = () => { const e = c.activities.find((x) => x.id == b.dataset.ed); open(e.kind, e); });
  $$("[data-del]", T).forEach((b) => b.onclick = async () => { if (confirmBox("Delete this entry?")) { await api(`activities/${b.dataset.del}`, { method: "DELETE" }); route(); } });
}

function policyRows(list, { client } = {}) {
  return `<table class="tbl"><thead><tr>${client ? "<th>Client</th>" : ""}<th>Carrier / plan</th><th>Type</th><th>Effective</th><th>Status</th><th>Confirmation</th><th>Premium</th><th></th></tr></thead><tbody>
    ${list.map((p) => `<tr>${client ? `<td><a href="#/clients/${p.client_id}">${h(p.client_name || "")}</a></td>` : ""}<td><b>${h(p.carrier || "")}</b> ${h(p.plan_name || "")}${p.plan_id ? `<div class="small muted">${h(p.plan_id)}</div>` : ""}</td><td>${h(p.plan_type || "")}</td><td>${fmtDate(p.effective_date)}${p.end_date ? ` – ${fmtDate(p.end_date)}` : ""}</td><td>${pill("status", p.status)}</td><td class="small">${h(p.confirmation || "")}</td><td>${h(p.premium || "")}</td>
      <td class="no-print"><button class="btn ghost sm" data-ped="${p.id}">Edit</button></td></tr>`).join("")}</tbody></table>`;
}
function wirePolicyEdits(root, list) {
  $$("[data-ped]", root).forEach((b) => b.onclick = () => {
    const p = list.find((x) => x.id == b.dataset.ped);
    openModal({ title: "Edit plan", wide: true, values: p,
      fields: [{ k: "carrier", label: "Carrier" }, { k: "plan_name", label: "Plan name" }, { k: "plan_type", label: "Plan type", type: "select", opts: PLAN_TYPES },
        { k: "plan_id", label: "Contract-plan ID" }, { k: "effective_date", label: "Effective", type: "date" }, { k: "end_date", label: "Ended", type: "date" },
        { k: "status", label: "Status", type: "select", opts: ["pending", "active", "terminated", "declined"], group: "status" }, { k: "confirmation", label: "Confirmation #" },
        { k: "premium", label: "Premium" }, { k: "notes", label: "Notes", type: "textarea", full: true }],
      onSave: async (v) => {
        await api(`policies/${p.id}`, { method: "PUT", body: v });
        if (v.status === "active" && p.case_id) await api(`cases/${p.case_id}`, { method: "PUT", body: { status: "enrolled" } });
        route();
      } });
  });
}
function casePlans(c, T) {
  T.innerHTML = `<div class="row no-print" style="margin-bottom:14px"><button class="btn jade" id="enr2">Record application</button></div>
    ${c.policies.length ? policyRows(c.policies) : `<div class="card empty">No applications on this case yet.</div>`}`;
  $("#enr2").onclick = () => enrollModal(c);
  wirePolicyEdits(T, c.policies);
}

/* ---------------- clients ---------------- */
const CLIENT_FIELDS = [
  { k: "name", label: "Name", req: true },
  { k: "kind", label: "Type", type: "select", opts: ["prospect", "client", "caregiver", "partner"] },
  { k: "dob", label: "Date of birth", type: "date" }, { k: "phone", label: "Phone", type: "tel" },
  { k: "email", label: "Email", type: "email" }, { k: "preferred_contact", label: "Preferred contact", type: "select", opts: ["", "Phone", "Text", "Email"] },
  { k: "address", label: "Address", full: true }, { k: "zip", label: "ZIP" }, { k: "county", label: "County" },
  { k: "mbi", label: "Medicare number (MBI)", hint: "11 characters" }, { k: "medicaid", label: "Medicaid / Extra Help", type: "select", opts: ["", "No", "Full Medicaid", "Medicare Savings Program", "Extra Help (LIS)", "Not sure"] },
  { k: "part_a_date", label: "Part A effective", type: "date" }, { k: "part_b_date", label: "Part B effective", type: "date" },
  { k: "language", label: "Language" }, { k: "ptc_date", label: "Permission to contact given", type: "date" },
  { k: "authorized_rep", label: "Authorized representative / POA", full: true },
  { k: "notes", label: "Notes", type: "textarea", full: true },
];
const CL = { q: "", kind: "" };
async function clientsView() {
  const list = await api(`clients?q=${encodeURIComponent(CL.q)}&kind=${CL.kind}`);
  view().innerHTML = `<div class="page-head"><div><h1>Clients</h1><p>Beneficiaries, prospects, caregivers and referral partners.</p></div><button class="btn primary" id="nc">New record</button></div>
  <div class="row" style="margin-bottom:12px"><div class="seg" id="ck">${[["", "All"], ["client", "Clients"], ["prospect", "Prospects"], ["caregiver", "Caregivers"], ["partner", "Partners"]].map(([v, t]) => `<button data-v="${v}" class="${CL.kind === v ? "on" : ""}">${t}</button>`).join("")}</div><input id="cq" placeholder="Search name, phone, ZIP, MBI..." value="${h(CL.q)}" style="width:260px"></div>
  ${list.length ? `<table class="tbl"><thead><tr><th>Name</th><th>Type</th><th>Age</th><th>Phone</th><th>ZIP</th><th>Medicare</th><th>Added</th></tr></thead><tbody>${list.map((c) => {
    const ag = ageOf(c.dob), elig = MEDICARE.eligibilityMonth(c.dob);
    const t65 = elig && !c.part_b_date && (elig - new Date()) / 864e5 < 215 && (elig - new Date()) / 864e5 > -120;
    return `<tr class="click" data-id="${c.id}"><td><b>${h(c.name)}</b>${t65 ? ' <span class="pill upcoming">turning 65</span>' : ""}</td><td>${pill("kind", c.kind)}</td><td>${ag ?? ""}</td><td>${h(c.phone || "")}</td><td>${h(c.zip || "")}</td><td class="small">${c.part_b_date ? `A/B since ${fmtDate(c.part_b_date)}` : c.medicaid && c.medicaid !== "No" ? h(c.medicaid) : ""}</td><td class="muted">${fmtDate(c.created_at)}</td></tr>`; }).join("")}</tbody></table>` : `<div class="card empty">No records yet. Accepted intakes create records automatically.</div>`}`;
  $("#nc").onclick = () => openModal({ title: "New record", fields: CLIENT_FIELDS, wide: true, values: { kind: CL.kind || "prospect" }, onSave: async (v) => { const c = await api("clients", { method: "POST", body: v }); location.hash = `#/clients/${c.id}`; } });
  $$("#ck button").forEach((b) => b.onclick = () => { CL.kind = b.dataset.v; clientsView(); });
  let tmr; $("#cq").oninput = (e) => { clearTimeout(tmr); tmr = setTimeout(() => { CL.q = e.target.value; clientsView().then(() => { const i = $("#cq"); i.focus(); i.setSelectionRange(99, 99); }); }, 300); };
  $$("tr.click").forEach((r) => r.onclick = () => location.hash = `#/clients/${r.dataset.id}`);
}
async function clientDetail(id) {
  const c = await api(`clients/${id}`);
  const facts = medicareFacts(c, c.intakes);
  const mbiBad = c.mbi && !MEDICARE.mbiValid(c.mbi);
  view().innerHTML = `<div class="page-head"><div><a class="small" href="#/clients">← Clients</a><h1>${h(c.name)}</h1><div class="row">${pill("kind", c.kind)}${c.dob ? `<span class="muted small">Age ${ageOf(c.dob)}</span>` : ""}${c.ptc_date ? `<span class="pill open">Permission to contact ${fmtDate(c.ptc_date)}</span>` : `<span class="pill urgent">No permission to contact on file</span>`}</div></div>
    <div class="row"><button class="btn primary" id="nca">New case</button><button class="btn" id="ed">Edit</button><button class="btn danger" id="dl">Delete</button></div></div>
  <div class="grid g2"><div><div class="card"><h3>Details</h3><dl class="kv">${CLIENT_FIELDS.filter((f) => !["name", "kind"].includes(f.k) && c[f.k]).map((f) => `<dt>${f.label}</dt><dd>${
      f.k === "mbi" ? `<span class="mbi" data-mbi="${h(c.mbi)}">${h(MEDICARE.mbiMask(c.mbi))}</span> <button class="btn ghost sm" data-show>show</button>${mbiBad ? ' <span class="pill urgent">check format</span>' : ""}` : f.type === "date" ? fmtDate(c[f.k]) : nl(c[f.k])}</dd>`).join("") || "<dd class='muted'>No details.</dd>"}</dl></div>
    <div id="client-sched"></div>
    <div class="card"><h3>Plans</h3>${c.policies.length ? policyRows(c.policies) : `<div class="empty">No plans recorded.</div>`}</div>
    <div class="card"><h3>Cases</h3>${c.cases.length ? `<ul class="list">${c.cases.map((x) => `<li>${pill("kind", x.kind)}<a class="grow" href="#/cases/${x.id}">${h(x.title)}</a>${pill("status", x.status)}</li>`).join("")}</ul>` : `<div class="empty">None yet.</div>`}</div>
    <div class="card"><h3>Intake forms</h3>${c.intakes.length ? `<ul class="list">${c.intakes.map((i) => `<li><a href="#/intakes/${i.id}">${h(lab("kind", i.kind))}</a><span class="muted small">${fmtDate(i.submitted_at)}</span></li>`).join("")}</ul>` : `<div class="empty">None.</div>`}</div></div>
  <div><div class="card"><h3>Enrollment windows</h3>${windowsHtml(facts)}</div>${flagsHtml(facts, "client")}</div></div>`;
  $("[data-show]") && ($("[data-show]").onclick = (e) => { const m = $(".mbi"); m.textContent = MEDICARE.mbiFormat(m.dataset.mbi); e.target.remove(); });
  wirePolicyEdits(view(), c.policies);
  clientScheduleCard(id, $("#client-sched")).catch((e) => console.error(e));
  $("#ed").onclick = () => openModal({ title: "Edit record", fields: CLIENT_FIELDS, values: c, wide: true, onSave: async (v) => {
    if (v.mbi && !MEDICARE.mbiValid(v.mbi) && !confirmBox(`"${v.mbi}" doesn't look like a valid Medicare number (MBI). Save anyway?`)) throw new Error("cancelled");
    await api(`clients/${id}`, { method: "PUT", body: v }); route(); } });
  $("#dl").onclick = async () => { if (confirmBox("Delete this record and its plans? Cases stay but are unlinked.")) { await api(`clients/${id}`, { method: "DELETE" }); location.hash = "#/clients"; } };
  $("#nca").onclick = () => newCase({ client_id: id, title: `${c.name} - `, kind: c.part_b_date ? "plan_change" : "new_to_medicare" });
}

/* ---------------- book of business ---------------- */
const PO = { status: "", plan_type: "" };
async function policiesView() {
  const list = await api(`policies?status=${PO.status}&plan_type=${encodeURIComponent(PO.plan_type)}`);
  const active = list.filter((p) => p.status === "active");
  view().innerHTML = `<div class="page-head"><div><h1>Book of business</h1><p>Every plan your clients hold or applied for. Applications are added from a case ("Record application").</p></div><button class="btn" id="csv">Export CSV</button></div>
  <div class="row" style="margin-bottom:12px"><div class="seg" id="ps">${[["", "All"], ["pending", "Pending"], ["active", "Active"], ["terminated", "Terminated"], ["declined", "Declined"]].map(([v, t]) => `<button data-v="${v}" class="${PO.status === v ? "on" : ""}">${t}</button>`).join("")}</div>
    <select id="pt"><option value="">All plan types</option>${PLAN_TYPES.map((t) => `<option${t === PO.plan_type ? " selected" : ""}>${h(t)}</option>`).join("")}</select>
    <span class="muted small">${list.length} shown${PO.status ? "" : ` · ${active.length} active`}</span></div>
  ${list.length ? policyRows(list, { client: true }) : `<div class="card empty">No plans yet.</div>`}`;
  $$("#ps button").forEach((b) => b.onclick = () => { PO.status = b.dataset.v; policiesView(); });
  $("#pt").onchange = (e) => { PO.plan_type = e.target.value; policiesView(); };
  wirePolicyEdits(view(), list);
  $("#csv").onclick = () => {
    const cols = ["client_name", "carrier", "plan_name", "plan_type", "plan_id", "effective_date", "end_date", "status", "confirmation", "premium"];
    const csv = [cols.join(","), ...list.map((p) => cols.map((k) => `"${String(p[k] ?? "").replace(/"/g, '""')}"`).join(","))].join("\r\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = `book-of-business-${today()}.csv`; a.click();
  };
}

/* ---------------- compliance ---------------- */
async function complianceView() {
  const [cases, clients, acts] = await Promise.all([api("cases"), api("clients"), api("activities?limit=2000")]);
  const open = cases.filter((c) => !["enrolled", "lost"].includes(c.status));
  const soa = open.filter((c) => c.appointment_at && c.appointment_at.slice(0, 10) >= today()).map((c) => ({ c, s: MEDICARE.soaCheck(c) }));
  const since = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
  const serviceCase = new Set(cases.filter((c) => c.kind === "service").map((c) => c.id));   // service calls aren't sales calls
  const calls = acts.filter((a) => ["call", "meeting"].includes(a.kind) && a.date >= since && !serviceCase.has(a.case_id) && (a.recorded !== "yes" || a.disclaimer_read !== "yes"));
  const caseTitle = Object.fromEntries(cases.map((c) => [c.id, c.client_name || c.title]));
  const noPtc = clients.filter((c) => c.kind === "prospect" && !c.ptc_date);
  const badMbi = clients.filter((c) => c.mbi && !MEDICARE.mbiValid(c.mbi));
  const noPeriod = cases.filter((c) => ["submitted", "enrolled"].includes(c.status) && !c.election_period && c.kind !== "service");
  const sec = (title, items, empty, row) => `<div class="card"><h3>${title} <span class="pill ${items.length ? "urgent" : "open"}">${items.length}</span></h3>${items.length ? `<ul class="list wrap">${items.map(row).join("")}</ul>` : `<div class="empty">${empty}</div>`}</div>`;
  view().innerHTML = `<div class="page-head"><div><h1>Compliance checks</h1><p>Things CMS and your carriers expect you to document. Reminders only - follow your carriers' and FMO's compliance rules.</p></div></div>
  <div class="grid g2">
    ${sec("Scope of Appointment for upcoming appointments", soa.filter((x) => x.s.status !== "ok"), "Every upcoming appointment has an SOA at least 48 hours ahead.", ({ c, s }) => `<li><a class="grow" href="#/cases/${c.id}">${h(c.client_name || c.title)}</a><span class="small">${fmtDT(c.appointment_at)}</span><span class="small muted note">${h(s.text)}</span></li>`)}
    ${sec("Calls / meetings without recording or disclaimer (90 days)", calls, "All recent calls are marked recorded with the TPMO disclaimer read.", (a) => `<li><a class="grow" href="#/cases/${a.case_id}/log">${h(caseTitle[a.case_id] || "Case")}</a><span class="small">${fmtDate(a.date)} · ${h(a.kind)}</span>${a.recorded !== "yes" ? '<span class="pill urgent">recording?</span>' : ""}${a.disclaimer_read !== "yes" ? '<span class="pill urgent">disclaimer?</span>' : ""}</li>`)}
    ${sec("Prospects without permission to contact", noPtc, "Every prospect has a permission-to-contact date.", (c) => `<li><a class="grow" href="#/clients/${c.id}">${h(c.name)}</a><span class="small muted">added ${fmtDate(c.created_at)}</span></li>`)}
    ${sec("Applications without an election period", noPeriod, "Every submitted application has its election period recorded.", (c) => `<li><a class="grow" href="#/cases/${c.id}">${h(c.client_name || c.title)}</a>${pill("status", c.status)}</li>`)}
    ${sec("Medicare numbers to check", badMbi, "All stored Medicare numbers have a valid MBI format.", (c) => `<li><a class="grow" href="#/clients/${c.id}">${h(c.name)}</a><span class="small muted">${h(c.mbi)}</span></li>`)}
    <div class="card"><h3>Reminders</h3><ul class="small">
      <li>Read the TPMO disclaimer within the first minute of sales calls, and post it on your website and marketing.</li>
      <li>Record marketing, sales and enrollment calls, and keep recordings and SOAs for 10 years.</li>
      <li>Permission to contact lasts 12 months, or until the request is fulfilled. Referrals are not permission to call.</li>
      <li>Don't discuss products that aren't on the signed Scope of Appointment. Get a new SOA for other products.</li></ul></div>
  </div>`;
}

/* ---------------- settings ---------------- */
async function settingsView() {
  const [s, b] = await Promise.all([api("settings"), api("backup")]);
  view().innerHTML = `<div class="page-head"><div><h1>Settings &amp; backup</h1></div></div>
  <div class="grid g2">
    <div class="card"><h3>Agency</h3><form id="sf" class="form">
      <label class="full">Agency name<input name="agency_name" value="${h(s.agency_name || "")}"></label>
      <label>Agent name (default owner)<input name="agent_name" value="${h(s.agent_name || "")}"></label>
      <label>Agent NPN<input name="agent_npn" value="${h(s.agent_npn || "")}"></label>
      <label>Agency phone<input name="agency_phone" value="${h(s.agency_phone || "")}"></label>
      <label>Agency email<input name="agency_email" value="${h(s.agency_email || "")}"></label>
      <label class="full">Licensed states<input name="states" value="${h(s.states || "")}" placeholder="e.g. FL, GA"></label>
      <label class="full">Carriers you're appointed with <span class="hint">comma separated</span><input name="carriers" value="${h(s.carriers || "")}"></label>
      <label>TPMO: number of organizations<input name="tpmo_orgs" value="${h(s.tpmo_orgs || "")}" inputmode="numeric"></label>
      <label>TPMO: number of plans<input name="tpmo_plans" value="${h(s.tpmo_plans || "")}" inputmode="numeric"></label>
      <div class="full notebox small" id="tpmo-pv" style="grid-column:1/-1"></div>
      <div><button class="btn primary">Save</button></div></form></div>
    <div class="card"><h3>Backups</h3>
      <p class="small">A backup is made automatically the first time you start the app each day (last 30 kept). Copy the backups folder to an encrypted drive regularly.</p>
      <div class="row"><button class="btn primary" id="bk">Back up now</button><button class="btn" id="ex">Export everything (JSON)</button></div>
      <p class="small muted" style="word-break:break-all">Folder: ${h(b.folder)}</p>
      <ul class="list small">${b.files.slice(0, 8).map((f) => `<li>${h(f)}</li>`).join("")}</ul></div>
    <div class="card"><h3>Intake on a tablet or phone</h3>
      <p class="small">Start the app with <b>Start Argent Intake (network intake).bat</b>. The window shows an address like <code>http://192.168.1.20:8770/intake</code>. Open that on any device on the same Wi-Fi, e.g. a tablet at the front desk or at a seminar. Those devices can only see and submit intake forms; the rest of the app stays private to this computer.</p>
      <p class="small">Windows may ask to allow Python through the firewall the first time: allow it on <b>Private</b> networks only.</p></div>
    <div class="card"><h3>Privacy</h3>
      <p class="small">Client information (including Medicare numbers and health details) is stored in <code>data/argentintake.db</code> on this computer, not in the cloud. Protect it: turn on BitLocker (or Device Encryption), use a Windows password, lock the screen when away, and keep backups encrypted. Follow HIPAA and your carriers' data-security requirements.</p></div>
  </div>`;
  const pv = () => { const f = $("#sf"); $("#tpmo-pv").textContent = tpmoText({ tpmo_orgs: f.tpmo_orgs.value, tpmo_plans: f.tpmo_plans.value }); };
  $("#sf").oninput = pv; pv();
  $("#sf").onsubmit = async (e) => { e.preventDefault(); const body = Object.fromEntries(new FormData(e.target)); await api("settings", { method: "PUT", body }); $("#agency-name").textContent = body.agency_name; toast("Saved"); };
  $("#bk").onclick = async () => { const r = await api("backup", { method: "POST" }); toast(`Backup saved: ${r.file}`); settingsView(); };
  $("#ex").onclick = async () => {
    const data = await api("export");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    a.download = `argentintake-export-${today()}.json`; a.click();
  };
}

/* ---------------- global search ---------------- */
function setupSearch() {
  const inp = $("#gsearch"), box = $("#gresults");
  let tmr;
  const groups = [["clients", "Clients", (x) => `#/clients/${x.id}`, (x) => `${x.name}${x.dob ? ` · ${fmtDate(x.dob)}` : ""}`],
    ["cases", "Cases", (x) => `#/cases/${x.id}`, (x) => x.title],
    ["intakes", "Intakes", (x) => `#/intakes/${x.id}`, (x) => `${x.name} · ${lab("kind", x.kind)}`],
    ["policies", "Plans", (x) => `#/clients/${x.client_id}`, (x) => `${x.client_name || ""} · ${x.carrier || ""} ${x.plan_name || ""}`]];
  inp.oninput = () => {
    clearTimeout(tmr);
    tmr = setTimeout(async () => {
      const q = inp.value.trim();
      if (!q) { box.hidden = true; return; }
      const r = await api(`search?q=${encodeURIComponent(q)}`);
      const html = groups.filter(([k]) => r[k] && r[k].length).map(([k, t, href, txt]) => `<div class="grp">${t}</div>${r[k].map((x) => `<a href="${href(x)}">${h(txt(x))}</a>`).join("")}`).join("");
      box.innerHTML = html || `<div class="empty">No results</div>`;
      box.hidden = false;
    }, 220);
  };
  inp.onkeydown = (e) => { if (e.key === "Escape") { box.hidden = true; inp.blur(); } if (e.key === "Enter") { const a = $("a", box); if (a) { location.hash = a.getAttribute("href"); inp.value = ""; } } };
  box.onclick = () => { box.hidden = true; inp.value = ""; };
  document.addEventListener("click", (e) => { if (!e.target.closest(".search")) box.hidden = true; });
  document.addEventListener("keydown", (e) => { if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); inp.focus(); } });
}

/* ---------------- theme ---------------- */
function setupTheme() {
  const get = () => { try { return localStorage.getItem("argent-theme") || "auto"; } catch (e) { return "auto"; } };
  const apply = (t) => {
    if (t === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
    try { localStorage.setItem("argent-theme", t); } catch (e) {}
    $$("#theme-switch button").forEach((b) => b.classList.toggle("on", b.dataset.t === t));
  };
  $$("#theme-switch button").forEach((b) => b.onclick = () => apply(b.dataset.t));
  apply(get());
}

/* ---------------- boot ---------------- */
document.addEventListener("DOMContentLoaded", function boot() {
  setupTheme();
  setupSearch();
  $("#new-case").onclick = () => newCase();
  api("settings").then((s) => { if (s.agency_name) $("#agency-name").textContent = s.agency_name; });
  window.addEventListener("hashchange", route);
  route();
});
