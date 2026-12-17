/* Outreach: the yearly AEP review campaign (with mail-merge letters), Medigap birthday-rule windows,
   client messages from templates (TPMO disclaimer added to marketing), and lead sources / marketing results. */

const OUT = { tab: "aep" };
const MEMBER_STATUS = { to_contact: "To contact", letter_sent: "Letter sent", contacted: "Contacted", booked: "Review booked",
  reviewed: "Reviewed", changed: "Changed plan", kept: "Kept plan", declined: "Declined" };
const MA_TYPES = ["MAPD", "MA", "PDP", "D-SNP", "C-SNP", "I-SNP"];
const DEFAULT_SOURCES = ["Seminar or event", "Friend or family", "Doctor's office", "Mailer or postcard", "Online search", "Social media",
  "TV, radio or newspaper", "I'm a current client", "Referral partner", "Lead vendor", "Walk-in", "Other"];
const firstName = (n) => (n || "").trim().split(/\s+/)[0] || "";
const activePlans = (policies, cid) => policies.filter((p) => p.client_id === cid && p.status === "active");
function outreachTabs(active) {
  return `<div class="tabs">${[["aep", "Annual review (AEP)"], ["birthday", "Birthday rule"], ["messages", "Messages"], ["leads", "Lead sources"]]
    .map(([k, t]) => `<a href="#/outreach/${k}" class="${active === k ? "on" : ""}">${t}</a>`).join("")}</div>`;
}
async function outreachView(tab) {
  OUT.tab = ["aep", "birthday", "messages", "leads"].includes(tab) ? tab : "aep";
  if (OUT.tab === "aep") return aepView();
  if (OUT.tab === "birthday") return birthdayView();
  if (OUT.tab === "messages") return messagesView();
  return leadsView();
}

