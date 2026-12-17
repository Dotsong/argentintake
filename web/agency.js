/* Agency compliance and records: licensing & certifications, the HIPAA binder, stored documents
   (with call recordings), CMS plan data for the recommendation table, and Outlook / Microsoft 365 sync. */

const addYearsISO = (d, n) => { const x = new Date((d || today()) + "T00:00"); x.setFullYear(x.getFullYear() + n); return `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())}`; };
const addDaysTo = (d, n) => { const x = new Date(d + "T00:00"); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())}`; };
const daysUntil = (d) => Math.round((new Date(d + "T00:00") - new Date(today() + "T00:00")) / 864e5);
function dueTag(date, warn = 60, labels = {}) {
  if (!date) return `<span class="pill">${labels.none || "No date"}</span>`;
  const n = daysUntil(date);
  if (n < 0) return `<span class="pill urgent">${labels.past || "Expired"} ${fmtDate(date)}</span>`;
  if (n <= warn) return `<span class="pill high">${labels.soon || "Due"} ${fmtDate(date)} · ${n} day${n === 1 ? "" : "s"}</span>`;
  return `<span class="pill open">${labels.ok || "Until"} ${fmtDate(date)}</span>`;
}
function complianceTabs(active) {
  return `<div class="tabs">${[["", "Checks"], ["licensing", "Licensing & certifications"], ["hipaa", "HIPAA binder"]]
    .map(([k, t]) => `<a href="#/compliance${k ? `/${k}` : ""}" class="${active === k ? "on" : ""}">${t}</a>`).join("")}</div>`;
}
function fileToB64(file) {
  return new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = () => bad(r.error); r.readAsDataURL(file); });
}
async function downloadText(name, text, type = "text/csv") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
}

/* =====================================================================================
   Licensing & certifications
   ===================================================================================== */
const LIC_KINDS = { state_license: "State license", carrier_appointment: "Carrier appointment", ahip: "AHIP certification",
  carrier_cert: "Carrier certification", eo: "E&O insurance", other: "Other" };
// Carriers release next year's certifications in the summer; marketing for the new plan year starts October 1.
const sellingYear = () => { const d = new Date(); return d.getMonth() >= 6 ? d.getFullYear() + 1 : d.getFullYear(); };
const licActive = (l, on = today()) => !["expired", "terminated"].includes(l.status) && (!l.expires || l.expires >= on);
const sameCarrier = (a, b) => { const x = (a || "").toLowerCase().replace(/[^a-z]/g, ""), y = (b || "").toLowerCase().replace(/[^a-z]/g, ""); return !!x && !!y && (x.includes(y) || y.includes(x)); };

// What's missing for an agent to sell a carrier's plan in a state for a plan year. Empty when nothing's recorded at all.
function licenseIssues(lics, { agent, carrier, state, year, on }) {
  const mine = lics.filter((l) => !agent || !l.agent || l.agent.toLowerCase() === agent.toLowerCase());
  if (!mine.length) return [];
  const out = [], yr = String(year || sellingYear());
  if (state && !mine.some((l) => l.kind === "state_license" && (l.state || "").toUpperCase() === state.toUpperCase() && licActive(l, on)))
    out.push(`No active ${state.toUpperCase()} license recorded${agent ? ` for ${agent}` : ""}`);
  if (carrier) {
    if (!mine.some((l) => l.kind === "carrier_appointment" && sameCarrier(l.carrier, carrier) && licActive(l, on) && (!state || !l.state || l.state.toUpperCase() === state.toUpperCase())))
      out.push(`No active ${carrier} appointment${state ? ` in ${state.toUpperCase()}` : ""} recorded`);
    if (!mine.some((l) => l.kind === "carrier_cert" && sameCarrier(l.carrier, carrier) && String(l.plan_year) === yr && l.status !== "expired"))
      out.push(`No ${carrier} certification for plan year ${yr}`);
  }
  if (!mine.some((l) => l.kind === "ahip" && String(l.plan_year) === yr && l.status !== "expired")) out.push(`No AHIP certification for plan year ${yr}`);
  if (!mine.some((l) => l.kind === "eo" && licActive(l, on))) out.push("No current E&O insurance recorded");
  return out;
}
function licFields(agents, carriers) {
  return [
    { k: "agent", label: "Agent", list: "agent-list", req: true }, { k: "kind", label: "Type", type: "select", opts: Object.entries(LIC_KINDS) },
    { k: "state", label: "State", hint: "Two letters, e.g. FL" }, { k: "carrier", label: "Carrier", list: "carrier-list" },
    { k: "number", label: "License / writing / policy #" }, { k: "plan_year", label: "Plan year", hint: "For AHIP and carrier certifications" },
    { k: "issued", label: "Issued / completed", type: "date" }, { k: "expires", label: "Expires", type: "date" },
    { k: "status", label: "Status", type: "select", opts: [["active", "Active"], ["pending", "Pending"], ["expired", "Expired"], ["terminated", "Terminated"]] },
    { k: "notes", label: "Notes", full: true },
  ];
}
function licModal(l0, agents, carriers) {
  openModal({
    title: l0.id ? "Edit record" : "Add license or certification", fields: licFields(), values: { status: "active", ...l0 },
    extra: `<datalist id="agent-list">${agents.map((x) => `<option value="${h(x)}">`).join("")}</datalist><datalist id="carrier-list">${carriers.map((x) => `<option value="${h(x)}">`).join("")}</datalist>`,
    onSave: async (v) => {
      v.state = (v.state || "").toUpperCase().slice(0, 2);
      if (["ahip", "carrier_cert"].includes(v.kind) && !v.plan_year) v.plan_year = String(sellingYear());
      if (l0.id) await api(`licenses/${l0.id}`, { method: "PUT", body: v }); else await api("licenses", { method: "POST", body: v });
      route();
    },
  });
}
async function licensingView() {
  const [lics, s] = await Promise.all([api("licenses?limit=5000"), api("settings")]);
  const carriers = splitList(s.carriers), states = splitList(s.states).map((x) => x.toUpperCase());
  const agents = [...new Set([s.agent_name, SEC.user?.name, ...lics.map((l) => l.agent)].filter(Boolean))];
  const years = [sellingYear()];
  const canEdit = can.licensed();
  const status = (l) => !licActive(l) ? `<span class="pill urgent">${l.status === "terminated" ? "Terminated" : "Expired"}</span>` : l.expires && daysUntil(l.expires) <= 60 ? `<span class="pill high">Expires in ${daysUntil(l.expires)} days</span>` : l.status === "pending" ? `<span class="pill upcoming">Pending</span>` : `<span class="pill open">Active</span>`;
  const ready = (agent, yr) => `<table class="tbl t-ready"><thead><tr><th>Carrier</th>${states.length ? states.map((st) => `<th>${h(st)}</th>`).join("") : "<th>Appointment</th>"}<th>Certified ${yr}</th></tr></thead><tbody>
    ${carriers.map((cr) => {
      const mine = lics.filter((l) => !l.agent || l.agent === agent);
      const cert = mine.some((l) => l.kind === "carrier_cert" && sameCarrier(l.carrier, cr) && String(l.plan_year) === String(yr) && l.status !== "expired");
      const appt = (st) => mine.some((l) => l.kind === "carrier_appointment" && sameCarrier(l.carrier, cr) && licActive(l) && (!st || !l.state || l.state === st));
      const lic = (st) => mine.some((l) => l.kind === "state_license" && l.state === st && licActive(l));
      return `<tr><td>${h(cr)}</td>${(states.length ? states : [""]).map((st) => { const ok = appt(st) && (!st || lic(st)); return `<td class="${ok ? "ok" : "no"}">${ok ? "✓" : "—"}</td>`; }).join("")}<td class="${cert ? "ok" : "no"}">${cert ? "✓" : "—"}</td></tr>`; }).join("")}</tbody></table>`;
  const ahipFor = (agent, yr) => lics.some((l) => l.kind === "ahip" && (!l.agent || l.agent === agent) && String(l.plan_year) === String(yr) && l.status !== "expired");
  const eoOk = (agent) => lics.some((l) => l.kind === "eo" && (!l.agent || l.agent === agent) && licActive(l));
  view().innerHTML = `<div class="page-head"><div><h1>Compliance</h1><p>State licenses, carrier appointments, yearly AHIP and carrier certifications, and E&amp;O insurance for each agent.</p></div>
    ${canEdit ? `<button class="btn primary" id="lic-add">+ Add record</button>` : ""}</div>${complianceTabs("licensing")}
  ${agents.length && lics.length ? agents.map((ag) => `<div class="card"><h3>${h(ag)} <span class="small muted">ready to sell?</span></h3>
    <div class="row small" style="margin-bottom:8px">${years.map((yr) => `<span class="pill ${ahipFor(ag, yr) ? "open" : "urgent"}">AHIP ${yr} ${ahipFor(ag, yr) ? "✓" : "missing"}</span>`).join("")}<span class="pill ${eoOk(ag) ? "open" : "urgent"}">E&amp;O ${eoOk(ag) ? "✓" : "missing"}</span></div>
    ${carriers.length ? `<div class="tbl-scroll">${ready(ag, sellingYear())}</div>` : `<p class="small muted">Add the carriers you're appointed with in Settings to see this table.</p>`}</div>`).join("") : ""}
  <div class="card"><h3>All records</h3>${lics.length ? `<div class="tbl-scroll"><table class="tbl"><thead><tr><th>Agent</th><th>Type</th><th>State / carrier</th><th>Number</th><th>Plan year</th><th>Expires</th><th>Status</th><th></th></tr></thead><tbody>
    ${lics.map((l) => `<tr><td>${h(l.agent || "")}</td><td>${h(LIC_KINDS[l.kind] || l.kind)}</td><td>${h([l.state, l.carrier].filter(Boolean).join(" · "))}</td><td class="small">${h(l.number || "")}</td><td>${h(l.plan_year || "")}</td><td>${fmtDate(l.expires)}</td><td>${status(l)}</td>
      <td class="no-print">${canEdit ? `<button class="btn ghost sm" data-ed="${l.id}">Edit</button><button class="btn ghost sm danger" data-del="${l.id}">✕</button>` : ""}</td></tr>`).join("")}</tbody></table></div>`
    : `<div class="empty">Nothing recorded yet. Add each agent's state licenses, carrier appointments, this year's AHIP and carrier certifications, and E&amp;O policy. Argent Intake then warns before an application is recorded for a carrier or state that isn't covered.</div>`}</div>
  <p class="small muted">Plan-year certifications usually open in the summer; marketing for the new plan year starts October 1. Check each carrier's requirements.</p>`;
  if ($("#lic-add")) $("#lic-add").onclick = () => licModal({ agent: SEC.user?.name || s.agent_name || "" }, agents, carriers);
  $$("[data-ed]").forEach((b) => b.onclick = () => licModal(lics.find((x) => x.id === +b.dataset.ed), agents, carriers));
  $$("[data-del]").forEach((b) => b.onclick = async () => { if (confirmBox("Delete this record?")) { await api(`licenses/${b.dataset.del}`, { method: "DELETE" }); route(); } });
}
// Anything expiring within 60 days, and certifications missing for the coming plan year
function licensingAttention(lics, s) {
  const soon = lics.filter((l) => l.expires && daysUntil(l.expires) <= 60 && !["terminated"].includes(l.status));
  const yr = sellingYear(), agents = [...new Set(lics.map((l) => l.agent).filter(Boolean))];
  const missing = [];
  agents.forEach((ag) => {
    if (!lics.some((l) => l.agent === ag && l.kind === "ahip" && String(l.plan_year) === String(yr))) missing.push(`${ag}: AHIP ${yr}`);
    if (!lics.some((l) => l.agent === ag && l.kind === "eo" && licActive(l))) missing.push(`${ag}: E&O insurance`);
    const carriers = [...new Set([...splitList(s.carriers), ...lics.filter((l) => l.agent === ag && l.kind === "carrier_appointment").map((l) => l.carrier)])];
    carriers.forEach((cr) => { if (lics.some((l) => l.agent === ag && l.kind === "carrier_appointment" && sameCarrier(l.carrier, cr) && licActive(l)) && !lics.some((l) => l.agent === ag && l.kind === "carrier_cert" && sameCarrier(l.carrier, cr) && String(l.plan_year) === String(yr))) missing.push(`${ag}: ${cr} certification ${yr}`); });
  });
  return { soon, missing: [...new Set(missing)] };
}
async function licensingDashCard(el) {
  const [lics, s] = await Promise.all([api("licenses?limit=5000"), api("settings")]);
  if (!lics.length) return;
  const { soon, missing } = licensingAttention(lics, s);
  if (!soon.length && !missing.length) return;
  el.innerHTML = `<div class="card"><h3>Licensing &amp; certifications <a class="small" href="#/compliance/licensing">Open →</a></h3><ul class="list">
    ${soon.map((l) => `<li><span class="grow">${h(l.agent || "")} · ${h(LIC_KINDS[l.kind])}${l.state ? ` ${h(l.state)}` : ""}${l.carrier ? ` ${h(l.carrier)}` : ""}</span>${dueTag(l.expires, 60, { soon: "Expires" })}</li>`).join("")}
    ${missing.slice(0, 8).map((m) => `<li><span class="grow">${h(m)}</span><span class="pill urgent">missing</span></li>`).join("")}</ul></div>`;
}

/* =====================================================================================
   HIPAA binder
   ===================================================================================== */
const HIPAA_ITEMS = [
  ["officer", "Privacy & security officer named", 0, "One person responsible for privacy and security (often the owner)."],
  ["risk_assessment", "Security risk assessment", 12, "Where client data lives (this computer, email, phones, paper, carrier portals), what could go wrong, and what you do about it. Yearly, and after big changes."],
  ["policies", "Privacy & security policies reviewed", 12, "Written policies for access, passwords, devices, email, paper records, breaches and record keeping."],
  ["encryption", "Computers & phones encrypted, screen locks on", 12, "BitLocker or Device Encryption on every computer that holds client data; passcodes on phones."],
  ["backups", "Encrypted backup made and a restore tested", 3, "Settings → Download encrypted backup; test restoring it on another computer now and then."],
  ["access", "Logins reviewed, former staff removed", 3, "Settings → Logins: deactivate anyone who has left; check carrier portal access too."],
  ["paper", "Paper records locked; shredding in place", 12, "SOAs, applications and notes on paper are locked away and shredded when no longer needed."],
  ["email", "Secure email for client information", 12, "Use encrypted email or a client portal for anything with Medicare numbers or health details."],
];
const TRAINING_COURSES = ["HIPAA privacy & security", "Fraud, waste & abuse (FWA)", "Cybersecurity / phishing", "Carrier compliance", "Other"];
function incidentDeadlines(i) {
  if (!i.discovered || i.is_breach === "no") return [];
  const d60 = addDaysTo(i.discovered, 60), big = +i.individuals >= 500;
  const yearEnd = `${i.discovered.slice(0, 4)}-12-31`;
  const out = [
    { who: "Carriers / covered entities", due: null, done: i.carriers_notified, text: "As your business associate agreements require (often within days)" },
    { who: "Affected individuals", due: d60, done: i.individuals_notified, text: "Without unreasonable delay, no later than 60 days after discovery" },
    { who: "HHS (OCR breach portal)", due: big ? d60 : addDaysTo(yearEnd, 60), done: i.hhs_notified, text: big ? "500 or more people: within 60 days of discovery" : "Under 500 people: within 60 days after the end of the calendar year" },
  ];
  if (big) out.push({ who: "Media in the state", due: d60, done: i.media_notified, text: "500 or more residents of a state: prominent media outlets, within 60 days" });
  return out;
}
async function hipaaView() {
  const [s, baas, trainings, incidents] = await Promise.all([api("settings"), api("baas").catch(() => null), api("trainings"), api("incidents")]);
  const chk = safeJson(s.hipaa_checklist, {}), owner = can.owner();
  const itemDue = ([k, , months]) => { const d = chk[k]?.done; return !d ? null : months ? addDaysTo(d, Math.round(months * 30.4)) : null; };
  const itemTag = (it) => { const d = chk[it[0]]?.done; if (!d) return `<span class="pill urgent">Not done</span>`; const due = itemDue(it); return due ? dueTag(due, 30, { ok: "Next by", soon: "Due", past: "Overdue since" }) : `<span class="pill open">Done ${fmtDate(d)}</span>`; };
  const openInc = incidents.filter((i) => i.status !== "closed");
  view().innerHTML = `<div class="page-head"><div><h1>Compliance</h1><p>Your HIPAA paperwork in one place: the yearly checklist, business associate agreements, staff training and any incidents.</p></div></div>${complianceTabs("hipaa")}
  <div class="grid g2">
    <div class="card span-all"><h3>Yearly checklist</h3><ul class="list wrap">${HIPAA_ITEMS.map((it) => `<li><span class="grow"><b>${h(it[1])}</b><br><span class="small muted">${h(it[3])}${chk[it[0]]?.notes ? ` · ${h(chk[it[0]].notes)}` : ""}</span></span>${itemTag(it)}${owner ? `<button class="btn sm" data-chk="${it[0]}">Mark done</button>` : ""}</li>`).join("")}</ul></div>
    <div class="card span-all"><h3>Incidents &amp; possible breaches <span class="pill ${openInc.length ? "urgent" : "open"}">${openInc.length} open</span> <button class="btn sm" id="inc-add" style="float:right">+ Report an incident</button></h3>
      ${incidents.length ? incidents.map((i) => `<div class="inc ${i.status}"><div class="row"><b class="grow">${fmtDate(i.discovered)} · ${h((i.description || "").slice(0, 90))}</b>${i.is_breach === "yes" ? `<span class="pill urgent">Breach</span>` : i.is_breach === "no" ? `<span class="pill open">Not a breach</span>` : `<span class="pill high">Assess</span>`}<span class="pill">${i.individuals || 0} people</span><span class="pill ${i.status === "closed" ? "" : "high"}">${i.status === "closed" ? "Closed" : "Open"}</span><button class="btn ghost sm" data-inc="${i.id}">Edit</button></div>
        ${i.status !== "closed" ? `<ul class="list small">${incidentDeadlines(i).map((d) => `<li><span class="grow">${h(d.who)} <span class="muted">· ${h(d.text)}</span></span>${d.done ? `<span class="pill open">Done ${fmtDate(d.done)}</span>` : d.due ? dueTag(d.due, 14, { ok: "By", soon: "Due", past: "Overdue since" }) : `<span class="pill high">Check contract</span>`}</li>`).join("")}</ul>` : ""}</div>`).join("")
      : `<div class="empty">No incidents recorded. If client information may have been seen by someone who shouldn't have (a lost phone, a misdirected email, a stolen laptop), report it here: the deadlines are worked out for you.</div>`}</div>
    ${baas ? `<div class="card"><h3>Business associate agreements ${owner ? `<button class="btn sm" id="baa-add" style="float:right">+ Add</button>` : ""}</h3>
      ${baas.length ? `<ul class="list wrap">${baas.map((b) => `<li><span class="grow"><b>${h(b.vendor)}</b> <span class="small muted">${h(b.service || "")}</span></span>${b.signed ? (b.renews ? dueTag(b.renews, 60, { ok: "Renews", soon: "Renews", past: "Lapsed" }) : `<span class="pill open">Signed ${fmtDate(b.signed)}</span>`) : `<span class="pill urgent">Not signed</span>`}${owner ? `<button class="btn ghost sm" data-baa="${b.id}">Edit</button>` : ""}</li>`).join("")}</ul>`
        : `<div class="empty">List every vendor that stores or sees client information - email (Microsoft 365 / Google Workspace), phone and call recording, e-signature, cloud storage, IT support, shredding - and whether they've signed a BAA with you. Carriers and FMOs usually have you sign theirs.</div>`}</div>` : ""}
    <div class="card"><h3>Staff training <button class="btn sm" id="tr-add" style="float:right">+ Add</button></h3>
      ${trainings.length ? `<ul class="list wrap">${trainings.map((t) => `<li><span class="grow"><b>${h(t.person)}</b> <span class="small muted">${h(t.course || "")}${t.completed ? ` · ${fmtDate(t.completed)}` : ""}</span></span>${dueTag(t.expires, 45, { ok: "Valid until", soon: "Renew by", past: "Expired" })}<button class="btn ghost sm" data-tr="${t.id}">Edit</button></li>`).join("")}</ul>`
        : `<div class="empty">Record yearly HIPAA and fraud, waste &amp; abuse training for everyone who handles client information. Carriers ask for proof.</div>`}</div>
  </div>
  <p class="small muted">A guide only, not legal advice. HHS breach notification rule: 45 CFR 164.400-414. Check your carrier and FMO contracts for their own deadlines.</p>`;
  $$("[data-chk]").forEach((b) => b.onclick = () => {
    const k = b.dataset.chk, it = HIPAA_ITEMS.find((x) => x[0] === k);
    openModal({ title: it[1], fields: [{ k: "done", label: "Done on", type: "date" }, { k: "notes", label: "Notes", full: true }], values: { done: today(), notes: chk[k]?.notes || "" },
      onSave: async (v) => { chk[k] = v; await api("settings", { method: "PUT", body: { hipaa_checklist: JSON.stringify(chk) } }); route(); } });
  });
  const crud = (tbl, title, fields, row, defaults = {}) => openModal({ title: row?.id ? `Edit ${title}` : `Add ${title}`, fields, values: { ...defaults, ...(row || {}) }, wide: fields.length > 6,
    extra: row?.id ? `<div class="full" style="grid-column:1/-1;text-align:right"><button type="button" class="btn ghost sm danger" id="crud-del">Delete</button></div>` : "",
    onSave: async (v) => { if (row?.id) await api(`${tbl}/${row.id}`, { method: "PUT", body: v }); else await api(tbl, { method: "POST", body: v }); route(); } });
  const wireDel = (tbl, row) => setTimeout(() => { const d = $("#crud-del"); if (d) d.onclick = async () => { if (confirmBox("Delete this record?")) { await api(`${tbl}/${row.id}`, { method: "DELETE" }); $$(".modal-bg").forEach((x) => x.remove()); route(); } }; }, 0);
  const BAA_F = [{ k: "vendor", label: "Vendor", req: true }, { k: "service", label: "What they do", hint: "e.g. Email, call recording" }, { k: "phi", label: "Sees client information?", type: "select", opts: [["yes", "Yes"], ["no", "No"]] },
    { k: "signed", label: "BAA signed", type: "date" }, { k: "renews", label: "Renews / review by", type: "date" }, { k: "contact", label: "Contact" }, { k: "notes", label: "Notes", full: true }];
  const TR_F = [{ k: "person", label: "Person", req: true }, { k: "course", label: "Course", type: "select", opts: TRAINING_COURSES }, { k: "completed", label: "Completed", type: "date" }, { k: "expires", label: "Valid until", type: "date", hint: "Usually one year" }, { k: "notes", label: "Notes", full: true }];
  const INC_F = [{ k: "discovered", label: "Discovered on", type: "date", req: true }, { k: "occurred", label: "Happened on", type: "date" },
    { k: "description", label: "What happened", type: "textarea", full: true, rows: 3 }, { k: "phi_involved", label: "Information involved", full: true, hint: "Names, Medicare numbers, health details..." },
    { k: "individuals", label: "People affected", type: "number" }, { k: "is_breach", label: "Breach?", type: "select", opts: [["unknown", "Still assessing"], ["yes", "Yes - notify"], ["no", "No - low probability of compromise (documented)"]] },
    { k: "risk_assessment", label: "Risk assessment", type: "textarea", full: true, rows: 3, hint: "Nature of the data, who got it, was it actually viewed, how the risk was reduced" },
    { k: "carriers_notified", label: "Carriers notified", type: "date" }, { k: "individuals_notified", label: "Individuals notified", type: "date" },
    { k: "hhs_notified", label: "HHS notified", type: "date" }, { k: "media_notified", label: "Media notified", type: "date" },
    { k: "status", label: "Status", type: "select", opts: [["open", "Open"], ["closed", "Closed"]] }, { k: "notes", label: "Notes", full: true }];
  if ($("#baa-add")) $("#baa-add").onclick = () => crud("baas", "agreement", BAA_F, null, { phi: "yes" });
  $$("[data-baa]").forEach((b) => b.onclick = () => { const row = baas.find((x) => x.id === +b.dataset.baa); crud("baas", "agreement", BAA_F, row); wireDel("baas", row); });
  $("#tr-add").onclick = () => crud("trainings", "training", TR_F, null, { completed: today(), expires: addYearsISO(today(), 1), person: SEC.user?.name || "" });
  $$("[data-tr]").forEach((b) => b.onclick = () => { const row = trainings.find((x) => x.id === +b.dataset.tr); crud("trainings", "training", TR_F, row); wireDel("trainings", row); });
  $("#inc-add").onclick = () => crud("incidents", "incident", INC_F, null, { discovered: today(), is_breach: "unknown", status: "open", individuals: 1 });
  $$("[data-inc]").forEach((b) => b.onclick = () => { const row = incidents.find((x) => x.id === +b.dataset.inc); crud("incidents", "incident", INC_F, row); wireDel("incidents", row); });
}
// for Compliance → Checks and the dashboard: HIPAA items that need attention
async function hipaaAttention() {
  const [s, incidents, trainings] = await Promise.all([api("settings"), api("incidents"), api("trainings")]);
  const chk = safeJson(s.hipaa_checklist, {}), out = [];
  incidents.filter((i) => i.status !== "closed").forEach((i) => incidentDeadlines(i).filter((d) => !d.done && d.due && daysUntil(d.due) <= 14)
    .forEach((d) => out.push({ text: `Incident ${fmtDate(i.discovered)}: notify ${d.who}`, due: d.due })));
  HIPAA_ITEMS.forEach(([k, t, months]) => { const d = chk[k]?.done; if (!d) out.push({ text: `${t}: not done` }); else if (months && daysUntil(addDaysTo(d, Math.round(months * 30.4))) < 0) out.push({ text: `${t}: overdue` }); });
  trainings.filter((t) => t.expires && daysUntil(t.expires) < 0).forEach((t) => out.push({ text: `${t.person}: ${t.course} training expired`, due: t.expires }));
  return out;
}

/* =====================================================================================
   Documents (kept in the database, so they're in every backup)
   ===================================================================================== */
const DOC_KINDS = { soa: "Scope of Appointment", poa: "POA / authorized representative", enrollment: "Enrollment application", confirmation: "Confirmation / approval",
  creditable: "Creditable coverage letter", id_card: "ID card copy", recording: "Call recording", correspondence: "Letter / correspondence", other: "Other" };
const fmtSize = (n) => n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
function uploadDocModal(link, done) {
  const m = openModal({
    title: "Add a document", saveLabel: "Upload",
    fields: [{ k: "kind", label: "What is it?", type: "select", opts: Object.entries(DOC_KINDS) }, { k: "retain_until", label: "Keep until", type: "date", hint: "CMS: 10 years for SOAs, recordings and enrollment records" },
      { k: "notes", label: "Notes", full: true }],
    values: { kind: link.kind || "other", retain_until: addYearsISO(today(), 10) },
    extra: `<label class="full" style="grid-column:1/-1">File <span class="hint">PDF, image, audio... up to 40 MB</span><input type="file" id="doc-file" required></label>`,
    onSave: async (v) => {
      const f = $("#doc-file", m.bg).files[0];
      if (!f) { toast("Choose a file"); throw new Error("no file"); }
      if (f.size > 40 * 1048576) { toast("That file is over 40 MB. For long recordings, save a link to your recording system instead."); throw new Error("too big"); }
      const data = await fileToB64(f);
      await api("documents", { method: "POST", body: { ...link, ...v, name: f.name, mime: f.type, data } });
      toast("Document saved"); done && done();
    },
  });
}
function docRows(docs, { showWhere } = {}) {
  return `<ul class="list wrap doc-list">${docs.map((d) => `<li><span class="doc-ic" aria-hidden="true">${/pdf/.test(d.mime) ? "PDF" : /^image/.test(d.mime) ? "IMG" : /^audio/.test(d.mime) ? "♪" : "DOC"}</span>
    <span class="grow"><a href="/api/documents/${d.id}/file?inline=1" target="_blank" rel="noopener">${h(d.name)}</a><br><span class="small muted">${h(DOC_KINDS[d.kind] || d.kind)} · ${fmtSize(d.size || 0)} · ${fmtDate(d.uploaded_at)}${d.uploaded_by ? ` · ${h(d.uploaded_by)}` : ""}${showWhere && d.case_id ? ` · <a href="#/cases/${d.case_id}">case</a>` : ""}${d.notes ? ` · ${h(d.notes)}` : ""}</span></span>
    <span class="small muted" title="Keep until">keep to ${fmtDate(d.retain_until)}</span><a class="btn ghost sm" href="/api/documents/${d.id}/file" download>Download</a><button class="btn ghost sm danger" data-doc-del="${d.id}" aria-label="Delete">✕</button></li>`).join("")}</ul>`;
}
function documentsCard(el, docs, link) {
  el.innerHTML = `<div class="card"><h3>Documents <button class="btn sm no-print" data-doc-add style="float:right">+ Add</button></h3>
    ${docs.length ? docRows(docs, { showWhere: !link.case_id }) : `<div class="empty">Signed SOAs, POA papers, application confirmations, creditable coverage letters... Files are stored inside Argent Intake's database, so they're included in every backup.</div>`}</div>`;
  $("[data-doc-add]", el).onclick = () => uploadDocModal(link, route);
  $$("[data-doc-del]", el).forEach((b) => b.onclick = async () => {
    const d = docs.find((x) => x.id === +b.dataset.docDel);
    const keep = d.retain_until && d.retain_until > today();
    if (keep && !can.owner()) return toast(`Keep this until ${fmtDate(d.retain_until)}. Only the owner can delete it earlier.`);
    if (!confirmBox(keep ? `This should be kept until ${fmtDate(d.retain_until)} (record-keeping rules). Delete it anyway?` : `Delete ${d.name}?`)) return;
    await api(`documents/${d.id}${keep ? "?force=1" : ""}`, { method: "DELETE" }); route();
  });
}

/* =====================================================================================
   CMS plan data: import the yearly Landscape files, then pick plans in the recommendation table
   ===================================================================================== */
const STATE_ABBR = { alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT", delaware: "DE", "district of columbia": "DC",
  florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD",
  massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ",
  "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI",
  "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV",
  wisconsin: "WI", wyoming: "WY", "puerto rico": "PR", guam: "GU", "virgin islands": "VI", "american samoa": "AS", "northern mariana islands": "MP" };
function parseCSV(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
// Column names differ a little from year to year and between the MA and PDP files, so match loosely.
const CATALOG_COLS = {
  state: [/^state( territory)?( name| abbreviation| abbr| code)?$/i, /^state/i],
  county: [/^county( name)?$/i, /county/i],
  carrier: [/^organization (marketing )?name$/i, /^(parent )?organization/i, /company name/i, /marketing name/i],
  plan_name: [/^plan name$/i, /plan name/i],
  type_raw: [/type of medicare health plan/i, /^plan type$/i],
  contract_id: [/^contract (id|number)$/i, /contract/i],
  plan_id: [/^plan (id|number)$/i],
  segment_id: [/^segment (id|number)$/i, /segment/i],
  premium: [/monthly consolidated premium/i, /part c premium/i, /monthly drug premium/i, /monthly premium/i, /premium/i],
  drug_deductible: [/annual part d deductible/i, /drug deductible/i, /deductible/i],
  moop: [/in-network (maximum|max).*out-of-pocket/i, /moop/i, /maximum out-of-pocket/i],
  stars: [/overall star rating/i, /summary star rating/i, /star rating/i],
  drug_benefit: [/drug benefit type/i],
  snp: [/special needs plan.*(type|indicator)/i, /snp/i],
};
function mapCatalog(rows) {
  const hi = rows.findIndex((r) => r.some((c) => /^state/i.test(c.trim())) && r.some((c) => /plan name/i.test(c)));
  if (hi < 0) throw new Error("This doesn't look like a CMS landscape file (no State and Plan Name columns).");
  const head = rows[hi].map((c) => c.trim()), idx = {};
  for (const [k, pats] of Object.entries(CATALOG_COLS)) {
    for (const p of pats) { const i = head.findIndex((c, j) => p.test(c) && !Object.values(idx).includes(j)); if (i >= 0) { idx[k] = i; break; } }
  }
  const isPdp = idx.type_raw === undefined && /drug premium/i.test(head[idx.premium] || "");
  const money = (v) => (v || "").replace(/[$,]/g, "").trim();
  const out = [];
  for (const r of rows.slice(hi + 1)) {
    if (r.length < 3) continue;
    const g = (k) => idx[k] === undefined ? "" : (r[idx[k]] || "").trim();
    let st = g("state"); st = st.length === 2 ? st.toUpperCase() : STATE_ABBR[st.toLowerCase()] || "";
    if (!st || !g("plan_name")) continue;
    const raw = g("type_raw"), snp = g("snp");
    let type = isPdp ? "PDP" : /dual/i.test(snp) ? "D-SNP" : /chronic/i.test(snp) ? "C-SNP" : /institution/i.test(snp) ? "I-SNP" : /^no|none/i.test(g("drug_benefit")) || /msa/i.test(raw) ? "MA" : "MAPD";
    out.push({ state: st, county: g("county"), carrier: g("carrier"), plan_name: g("plan_name"), plan_type: type + (raw && !isPdp ? ` · ${raw}` : ""),
      contract_id: g("contract_id"), plan_id: g("plan_id"), segment_id: g("segment_id"), premium: money(g("premium")), drug_deductible: money(g("drug_deductible")),
      moop: money(g("moop")), stars: g("stars").replace(/ out of 5.*$/i, "").replace(/not enough data.*|plan too new.*/i, ""), snp });
  }
  return { plans: out, columns: Object.fromEntries(Object.entries(idx).map(([k, i]) => [k, head[i]])), isPdp };
}
async function planCatalogCard(el) {
  const [sum, s] = await Promise.all([api("plan_catalog/summary"), api("settings")]);
  const yrs = [...new Set(sum.map((x) => x.year))];
  el.innerHTML = `<div class="card"><h3>Plan data from CMS</h3>
    <p class="small">Load the plans available in your states from CMS's yearly <b>Landscape files</b>, then pick plans straight into a recommendation instead of typing them. Download the files (CSV inside a ZIP) from <a href="https://www.cms.gov/medicare/prescription-drug-coverage/prescriptiondrugcovgenin" target="_blank" rel="noopener">cms.gov → Prescription Drug Coverage - General Information → Landscape Source Files</a>, unzip, and import the MA and PDP CSV files. If a file is Excel, open it and save as CSV first.</p>
    <p class="small muted">Drug costs depend on each client's prescriptions and pharmacy: check them in <a href="https://www.medicare.gov/plan-compare/" target="_blank" rel="noopener">Medicare Plan Finder</a>.</p>
    ${sum.length ? `<table class="tbl small"><thead><tr><th>Plan year</th><th>State</th><th class="num">Plans</th><th class="num">Counties</th></tr></thead><tbody>${sum.map((x) => `<tr><td>${h(x.year)}</td><td>${h(x.state)}</td><td class="num">${x.plans}</td><td class="num">${x.counties}</td></tr>`).join("")}</tbody></table>` : `<div class="empty small">No plan data loaded yet.</div>`}
    <div class="row" style="margin-top:8px"><button class="btn sm primary" id="pc-imp">Import landscape CSV</button>${yrs.map((y) => `<button class="btn sm ghost danger" data-pc-clear="${h(y)}">Remove ${h(y)}</button>`).join("")}</div></div>`;
  $("#pc-imp", el).onclick = () => {
    const states = splitList(s.states).map((x) => x.toUpperCase().slice(0, 2));
    const m = openModal({
      title: "Import CMS plan data", saveLabel: "Import",
      fields: [{ k: "year", label: "Plan year", req: true }, { k: "only", label: "States to keep", hint: "Blank = every state in the file" }],
      values: { year: String(new Date().getMonth() >= 8 ? new Date().getFullYear() + 1 : new Date().getFullYear()), only: states.join(", ") },
      extra: `<label class="full" style="grid-column:1/-1">Landscape CSV file<input type="file" id="pc-file" accept=".csv,text/csv" required></label><div class="full small" id="pc-info" style="grid-column:1/-1"></div>`,
      onSave: async (v) => {
        const f = $("#pc-file", m.bg).files[0]; if (!f) { toast("Choose the CSV file"); throw new Error("no file"); }
        const info = $("#pc-info", m.bg); info.textContent = "Reading the file...";
        let mapped; try { mapped = mapCatalog(parseCSV(await f.text())); } catch (err) { info.innerHTML = `<span class="warn">${h(err.message)}</span>`; throw err; }
        const { plans, columns } = mapped;
        const keep = splitList(v.only).map((x) => x.toUpperCase().slice(0, 2));
        const rows = keep.length ? plans.filter((p) => keep.includes(p.state)) : plans;
        if (!rows.length) { info.innerHTML = `<span class="warn">No plans for ${h(keep.join(", "))} in this file (${plans.length} plans in other states).</span>`; throw new Error("none"); }
        const byState = {}; rows.forEach((p) => (byState[p.state] ||= []).push(p));
        let done = 0;
        for (const [st, list] of Object.entries(byState)) {
          for (let i = 0; i < list.length; i += 4000) {
            info.textContent = `Saving ${st}... ${done + i} of ${rows.length}`;
            await api("plan_catalog/import", { method: "POST", body: { year: v.year, replace: i === 0, rows: list.slice(i, i + 4000) } });
          }
          done += list.length;
        }
        toast(`Imported ${rows.length} plan rows (${Object.keys(byState).join(", ")}). Columns used: ${Object.values(columns).length}`);
        planCatalogCard(el);
      },
    });
  };
  $$("[data-pc-clear]", el).forEach((b) => b.onclick = async () => { if (confirmBox(`Remove all ${b.dataset.pcClear} plan data?`)) { await api("plan_catalog/clear", { method: "POST", body: { year: b.dataset.pcClear } }); planCatalogCard(el); } });
}
// Pick plans for a client's state & county; calls onPick([{carrier, plan, type, premium, moop, stars, plan_id}])
async function catalogPicker(client, onPick) {
  const sum = await api("plan_catalog/summary");
  if (!sum.length) return toast("No CMS plan data loaded yet: Settings → Plan data from CMS.");
  const st0 = (client?.state || MEDICARE.stateFromZip(client?.zip) || sum[0].state).toUpperCase();
  const years = [...new Set(sum.map((x) => x.year))];
  const bg = document.createElement("div"); bg.className = "modal-bg";
  bg.innerHTML = `<div class="modal" style="width:min(980px,100%)" role="dialog" aria-modal="true" aria-label="Plans from CMS data"><header><h2>Plans from CMS data</h2><button class="btn ghost" data-x>✕</button></header>
    <div class="body"><div class="row" style="margin-bottom:8px"><select id="cp-year">${years.map((y) => `<option>${h(y)}</option>`).join("")}</select>
      <select id="cp-state">${[...new Set(sum.map((x) => x.state))].map((x) => `<option ${x === st0 ? "selected" : ""}>${h(x)}</option>`).join("")}</select>
      <input id="cp-county" placeholder="County" value="${h(client?.county || "")}" style="width:140px">
      <select id="cp-type"><option value="">All types</option><option>MAPD</option><option>MA</option><option>PDP</option><option>D-SNP</option><option>C-SNP</option><option>I-SNP</option></select>
      <input id="cp-q" placeholder="Search carrier or plan" style="width:180px"></div>
    <div id="cp-list" class="cp-list"></div></div>
    <footer><span class="small muted grow" id="cp-n"></span><button class="btn ghost" data-x>Cancel</button><button class="btn primary" id="cp-ok">Add selected</button></footer></div>`;
  document.body.appendChild(bg);
  const close = () => bg.remove();
  bg.addEventListener("click", (e) => { if (e.target === bg) close(); });
  $$("[data-x]", bg).forEach((b) => b.onclick = close);
  let list = [];
  const load = async () => {
    const q = new URLSearchParams({ year: $("#cp-year", bg).value, state: $("#cp-state", bg).value, county: $("#cp-county", bg).value.replace(/ county$/i, "").trim(), q: $("#cp-q", bg).value, limit: 400 });
    list = await api(`plan_catalog?${q}`);
    const t = $("#cp-type", bg).value; if (t) list = list.filter((p) => p.plan_type.split(" · ")[0] === t);
    // the same plan is listed once per county: show it once
    const seen = new Set(); list = list.filter((p) => { const k = `${p.contract_id}-${p.plan_id}-${p.segment_id}-${p.plan_name}`; if (seen.has(k)) return false; seen.add(k); return true; });
    $("#cp-n", bg).textContent = `${list.length} plan${list.length === 1 ? "" : "s"}`;
    $("#cp-list", bg).innerHTML = list.length ? `<table class="tbl small"><thead><tr><th></th><th>Carrier / plan</th><th>Type</th><th class="num">Premium</th><th class="num">Drug ded.</th><th class="num">MOOP</th><th class="num">Stars</th></tr></thead><tbody>
      ${list.map((p, i) => `<tr><td><input type="checkbox" data-i="${i}" aria-label="Select"></td><td><b>${h(p.carrier)}</b> ${h(p.plan_name)}<br><span class="muted">${h([p.contract_id, p.plan_id, p.segment_id].filter(Boolean).join("-"))}${p.county ? ` · ${h(p.county)}` : ""}</span></td><td>${h(p.plan_type)}</td><td class="num">${p.premium !== "" ? `$${h(p.premium)}` : ""}</td><td class="num">${p.drug_deductible ? `$${h(p.drug_deductible)}` : ""}</td><td class="num">${p.moop ? `$${h(p.moop)}` : ""}</td><td class="num">${h(p.stars || "")}</td></tr>`).join("")}</tbody></table>`
      : `<div class="empty">No plans match. Check the county spelling or clear the search.</div>`;
  };
  let t; ["cp-year", "cp-state", "cp-type"].forEach((id) => $(`#${id}`, bg).onchange = load);
  ["cp-county", "cp-q"].forEach((id) => $(`#${id}`, bg).oninput = () => { clearTimeout(t); t = setTimeout(load, 250); });
  $("#cp-ok", bg).onclick = () => {
    const picked = $$("input[data-i]:checked", bg).map((x) => list[+x.dataset.i]).map((p) => ({ carrier: p.carrier, plan: p.plan_name, type: PLAN_TYPES.includes(p.plan_type.split(" · ")[0]) ? p.plan_type.split(" · ")[0] : "MAPD",
      premium: p.premium, drug_cost: "", moop: p.moop, doctors: "", stars: p.stars, plan_id: [p.contract_id, p.plan_id, p.segment_id].filter(Boolean).join("-") }));
    close(); if (picked.length) onPick(picked);
  };
  await load();
}

/* =====================================================================================
   Outlook / Microsoft 365 calendar sync (Settings card)
   ===================================================================================== */
async function outlookCard(el) {
  const [st, s] = await Promise.all([api("outlook/status"), api("settings")]);
  const owner = can.owner();
  if (st.demo) {
    el.innerHTML = `<div class="card"><h3>Outlook / Microsoft 365 calendar</h3><p class="small">In the desktop app, appointments sync both ways with your Outlook calendar (Microsoft 365 or Outlook.com), and your other Outlook events show as busy time on the schedule. The online demo can't sign in to Microsoft accounts.</p>
      <p class="small muted"><a href="/api/calendar.ics" download>Download the demo schedule as a calendar file</a></p></div>`;
    return;
  }
  el.innerHTML = `<div class="card"><h3>Outlook / Microsoft 365 calendar</h3>
    ${st.connected ? `<p class="small"><span class="pill open">Connected</span> ${h(st.account)} · ${st.linked} appointment${st.linked === 1 ? "" : "s"} in Outlook · ${st.busy_events} Outlook event${st.busy_events === 1 ? "" : "s"} shown as busy time</p>
      <p class="small muted">Last sync ${st.last_sync ? fmtShort(st.last_sync) : "not yet"}${st.last_result && st.last_sync ? ` · ${st.last_result.created || 0} added, ${st.last_result.updated || 0} updated, ${st.last_result.removed || 0} removed in Outlook, ${st.last_result.from_outlook || 0} changed from Outlook${st.last_result.conflicts ? `, ${st.last_result.conflicts} changed in both places (kept this app's version)` : ""}` : ""}. Syncs every 5 minutes and shortly after you change an appointment.</p>
      ${st.error ? `<div class="notebox warn small">${h(st.error)}</div>` : ""}
      <div class="row"><button class="btn sm primary" id="ol-sync">Sync now</button>${owner ? `<button class="btn sm ghost danger" id="ol-off">Disconnect</button>` : ""}</div>`
    : `<p class="small">Two-way sync: appointments booked here appear in your Outlook calendar (on your phone too), moving or deleting them in Outlook updates them here, and your other Outlook events show as busy time on the schedule. Works with Microsoft 365 work accounts and Outlook.com.</p>`}
    ${owner ? `<details ${st.connected ? "" : "open"} style="margin-top:10px"><summary class="small"><b>${st.connected ? "Sync settings" : "Set up (one time, about 10 minutes)"}</b></summary>
      ${st.connected ? "" : `<ol class="small setup-steps">
        <li>Sign in at <a href="https://entra.microsoft.com" target="_blank" rel="noopener">entra.microsoft.com</a> (or portal.azure.com) with the Microsoft account whose calendar you use. Outlook.com accounts can sign in there too.</li>
        <li><b>App registrations → New registration</b>. Name: <i>Argent Intake</i>. Account type: <i>Accounts in any organizational directory and personal Microsoft accounts</i>. No redirect URI. Register.</li>
        <li><b>Authentication</b> → Advanced settings → <b>Allow public client flows: Yes</b> → Save.</li>
        <li><b>API permissions</b> → Add → Microsoft Graph → Delegated: <b>Calendars.ReadWrite</b> (User.Read is already there). In a company tenant, an admin may need to click "Grant admin consent".</li>
        <li>Copy the <b>Application (client) ID</b> from the Overview page into the box below, save, then Connect.</li></ol>`}
      <form id="ol-f" class="form" style="margin-top:6px">
        <label class="full">Application (client) ID<input name="outlook_client_id" value="${h(s.outlook_client_id || "")}" placeholder="00000000-0000-0000-0000-000000000000" autocomplete="off"></label>
        <label>Account type<select name="outlook_tenant">${[["common", "Work or personal (either)"], ["organizations", "Work / school (Microsoft 365) only"], ["consumers", "Personal (Outlook.com) only"]].map(([v, t]) => `<option value="${v}" ${(s.outlook_tenant || "common") === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        <label>Event titles in Outlook<select name="outlook_titles">${[["initials", "Initials + type (J.W. - Plan review)"], ["type", "Type only (Plan review)"], ["full", "Full name + type"]].map(([v, t]) => `<option value="${v}" ${(s.outlook_titles || "initials") === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        <label>Days ahead to sync<input name="outlook_days" value="${h(s.outlook_days || "90")}" inputmode="numeric"></label>
        <label>Automatic sync<select name="outlook_auto"><option value="on">On</option><option value="off" ${s.outlook_auto === "off" ? "selected" : ""}>Off (Sync now only)</option></select></label>
        <div class="full notebox small" style="grid-column:1/-1">Client names are protected health information. Use full names only with a Microsoft 365 business account covered by Microsoft's BAA; with Outlook.com choose <i>Type only</i>.</div>
        <div class="row"><button class="btn sm">Save</button>${st.connected ? "" : `<button type="button" class="btn sm primary" id="ol-con">Connect to Outlook</button>`}</div></form></details>` : ""}
    <p class="small muted" style="margin-top:8px">No Microsoft account setup? <a href="/api/calendar.ics" download>Download the schedule as a calendar file</a> and import it in Outlook (one-way snapshot).</p></div>`;
  if ($("#ol-f", el)) $("#ol-f", el).onsubmit = async (e) => { e.preventDefault(); await api("settings", { method: "PUT", body: Object.fromEntries(new FormData(e.target)) }); toast("Saved"); outlookCard(el); };
  if ($("#ol-sync", el)) $("#ol-sync", el).onclick = async (e) => {
    e.target.disabled = true; e.target.textContent = "Syncing...";
    try { const r = await api("outlook/sync", { method: "POST", body: {} }); toast(`Synced: ${r.created} added, ${r.updated} updated, ${r.removed} removed, ${r.from_outlook} changed from Outlook`); }
    catch (err) { toast(err.message); }
    outlookCard(el);
  };
  if ($("#ol-off", el)) $("#ol-off", el).onclick = async () => { if (confirmBox("Disconnect Outlook? Events already in Outlook stay there; they just stop syncing.")) { await api("outlook/disconnect", { method: "POST", body: {} }); outlookCard(el); } };
  if ($("#ol-con", el)) $("#ol-con", el).onclick = async () => {
    const f = $("#ol-f", el);
    await api("settings", { method: "PUT", body: Object.fromEntries(new FormData(f)) });
    let r; try { r = await api("outlook/connect", { method: "POST", body: {} }); } catch (err) { return toast(err.message); }
    const bg = document.createElement("div"); bg.className = "modal-bg";
    bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="Connect to Outlook"><header><h2>Connect to Outlook</h2><button class="btn ghost" data-x>✕</button></header><div class="body">
      <p>1. Open <a href="${h(r.verification_uri)}" target="_blank" rel="noopener"><b>${h(r.verification_uri.replace(/^https?:\/\//, ""))}</b></a></p>
      <p>2. Enter this code:</p><div class="dev-code" id="ol-code">${h(r.user_code)}</div>
      <p class="small muted">3. Sign in with the account whose calendar you use and accept. This window updates by itself.</p>
      <p class="small" id="ol-wait">Waiting for you to approve...</p></div><footer><button class="btn" id="ol-copy">Copy code</button><button class="btn ghost" data-x>Cancel</button></footer></div>`;
    document.body.appendChild(bg);
    let stop = false; const close = () => { stop = true; bg.remove(); };
    $$("[data-x]", bg).forEach((b) => b.onclick = close);
    $("#ol-copy", bg).onclick = () => navigator.clipboard?.writeText(r.user_code).then(() => toast("Code copied"));
    const tick = async () => {
      if (stop) return;
      try {
        const p = await api("outlook/poll", { method: "POST", body: {} });
        if (p.connected) {
          $("#ol-wait", bg).textContent = `Connected as ${p.account}. Syncing...`;
          try { await api("outlook/sync", { method: "POST", body: {} }); } catch (e) { toast(e.message); }
          close(); toast(`Outlook connected: ${p.account}`); outlookCard(el); return;
        }
      } catch (err) { $("#ol-wait", bg).innerHTML = `<span class="warn">${h(err.message)}</span>`; return; }
      setTimeout(tick, Math.max(2, r.interval || 5) * 1000);
    };
    setTimeout(tick, Math.max(2, r.interval || 5) * 1000);
  };
}