/* ---------------- merge fields & sending ---------------- */
function mergeText(tpl, ctx) {
  return String(tpl || "").replace(/\{(\w+)\}/g, (m, k) => (ctx[k] !== undefined && ctx[k] !== "" ? ctx[k] : m));
}
function mergeCtx(client, s, extra = {}) {
  const plan = extra.policy || null;
  return { first_name: firstName(client.name), name: client.name || "", plan_name: plan?.plan_name || "", carrier: plan?.carrier || "",
    plan_year: String(extra.year || sellingYear()), agent_name: SEC.user?.name || s.agent_name || "", agent_npn: s.agent_npn || "", agency_name: s.agency_name || "",
    agency_phone: s.agency_phone || "", agency_email: s.agency_email || "", appointment: extra.appointment || "",
    effective_date: plan?.effective_date ? fmtDate(plan.effective_date) : "", ...extra.fields };
}
// Can this client be sent marketing? Existing clients with an active plan, or a current permission to contact.
function marketingOk(client, policies) {
  if (activePlans(policies, client.id).length) return { ok: true, why: "Existing client" };
  const p = MEDICARE.ptcStatus(client.ptc_date);
  return { ok: ["ok", "expiring"].includes(p.status), why: p.text };
}
function letterHtml(items, s) {
  const css = `body{font:12pt/1.5 Georgia,serif;color:#111;margin:0}.lt{page-break-after:always;padding:0.9in 1in;min-height:9in;position:relative}
    .lt:last-child{page-break-after:auto}.lh{border-bottom:1px solid #999;margin-bottom:28px;padding-bottom:8px}.lh b{font-size:15pt}.lh span{display:block;font-size:10pt;color:#444}
    .to{margin:0 0 24px;white-space:pre-line}.dt{margin-bottom:18px}.bd{white-space:pre-line}.ft{margin-top:28px;font-size:8.5pt;color:#333;border-top:1px solid #ccc;padding-top:8px}@page{margin:0}`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Letters</title><style>${css}</style></head><body>${items.map((it) => `<div class="lt">
    <div class="lh"><b>${h(s.agency_name || "")}</b><span>${h([s.agency_phone, s.agency_email].filter(Boolean).join(" · "))}</span></div>
    <div class="dt">${new Date().toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })}</div>
    <div class="to">${h(it.client.name)}${it.client.address ? `\n${h(it.client.address)}` : ""}${it.client.zip && !(it.client.address || "").includes(it.client.zip) ? ` ${h(it.client.zip)}` : ""}</div>
    <div class="bd">${h(it.body)}</div>${it.marketing ? `<div class="ft">${h(tpmoText(s))} Not connected with or endorsed by the U.S. government or the federal Medicare program.</div>` : ""}</div>`).join("")}</body></html>`;
}
function printLetters(items, s) {
  const w = window.open("", "_blank");
  if (!w) return toast("Allow pop-ups for this page to print letters");
  w.document.write(letterHtml(items, s)); w.document.close(); w.focus();
  setTimeout(() => w.print(), 300);
}
async function logMessage(client, m) {
  await api("messages", { method: "POST", body: { client_id: client.id, sent_by: SEC.user?.name || "", ...m } });
  const open = (client.cases || []).find((c) => isOpenCase(c));
  if (open && m.case_log !== false) await api("activities", { method: "POST", body: { case_id: open.id, kind: m.channel === "letter" ? "note" : "email", date: today(),
    summary: `${m.channel === "letter" ? "Letter" : m.channel === "text" ? "Text message" : "Email"} sent: ${m.subject || m.template || ""}`, outcome: (m.body || "").slice(0, 300) } });
}
// The "Send message" window, from a client record, a campaign row or the birthday list
async function sendMessageModal(clientId, opts = {}) {
  const [client, s, templates, policies, appts] = await Promise.all([api(`clients/${clientId}`), api("settings"), api("message_templates"),
    api(`policies?client_id=${clientId}`), api(`appointments?client_id=${clientId}&limit=200`)]);
  const next = appts.filter((a) => a.start && a.start >= today() && !["cancelled", "no_show", "waiting"].includes(a.status)).sort((a, b) => a.start.localeCompare(b.start))[0];
  const policy = opts.policy || activePlans(policies, client.id).sort((a, b) => (b.effective_date || "").localeCompare(a.effective_date || ""))[0];
  const ctx = mergeCtx(client, s, { policy, year: opts.year, appointment: next ? fmtDT(next.start) : "" });
  const mk = marketingOk(client, policies);
  const t0 = templates.find((t) => t.name === opts.template) || templates[0] || { channel: "email", purpose: "service", subject: "", body: "" };
  const bg = document.createElement("div"); bg.className = "modal-bg";
  bg.innerHTML = `<div class="modal" style="width:min(760px,100%)" role="dialog" aria-modal="true" aria-label="Send a message"><header><h2>Message ${h(client.name)}</h2><button class="btn ghost" data-x>✕</button></header>
    <div class="body"><div class="form">
      <label>Template<select id="mg-t"><option value="">Blank</option>${templates.map((t) => `<option value="${t.id}" ${t.id === t0.id ? "selected" : ""}>${h(t.name)}</option>`).join("")}</select></label>
      <label>Send as<select id="mg-ch"><option value="email">Email</option><option value="text">Text message</option><option value="letter">Printed letter</option></select></label>
      <label class="full">Subject<input id="mg-sub"></label>
      <label class="full">Message<textarea id="mg-body" rows="10"></textarea></label>
      <label class="chk-inline full"><input type="checkbox" id="mg-mkt"> Marketing (adds the TPMO disclaimer; needs permission to contact)</label>
      <div class="full small" id="mg-warn"></div>
      <div class="full small muted">To: ${h([client.email, client.phone].filter(Boolean).join(" · ") || "no email or phone on file")}${client.preferred_contact ? ` · prefers ${h(client.preferred_contact)}` : ""}</div>
    </div></div>
    <footer><button class="btn ghost" data-x>Cancel</button><button class="btn" id="mg-copy">Copy text</button><button class="btn primary" id="mg-send">Open email</button></footer></div>`;
  document.body.appendChild(bg);
  const close = () => bg.remove();
  $$("[data-x]", bg).forEach((b) => b.onclick = close);
  const f = { t: $("#mg-t", bg), ch: $("#mg-ch", bg), sub: $("#mg-sub", bg), body: $("#mg-body", bg), mkt: $("#mg-mkt", bg), warn: $("#mg-warn", bg), send: $("#mg-send", bg) };
  const fill = (t) => { f.ch.value = t.channel || "email"; f.sub.value = mergeText(t.subject, ctx); f.body.value = mergeText(t.body, ctx); f.mkt.checked = t.purpose === "marketing"; upd(); };
  const full = () => f.body.value + (f.mkt.checked && f.ch.value !== "letter" ? `\n\n${tpmoText(s)} Not connected with or endorsed by the U.S. government or the federal Medicare program.` : "");
  const upd = () => {
    const ch = f.ch.value, left = (f.body.value.match(/\{\w+\}/g) || []);
    f.send.textContent = ch === "email" ? "Open email" : ch === "text" ? "Open text message" : "Print letter";
    f.sub.parentElement.style.display = ch === "text" ? "none" : "";
    const w = [];
    if (f.mkt.checked && !mk.ok) w.push(`<span class="warn">Marketing needs permission to contact: ${h(mk.why)}. Send a service message, or get permission first.</span>`);
    if (ch === "email" && !client.email) w.push(`<span class="warn">No email address on file.</span>`);
    if (ch === "text" && !client.phone) w.push(`<span class="warn">No phone number on file.</span>`);
    if (ch !== "letter" && /\b[1-9][A-Z][A-Z0-9]\d[A-Z][A-Z0-9]\d[A-Z]{2}\d{2}\b/i.test(f.body.value.replace(/-/g, ""))) w.push(`<span class="warn">This looks like it contains a Medicare number. Don't send it by regular email or text.</span>`);
    if (left.length) w.push(`<span class="warn">Fill in: ${h([...new Set(left)].join(" "))}</span>`);
    if (ch === "text" && full().length > 480) w.push(`<span class="muted">${full().length} characters: long for a text.</span>`);
    f.warn.innerHTML = w.join("<br>");
  };
  f.t.onchange = () => fill(templates.find((t) => String(t.id) === f.t.value) || { channel: f.ch.value, subject: "", body: "" });
  [f.ch, f.body, f.mkt].forEach((el) => el.addEventListener("input", upd)); f.ch.onchange = upd;
  fill(t0);
  const record = async () => {
    const tpl = templates.find((t) => String(t.id) === f.t.value);
    await logMessage(client, { channel: f.ch.value, template: tpl?.name || "", purpose: f.mkt.checked ? "marketing" : "service", subject: f.sub.value, body: full(),
      sent_to: f.ch.value === "email" ? client.email : f.ch.value === "text" ? client.phone : client.address, campaign_id: opts.campaign_id || null, case_id: opts.case_id || null });
    if (opts.onSent) await opts.onSent(f.ch.value);
  };
  $("#mg-copy", bg).onclick = async () => {
    let ok = false;
    try { await navigator.clipboard.writeText(full()); ok = true; } catch (e) {
      const ta = document.createElement("textarea"); ta.value = full(); document.body.appendChild(ta); ta.select();
      try { ok = document.execCommand("copy"); } catch (e2) { /* ignore */ } ta.remove();
    }
    toast(ok ? "Copied. Logged as sent." : "Couldn't copy automatically: select the text and copy it. Logged as sent.");
    await record(); close(); route();
  };
  f.send.onclick = async () => {
    if (f.mkt.checked && !mk.ok && !confirmBox("This client has no current permission to contact. Send anyway?")) return;
    const ch = f.ch.value;
    if (ch === "email") location.href = `mailto:${encodeURIComponent(client.email || "")}?subject=${encodeURIComponent(f.sub.value)}&body=${encodeURIComponent(full())}`;
    else if (ch === "text") location.href = `sms:${(client.phone || "").replace(/[^\d+]/g, "")}?&body=${encodeURIComponent(full())}`;
    else printLetters([{ client, body: f.body.value, marketing: f.mkt.checked }], s);
    await record(); close(); toast("Logged in the client's message history"); route();
  };
}

/* ---------------- AEP annual review campaign ---------------- */
async function aepView() {
  const yr = String(sellingYear());
  const [camps, s] = await Promise.all([api("campaigns?kind=aep"), api("settings")]);
  const camp = camps.find((c) => String(c.year) === yr);
  const [clients, policies] = await Promise.all([api("clients?limit=5000"), api("policies?limit=5000")]);
  const eligible = clients.filter((c) => activePlans(policies, c.id).some((p) => MA_TYPES.includes(p.plan_type)));
  const head = `<div class="page-head"><div><h1>Outreach</h1><p>Keep in touch with every client at the right time of year.</p></div></div>${outreachTabs("aep")}`;
  if (!camp) {
    view().innerHTML = `${head}<div class="card"><h3>${yr} annual review</h3>
      <p>Every fall, Medicare Advantage and Part D plans can change premiums, drug lists, networks and costs for the next year. Clients get their Annual Notice of Change (ANOC) by September 30, and can change plans during the Annual Enrollment Period, <b>October 15 - December 7</b>.</p>
      <p>Build the ${yr} review list: it adds the <b>${eligible.length}</b> client${eligible.length === 1 ? "" : "s"} with an active Medicare Advantage, Part D or SNP plan. Then send letters or emails, book reviews and track who changed or kept their plan.</p>
      ${previousCampaigns(camps)}
      <button class="btn primary" id="aep-build" ${eligible.length ? "" : "disabled"}>Build the ${yr} review list</button></div>`;
    if ($("#aep-build")) $("#aep-build").onclick = async (e) => {
      e.target.disabled = true; e.target.textContent = "Building...";
      const c = await api("campaigns", { method: "POST", body: { name: `${yr} annual review (AEP)`, kind: "aep", year: yr } });
      for (const cl of eligible) {
        const p = activePlans(policies, cl.id).filter((x) => MA_TYPES.includes(x.plan_type)).sort((a, b) => (b.effective_date || "").localeCompare(a.effective_date || ""))[0];
        await api("campaign_members", { method: "POST", body: { campaign_id: c.id, client_id: cl.id, policy_id: p?.id || null } });
      }
      toast(`Added ${eligible.length} clients`); route();
    };
    return;
  }
  const members = await api(`campaign_members?campaign_id=${camp.id}&limit=5000`);
  const cBy = Object.fromEntries(clients.map((c) => [c.id, c])), pBy = Object.fromEntries(policies.map((p) => [p.id, p]));
  const inList = new Set(members.map((m) => m.client_id)), missing = eligible.filter((c) => !inList.has(c.id));
  const counts = Object.fromEntries(Object.keys(MEMBER_STATUS).map((k) => [k, members.filter((m) => m.status === k).length]));
  const doneN = counts.reviewed + counts.changed + counts.kept + counts.declined;
  const aepOpen = (() => { const d = new Date(), m = d.getMonth() + 1, day = d.getDate(); return (m === 10 && day >= 15) || m === 11 || (m === 12 && day <= 7); })();
  view().innerHTML = `${head}
  <div class="row" style="margin-bottom:10px"><h2 class="grow" style="margin:0">${h(camp.name)}</h2>${aepOpen ? `<span class="pill open">AEP open until Dec 7</span>` : ""}
    <button class="btn sm" id="aep-csv">Mailing list (CSV)</button><button class="btn sm" id="aep-print">Print letters for selected</button>${missing.length ? `<button class="btn sm" id="aep-more">Add ${missing.length} new client${missing.length === 1 ? "" : "s"}</button>` : ""}</div>
  <div class="stats">${[["to_contact", "To contact"], ["letter_sent", "Letter sent"], ["contacted", "Contacted"], ["booked", "Review booked"]].map(([k, t]) => `<div class="stat"><b>${counts[k]}</b><span>${t}</span></div>`).join("")}
    <div class="stat"><b>${doneN}</b><span>Done · ${counts.changed} changed, ${counts.kept} kept</span></div><div class="stat"><b>${members.length ? Math.round(doneN / members.length * 100) : 0}%</b><span>Complete</span></div></div>
  <div class="row" style="margin:8px 0"><div class="seg" id="aep-f">${[["", "All"], ["open", "Still to do"], ["done", "Done"]].map(([v, t]) => `<button data-v="${v}" class="${(OUT.aepF || "") === v ? "on" : ""}">${t}</button>`).join("")}</div><input id="aep-q" placeholder="Search name" value="${h(OUT.aepQ || "")}" style="width:200px"></div>
  <div class="tbl-scroll"><table class="tbl t-camp"><thead><tr><th><input type="checkbox" id="aep-all" aria-label="Select all"></th><th>Client</th><th>Current plan</th><th>Status</th><th>Letter</th><th>Case</th><th></th></tr></thead><tbody>
  ${members.filter((m) => {
    const c = cBy[m.client_id]; if (!c) return false;
    if (OUT.aepQ && !c.name.toLowerCase().includes(OUT.aepQ.toLowerCase())) return false;
    const done = ["reviewed", "changed", "kept", "declined"].includes(m.status);
    return !OUT.aepF || (OUT.aepF === "done" ? done : !done);
  }).sort((a, b) => cBy[a.client_id].name.localeCompare(cBy[b.client_id].name)).map((m) => {
    const c = cBy[m.client_id], p = pBy[m.policy_id];
    return `<tr data-m="${m.id}"><td><input type="checkbox" class="aep-sel" value="${m.id}" aria-label="Select ${h(c.name)}"></td><td><a href="#/clients/${c.id}">${h(c.name)}</a><br><span class="small muted">${h(c.phone || c.email || "")}</span></td>
      <td class="small">${p ? `${h(p.carrier || "")} ${h(p.plan_name || "")} <span class="muted">(${h(p.plan_type || "")})</span>` : "—"}</td>
      <td><select class="aep-st" aria-label="Status">${Object.entries(MEMBER_STATUS).map(([k, t]) => `<option value="${k}" ${m.status === k ? "selected" : ""}>${t}</option>`).join("")}</select></td>
      <td class="small">${m.letter_sent_at ? fmtDate(m.letter_sent_at) : "—"}</td><td class="small">${m.case_id ? `<a href="#/cases/${m.case_id}">Open case</a>` : `<button class="btn ghost sm" data-start="${m.id}">Start review</button>`}</td>
      <td><button class="btn ghost sm" data-msg="${m.id}">Message</button></td></tr>`; }).join("")}</tbody></table></div>
  ${previousCampaigns(camps.filter((c) => c.id !== camp.id))}`;
  const save = (m, body) => api(`campaign_members/${m.id}`, { method: "PUT", body });
  $$("#aep-f button").forEach((b) => b.onclick = () => { OUT.aepF = b.dataset.v; route(); });
  let t; $("#aep-q").oninput = (e) => { clearTimeout(t); t = setTimeout(() => { OUT.aepQ = e.target.value; route().then(() => { const i = $("#aep-q"); i.focus(); i.setSelectionRange(99, 99); }); }, 300); };
  $("#aep-all").onchange = (e) => $$(".aep-sel").forEach((x) => x.checked = e.target.checked);
  $$(".aep-st").forEach((sel) => sel.onchange = async () => { const m = members.find((x) => x.id === +sel.closest("tr").dataset.m); await save(m, { status: sel.value, contacted_at: m.contacted_at || (["contacted", "booked", "reviewed", "changed", "kept"].includes(sel.value) ? today() : "") }); toast("Saved"); route(); });
  $$("[data-msg]").forEach((b) => b.onclick = () => { const m = members.find((x) => x.id === +b.dataset.msg);
    sendMessageModal(m.client_id, { template: "Annual review (AEP) email", year: yr, policy: pBy[m.policy_id], campaign_id: camp.id,
      onSent: async (ch) => save(m, ch === "letter" ? { status: m.status === "to_contact" ? "letter_sent" : m.status, letter_sent_at: today() } : { status: ["to_contact", "letter_sent"].includes(m.status) ? "contacted" : m.status, contacted_at: today() }) }); });
  $$("[data-start]").forEach((b) => b.onclick = async () => {
    const m = members.find((x) => x.id === +b.dataset.start), c = cBy[m.client_id];
    const cs = await api("cases", { method: "POST", body: { title: `${c.name} - Annual review ${yr}`, kind: "annual_review", client_id: c.id, status: "contacted", election_period: "AEP", agent: SEC.user?.name || s.agent_name || "" } });
    await api("appointments", { method: "POST", body: { client_id: c.id, case_id: cs.id, kind: "annual_review", status: "waiting", duration: schedSettings(s).dur("annual_review"), notes: `${yr} annual review` } });
    await save(m, { case_id: cs.id, status: "booked", contacted_at: m.contacted_at || today() });
    toast(`Review case started; ${c.name} is on the To schedule list`); route();
  });
  $("#aep-print").onclick = async () => {
    const ids = $$(".aep-sel:checked").map((x) => +x.value); if (!ids.length) return toast("Tick the clients to print letters for");
    const tpl = (await api("message_templates")).find((t) => t.channel === "letter" && /annual review/i.test(t.name));
    if (!tpl) return toast("Add a letter template named \"Annual review...\" under Messages");
    const items = ids.map((id) => members.find((m) => m.id === id)).map((m) => ({ client: cBy[m.client_id], body: mergeText(tpl.body, mergeCtx(cBy[m.client_id], s, { policy: pBy[m.policy_id], year: yr })), marketing: tpl.purpose === "marketing", m }));
    const noPtc = items.filter((it) => !marketingOk(it.client, policies).ok);
    if (noPtc.length && !confirmBox(`${noPtc.length} of these have no active plan or permission to contact on file. Print anyway?`)) return;
    printLetters(items, s);
    for (const it of items) {
      await save(it.m, { letter_sent_at: today(), status: it.m.status === "to_contact" ? "letter_sent" : it.m.status });
      await api("messages", { method: "POST", body: { client_id: it.client.id, campaign_id: camp.id, channel: "letter", template: tpl.name, purpose: tpl.purpose, subject: mergeText(tpl.subject, mergeCtx(it.client, s, { year: yr })), body: it.body, sent_to: it.client.address || "", sent_by: SEC.user?.name || "" } });
    }
    toast(`${items.length} letter${items.length === 1 ? "" : "s"} sent to print and logged`); setTimeout(route, 600);
  };
  $("#aep-csv").onclick = () => downloadText(`aep-${yr}-mailing-list.csv`, [["Name", "Address", "ZIP", "Phone", "Email", "Carrier", "Plan", "Status"].join(","),
    ...members.map((m) => { const c = cBy[m.client_id] || {}, p = pBy[m.policy_id] || {}; return [c.name, c.address, c.zip, c.phone, c.email, p.carrier, p.plan_name, MEMBER_STATUS[m.status]].map(csvCell).join(","); })].join("\n"));
  if ($("#aep-more")) $("#aep-more").onclick = async () => {
    for (const cl of missing) { const p = activePlans(policies, cl.id).filter((x) => MA_TYPES.includes(x.plan_type))[0]; await api("campaign_members", { method: "POST", body: { campaign_id: camp.id, client_id: cl.id, policy_id: p?.id || null } }); }
    route();
  };
}
function previousCampaigns(list) {
  return list.length ? `<p class="small muted">Earlier: ${list.map((c) => h(c.name)).join(" · ")}</p>` : "";
}

/* ---------------- Medigap birthday rule ---------------- */
function birthdayRules(s) {
  const custom = safeJson(s.birthday_rules, null);
  return Array.isArray(custom) && custom.length ? custom : MEDICARE.BIRTHDAY_RULES;
}
async function birthdayRows() {
  const [clients, policies, s] = await Promise.all([api("clients?limit=5000"), api("policies?limit=5000"), api("settings")]);
  const rules = birthdayRules(s), out = [];
  for (const c of clients) {
    const gap = activePlans(policies, c.id).filter((p) => p.plan_type === "Medigap").sort((a, b) => (b.effective_date || "").localeCompare(a.effective_date || ""))[0];
    if (!gap) continue;
    const st = (c.state || MEDICARE.stateFromZip(c.zip) || "").toUpperCase(), rule = rules.find((r) => r.state === st);
    if (!rule) continue;
    const w = MEDICARE.birthdayWindow(rule, c.dob, gap.effective_date);
    out.push({ c, gap, st, rule, w });
  }
  return { rows: out.sort((a, b) => (a.w?.opens || "9").localeCompare(b.w?.opens || "9")), rules, s, policies };
}
async function birthdayView() {
  const { rows, rules, s } = await birthdayRows();
  const soon = rows.filter((r) => r.w && !r.w.ineligible && (r.w.open || r.w.daysToOpen <= 90));
  const later = rows.filter((r) => !soon.includes(r));
  const row = (r) => `<li><span class="grow"><a href="#/clients/${r.c.id}"><b>${h(r.c.name)}</b></a> <span class="small muted">${h(r.st)} · ${h(r.gap.carrier || "")} ${h(r.gap.plan_name || "")}${r.gap.premium ? ` · ${h(r.gap.premium)}/mo` : ""}</span><br>
      <span class="small">${h(r.rule.switch)}${r.rule.carrier === "same" ? ", current carrier or affiliate" : ", any carrier"}${r.rule.note ? ` · ${h(r.rule.note)}` : ""}</span></span>
    ${!r.c.dob && r.rule.start !== "anniversary" ? `<span class="pill urgent">No date of birth</span>` : !r.w ? `<span class="pill">No window</span>` : r.w.ineligible ? `<span class="pill">${h(r.w.ineligible)}</span>` : r.w.open ? `<span class="pill open">Open until ${fmtDate(r.w.closes)} · ${r.w.daysLeft} days left</span>` : `<span class="pill upcoming">${fmtDate(r.w.opens)} - ${fmtDate(r.w.closes)}</span>`}
    <button class="btn ghost sm" data-bmsg="${r.c.id}">Message</button><button class="btn ghost sm" data-bcase="${r.c.id}">Start review</button></li>`;
  view().innerHTML = `<div class="page-head"><div><h1>Outreach</h1><p>Keep in touch with every client at the right time of year.</p></div></div>${outreachTabs("birthday")}
  <div class="card"><h3>Medigap clients with a birthday or anniversary window <span class="pill ${soon.length ? "open" : ""}">${soon.length} open or opening in 90 days</span></h3>
    <p class="small">In these states, a Medicare Supplement client can switch around their birthday (Missouri: the policy anniversary) without health questions, usually to the same or fewer benefits. A rising premium is the usual reason to check.</p>
    ${soon.length ? `<ul class="list wrap">${soon.map(row).join("")}</ul>` : `<div class="empty">No birthday-rule windows open in the next 90 days.</div>`}
    ${later.length ? `<details style="margin-top:8px"><summary class="small">Later this year (${later.length})</summary><ul class="list wrap">${later.map(row).join("")}</ul></details>` : ""}
    ${!rows.length ? `<p class="small muted">Needs clients with an active Medigap plan and a ZIP code or state in one of the birthday-rule states.</p>` : ""}</div>
  <div class="card"><h3>State rules ${can.owner() ? `<button class="btn sm" id="br-edit" style="float:right">Edit</button>` : ""}</h3>
    <div class="tbl-scroll"><table class="tbl small"><thead><tr><th>State</th><th>Window</th><th>Can switch to</th><th>Carrier</th><th>Notes</th></tr></thead><tbody>
    ${rules.map((r) => `<tr><td><b>${h(r.state)}</b></td><td>${r.start === "anniversary" ? `${r.before || 0} days before the policy anniversary, ${r.days} days` : r.start === "birth_month" ? `${r.days} days from the 1st of the birth month` : r.start === "before" ? `${r.before} days before the birthday, ${r.days} days` : `${r.days} days from the birthday`}${r.every > 1 ? `, every ${r.every} years` : ""}</td>
      <td>${h(r.switch)}</td><td>${r.carrier === "same" ? "Current or affiliate" : "Any"}</td><td>${h([r.from && `From ${r.from}`, r.note].filter(Boolean).join(" · "))}</td></tr>`).join("")}</tbody></table></div>
    <p class="small muted">Compiled December 2026 from the NAIC state chart (May 2026) and state insurance department fact sheets. States change these rules often, so confirm with the state insurance department before advising a client.</p></div>`;
  $$("[data-bmsg]").forEach((b) => b.onclick = () => { const r = rows.find((x) => x.c.id === +b.dataset.bmsg); sendMessageModal(r.c.id, { template: "Birthday rule: Medigap review", policy: r.gap }); });
  $$("[data-bcase]").forEach((b) => b.onclick = () => { const r = rows.find((x) => x.c.id === +b.dataset.bcase);
    newCase({ client_id: String(r.c.id), title: `${r.c.name} - Medigap birthday-rule review`, kind: "medigap", description: `${r.st} ${r.rule.start === "anniversary" ? "anniversary" : "birthday"} window ${r.w ? `${r.w.opens} to ${r.w.closes}` : ""}. Current: ${r.gap.carrier} ${r.gap.plan_name} ${r.gap.premium || ""}. ${r.rule.switch}.` }); });
  if ($("#br-edit")) $("#br-edit").onclick = () => openModal({ title: "Birthday-rule states", wide: true,
    fields: [{ k: "json", label: "Rules (JSON)", type: "textarea", full: true, rows: 18, hint: "One entry per state. start: birthday | birth_month | before | anniversary" }],
    values: { json: JSON.stringify(rules, null, 1) },
    extra: `<div class="full small" style="grid-column:1/-1"><button type="button" class="btn sm ghost" id="br-reset">Reset to the built-in list</button></div>`,
    onSave: async (v) => { let j; try { j = JSON.parse(v.json); } catch (e) { toast("That isn't valid JSON"); throw e; } await api("settings", { method: "PUT", body: { birthday_rules: JSON.stringify(j) } }); route(); } });
  setTimeout(() => { if ($("#br-reset")) $("#br-reset").onclick = async () => { await api("settings", { method: "PUT", body: { birthday_rules: "" } }); $$(".modal-bg").forEach((x) => x.remove()); route(); }; }, 50);
}

/* ---------------- message templates & history ---------------- */
async function messagesView() {
  const [templates, msgs, clients] = await Promise.all([api("message_templates"), api("messages?limit=200"), api("clients?limit=5000")]);
  const cBy = Object.fromEntries(clients.map((c) => [c.id, c]));
  view().innerHTML = `<div class="page-head"><div><h1>Outreach</h1><p>Keep in touch with every client at the right time of year.</p></div></div>${outreachTabs("messages")}
  <div class="grid g2">
    <div class="card"><h3>Templates <button class="btn sm" id="tp-add" style="float:right">+ New template</button></h3>
      <ul class="list wrap">${templates.map((t) => `<li><span class="grow"><b>${h(t.name)}</b><br><span class="small muted">${h(cap(t.channel))}${t.purpose === "marketing" ? " · marketing: TPMO disclaimer added, permission to contact needed" : " · service"}</span></span><button class="btn ghost sm" data-tp="${t.id}">Edit</button></li>`).join("")}</ul>
      <p class="small muted">Merge fields: {first_name} {name} {plan_name} {carrier} {plan_year} {effective_date} {appointment} {agent_name} {agent_npn} {agency_name} {agency_phone} {agency_email}</p></div>
    <div class="card"><h3>Sent recently</h3>${msgs.length ? `<ul class="list wrap">${msgs.map((m) => `<li><span class="small when">${fmtShort(m.sent_at)}</span><span class="grow"><a href="#/clients/${m.client_id}">${h(cBy[m.client_id]?.name || "Client")}</a> <span class="small muted">${h(cap(m.channel))} · ${h(m.subject || m.template || "")}</span></span>${m.purpose === "marketing" ? `<span class="pill upcoming">marketing</span>` : ""}</li>`).join("")}</ul>`
      : `<div class="empty">Nothing sent yet. Use "Send message" on a client's record, or the Message buttons on the review and birthday lists.</div>`}</div>
  </div>`;
  const edit = (t0) => openModal({ title: t0?.id ? "Edit template" : "New template", wide: true,
    fields: [{ k: "name", label: "Name", req: true }, { k: "channel", label: "Usually sent as", type: "select", opts: [["email", "Email"], ["text", "Text message"], ["letter", "Letter"]] },
      { k: "purpose", label: "Purpose", type: "select", opts: [["service", "Service (existing business, reminders)"], ["marketing", "Marketing (plans or products)"]] },
      { k: "subject", label: "Subject", full: true }, { k: "body", label: "Message", type: "textarea", full: true, rows: 10 }],
    values: { channel: "email", purpose: "service", ...(t0 || {}) },
    extra: t0?.id ? `<div class="full" style="grid-column:1/-1;text-align:right"><button type="button" class="btn ghost sm danger" id="tp-del">Delete template</button></div>` : "",
    onSave: async (v) => { if (t0?.id) await api(`message_templates/${t0.id}`, { method: "PUT", body: v }); else await api("message_templates", { method: "POST", body: v }); route(); } });
  $("#tp-add").onclick = () => edit(null);
  $$("[data-tp]").forEach((b) => b.onclick = () => { const t0 = templates.find((x) => x.id === +b.dataset.tp); edit(t0);
    setTimeout(() => { const d = $("#tp-del"); if (d) d.onclick = async () => { if (confirmBox("Delete this template?")) { await api(`message_templates/${t0.id}`, { method: "DELETE" }); $$(".modal-bg").forEach((x) => x.remove()); route(); } }; }, 30); });
}

/* ---------------- lead sources & marketing results ---------------- */
async function leadsView() {
  const [clients, cases, comms, costs, s, appts] = await Promise.all([api("clients?limit=5000"), api("cases?limit=5000"),
    can.licensed() ? api("commissions?limit=5000").catch(() => []) : Promise.resolve([]), api("marketing_costs?limit=5000"), api("settings"), api("appointments?limit=5000")]);
  const range = OUT.leadRange || "12m";
  const since = range === "all" ? "" : range === "ytd" ? `${new Date().getFullYear()}-01-01` : addDaysTo(today(), -365);
  const inRange = (d) => !since || (d || "").slice(0, 10) >= since;
  const group = (src) => (src || "").startsWith("Referral: ") ? src : src || "(not recorded)";
  const sources = {};
  const S = (k) => (sources[k] ||= { leads: 0, met: 0, enrolled: 0, expected: 0, received: 0, spend: 0, clients: [] });
  const leads = clients.filter((c) => inRange(c.created_at) && ["client", "prospect"].includes(c.kind));
  const apptBy = new Set(appts.filter((a) => ["completed", "checked_in"].includes(a.status)).map((a) => a.client_id));
  for (const c of leads) {
    const x = S(group(c.lead_source)); x.leads++; x.clients.push(c);
    if (apptBy.has(c.id)) x.met++;
    if (cases.some((k) => k.client_id === c.id && k.status === "enrolled")) x.enrolled++;
    comms.filter((m) => m.client_id === c.id).forEach((m) => { x.expected += m.expected_cents || 0; x.received += m.received_cents || 0; });
  }
  costs.filter((k) => inRange((k.month || "") + "-01")).forEach((k) => { S(k.source).spend += k.amount_cents || 0; });
  const list = Object.entries(sources).sort((a, b) => b[1].leads - a[1].leads);
  const tot = list.reduce((t, [, x]) => ({ leads: t.leads + x.leads, enrolled: t.enrolled + x.enrolled, spend: t.spend + x.spend, received: t.received + x.received, expected: t.expected + x.expected }), { leads: 0, enrolled: 0, spend: 0, received: 0, expected: 0 });
  const srcList = [...new Set([...splitList(s.lead_sources).length ? splitList(s.lead_sources) : DEFAULT_SOURCES, ...clients.map((c) => c.lead_source).filter(Boolean)])];
  const lic = can.licensed();
  view().innerHTML = `<div class="page-head"><div><h1>Outreach</h1><p>Keep in touch with every client at the right time of year.</p></div></div>${outreachTabs("leads")}
  <div class="row" style="margin-bottom:10px"><div class="seg" id="ld-r">${[["12m", "Last 12 months"], ["ytd", "This year"], ["all", "All time"]].map(([v, t]) => `<button data-v="${v}" class="${range === v ? "on" : ""}">${t}</button>`).join("")}</div>
    <span class="grow"></span><button class="btn sm" id="ld-cost">+ Record marketing spend</button><button class="btn sm" id="ld-src">Edit source list</button></div>
  <div class="stats"><div class="stat"><b>${tot.leads}</b><span>New leads</span></div><div class="stat"><b>${tot.enrolled}</b><span>Enrolled</span></div>
    <div class="stat"><b>${tot.leads ? Math.round(tot.enrolled / tot.leads * 100) : 0}%</b><span>Enrolled / leads</span></div>
    <div class="stat"><b>${cents(tot.spend)}</b><span>Marketing spend</span></div>${lic ? `<div class="stat"><b>${cents(tot.expected)}</b><span>Commissions expected</span></div>` : ""}</div>
  <div class="card"><h3>By source</h3>${list.length ? `<div class="tbl-scroll"><table class="tbl"><thead><tr><th>Source</th><th class="num">Leads</th><th class="num">Met</th><th class="num">Enrolled</th><th class="num">Rate</th><th class="num">Spend</th><th class="num">Cost / lead</th><th class="num">Cost / enrollment</th>${lic ? `<th class="num">Commissions</th><th class="num">Return</th>` : ""}</tr></thead><tbody>
    ${list.map(([k, x]) => `<tr><td>${k === "(not recorded)" ? `<span class="muted">${h(k)}</span>` : h(k)}</td><td class="num">${x.leads}</td><td class="num">${x.met}</td><td class="num">${x.enrolled}</td><td class="num">${x.leads ? Math.round(x.enrolled / x.leads * 100) + "%" : "—"}</td>
      <td class="num">${x.spend ? cents(x.spend) : "—"}</td><td class="num">${x.spend && x.leads ? cents(x.spend / x.leads) : "—"}</td><td class="num">${x.spend && x.enrolled ? cents(x.spend / x.enrolled) : "—"}</td>
      ${lic ? `<td class="num">${x.expected ? cents(x.expected) : "—"}</td><td class="num">${x.spend ? `${((x.expected - x.spend) / x.spend * 100).toFixed(0)}%` : "—"}</td>` : ""}</tr>`).join("")}</tbody></table></div>`
    : `<div class="empty">No leads in this period.</div>`}
    <p class="small muted">Leads are client and prospect records created in the period. "Met" means a completed appointment. Commissions are expected first-year and renewal amounts for those clients. Sources come from the intake form's "How did you hear about us?" question, referrals, or the Lead source field on each record.</p></div>
  <div class="card"><h3>Marketing spend</h3>${costs.length ? `<ul class="list">${costs.slice(0, 40).map((k) => `<li><span class="small when">${h(k.month || "")}</span><span class="grow">${h(k.source)}${k.notes ? ` <span class="small muted">${h(k.notes)}</span>` : ""}</span><b>${cents(k.amount_cents)}</b><button class="btn ghost sm danger" data-cdel="${k.id}" aria-label="Delete">✕</button></li>`).join("")}</ul>` : `<div class="empty">Record what each mailer, seminar, ad or lead purchase cost to see cost per enrollment.</div>`}</div>`;
  $$("#ld-r button").forEach((b) => b.onclick = () => { OUT.leadRange = b.dataset.v; route(); });
  $("#ld-cost").onclick = () => openModal({ title: "Record marketing spend",
    fields: [{ k: "source", label: "Source", list: "src-list", req: true }, { k: "month", label: "Month", type: "month" }, { k: "amount", label: "Amount ($)", req: true }, { k: "notes", label: "Notes", full: true, hint: "e.g. 5,000 postcards, Oct seminar room + lunch" }],
    values: { month: today().slice(0, 7) }, extra: `<datalist id="src-list">${srcList.map((x) => `<option value="${h(x)}">`).join("")}</datalist>`,
    onSave: async (v) => { await api("marketing_costs", { method: "POST", body: { source: v.source, month: v.month, notes: v.notes, amount_cents: Math.round(money0(v.amount) * 100) } }); route(); } });
  $("#ld-src").onclick = () => openModal({ title: "Lead sources", fields: [{ k: "lead_sources", label: "Sources (one per line)", type: "textarea", full: true, rows: 12 }],
    values: { lead_sources: srcList.filter((x) => !x.startsWith("Referral: ")).join("\n") },
    onSave: async (v) => { await api("settings", { method: "PUT", body: { lead_sources: splitList(v.lead_sources).join(", ") } }); route(); } });
  $$("[data-cdel]").forEach((b) => b.onclick = async () => { if (confirmBox("Delete this entry?")) { await api(`marketing_costs/${b.dataset.cdel}`, { method: "DELETE" }); route(); } });
}
// Dashboard: birthday windows open now and the AEP campaign's progress
async function outreachDashCard(el) {
  const yr = String(sellingYear()), m = new Date().getMonth() + 1;
  const [{ rows }, camps] = await Promise.all([birthdayRows(), api("campaigns?kind=aep")]);
  const open = rows.filter((r) => r.w && r.w.open && !r.w.ineligible);
  const camp = camps.find((c) => String(c.year) === yr);
  let aep = "";
  if (camp) {
    const mem = await api(`campaign_members?campaign_id=${camp.id}&limit=5000`);
    const done = mem.filter((x) => ["reviewed", "changed", "kept", "declined"].includes(x.status)).length;
    aep = `<li><a class="grow" href="#/outreach/aep">${h(camp.name)}</a><span class="small muted">${done} of ${mem.length} done</span></li>`;
  } else if (m >= 8 && m <= 12) aep = `<li><a class="grow" href="#/outreach/aep">Build the ${yr} annual review list</a><span class="pill upcoming">AEP Oct 15 - Dec 7</span></li>`;
  if (!open.length && !aep) return;
  el.innerHTML = `<div class="card"><h3>Outreach <a class="small" href="#/outreach">Open →</a></h3><ul class="list">${aep}
    ${open.slice(0, 6).map((r) => `<li><a class="grow" href="#/clients/${r.c.id}">${h(r.c.name)}</a><span class="small muted">${h(r.st)} birthday rule</span><span class="pill open">open until ${fmtDate(r.w.closes)}</span></li>`).join("")}
    ${open.length > 6 ? `<li><a href="#/outreach/birthday">${open.length - 6} more birthday windows open</a></li>` : ""}</ul></div>`;
}
