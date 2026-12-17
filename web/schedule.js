/* Argent Intake - scheduling (same system as MeridianDesk): calendar (day / week / month), timeline,
   list, client panel with drag and drop, a "to schedule" list, and day / month / 3-month summaries.
   Sales appointments linked to a case show their Scope of Appointment status (48-hour rule), and
   the case's own "Appointment" field is kept in step with the calendar.
   Times are local, stored as 'YYYY-MM-DDTHH:MM'. Drag and drop uses pointer events, so it works
   with a mouse, a pen or a finger (press and hold briefly on touch screens). */

/* ---------------- constants & helpers ---------------- */
const APPT_TYPES = {
  consultation: { label: "Medicare consultation", dur: 60, sales: true },
  plan_review: { label: "Plan review / comparison", dur: 45, sales: true },
  enrollment: { label: "Enrollment appointment", dur: 45, sales: true },
  annual_review: { label: "Annual review", dur: 30, sales: true },
  follow_up: { label: "Follow-up call", dur: 15 },
  service: { label: "Service call", dur: 15 },
  seminar: { label: "Seminar / Medicare 101", dur: 90, noPatient: true },
  meeting: { label: "Meeting", dur: 60, noPatient: true },
  blocked: { label: "Blocked time", dur: 60, noPatient: true },
};
const APPT_STATUS = { waiting: "To schedule", scheduled: "Scheduled", confirmed: "Confirmed", checked_in: "Arrived / started", completed: "Completed", no_show: "No-show", cancelled: "Cancelled" };
// Which appointment a new booking is, from the case type
const KIND_FOR_CASE = { new_to_medicare: "consultation", plan_change: "plan_review", annual_review: "annual_review", medigap: "consultation", part_d: "plan_review", service: "service" };
const OPEN_CASE = (c) => !["enrolled", "closed", "lost"].includes(c.status);
const safeJson = (s, d) => { try { return JSON.parse(s || ""); } catch (e) { return d; } };
const csvCell = (v) => { v = String(v ?? ""); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
function downloadCsv(name, rows) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n")], { type: "text/csv" }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
/* Phone / video / in person, from where the appointment happens */
const apptMode = (a) => /phone|call/i.test(a.room || "") || ["follow_up", "service"].includes(a.kind) && !a.room ? "phone" : /video|zoom|teams/i.test(a.room || "") ? "video" : "in_person";
/* Scope of Appointment status for a sales appointment linked to a case */
function apptSoa(a, cBy) {
  if (!a.start || !APPT_TYPES[a.kind]?.sales || ["cancelled", "no_show", "waiting"].includes(a.status)) return null;
  const c = a.case_id && (cBy || SCH.data?.caseBy || {})[a.case_id];
  const s = MEDICARE.soaCheck({ kind: c ? c.kind : "plan_change", appointment_at: a.start, soa_signed_at: c ? c.soa_signed_at : "", soa_products: c ? c.soa_products : "" });
  return c ? s : { status: "missing", text: "No case linked, so no Scope of Appointment on file. Link the appointment to the client's case." };
}
const soaTag = (s) => !s || s.status === "na" ? "" : s.status === "ok" ? `<span class="pill open" title="${h(s.text)}">SOA ✓</span>` : `<span class="pill urgent" title="${h(s.text)}">${s.status === "late" ? "SOA < 48 h" : "No SOA"}</span>`;
/* Keep the case's appointment field in step with its next sales appointment on the calendar */
async function syncCaseAppt(caseId) {
  if (!caseId) return;
  try {
    const [list, c] = await Promise.all([api(`appointments?case_id=${caseId}&limit=500`), api(`cases/${caseId}`)]);
    const nx = list.filter((a) => a.start && a.start >= nowDT().slice(0, 10) && APPT_TYPES[a.kind]?.sales && ["scheduled", "confirmed", "checked_in"].includes(a.status))
      .sort((x, y) => x.start.localeCompare(y.start))[0];
    const body = { appointment_at: nx ? nx.start : "", appointment_type: nx ? apptMode(nx) : c.appointment_type || "" };
    if (nx && ["new", "contacted"].includes(c.status)) body.status = "appointment";
    if ((c.appointment_at || "").slice(0, 16) !== body.appointment_at || body.status) await api(`cases/${caseId}`, { method: "PUT", body });
  } catch (e) { console.error(e); }
}
const ACTIVE_ST = ["scheduled", "confirmed", "checked_in", "completed"];
const dISO = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const dtISO = (d) => `${dISO(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
const parseDT = (s) => new Date(s.length === 10 ? s + "T00:00" : s);
const addDaysISO = (iso, n) => { const d = parseDT(iso.slice(0, 10)); d.setDate(d.getDate() + n); return dISO(d); };
const addMinDT = (s, m) => dtISO(new Date(parseDT(s).getTime() + m * 6e4));
const minOf = (s) => +s.slice(11, 13) * 60 + +s.slice(14, 16);
const hm = (min) => `${pad2(Math.floor(min / 60))}:${pad2(min % 60)}`;
const fmtT = (s) => s ? parseDT(s).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
const fmtMin = (min) => { const d = new Date(2000, 0, 1, Math.floor(min / 60), min % 60); return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); };
const fmtDay = (iso, opt = { weekday: "short", month: "short", day: "numeric" }) => parseDT(iso.slice(0, 10)).toLocaleDateString(undefined, opt);
const fmtDur = (m) => m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`;
const weekStart = (iso) => { const d = parseDT(iso); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return dISO(d); };   // Monday
const monthStart = (iso) => iso.slice(0, 8) + "01";
const addMonthsISO = (iso, n) => { const d = parseDT(monthStart(iso)); d.setMonth(d.getMonth() + n); return dISO(d); };
const nowDT = () => dtISO(new Date());
const apptEnd = (a) => a.end || addMinDT(a.start, a.duration || 60);
const typeLabel = (k) => (APPT_TYPES[k] || { label: k || "Appointment" }).label;
const stPill = (s) => `<span class="pill st-${s}">${APPT_STATUS[s] || s}</span>`;

function schedSettings(s) {
  const [o, c] = String(s.sched_hours || "09:00-17:30").split("-").map((x) => (x || "").trim());
  const toMin = (t, d) => /^\d{1,2}:\d{2}$/.test(t || "") ? +t.split(":")[0] * 60 + +t.split(":")[1] : d;
  const durations = safeJson(s.sched_durations, {});
  const days = String(s.sched_days || "1,2,3,4,5").split(",").map((x) => +x).filter((x) => x >= 0 && x <= 6);
  return { open: toMin(o, 540), close: Math.max(toMin(c, 1050), toMin(o, 540) + 60), slot: [10, 15, 20, 30, 60].includes(+s.sched_slot) ? +s.sched_slot : 30,
    days: days.length ? days : [1, 2, 3, 4, 5], rooms: String(s.sched_rooms ?? "Office, Phone, Video, Client's home").split(",").map((x) => x.trim()).filter(Boolean),
    dur: (k) => +durations[k] || (APPT_TYPES[k] || {}).dur || 60 };
}

const SCH = { mode: (() => { try { return localStorage.getItem("argent-cal-mode") || "week"; } catch (e) { return "week"; } })(), date: null, tlDays: 7, listRange: "week", listStatus: "", listQ: "", panelQ: "", openPatient: null, showCancelled: false };
try { SCH.tlDays = +localStorage.getItem("argent-tl-days") || 7; } catch (e) {}

async function loadSchedule(from, to) {
  const [appts, waiting, upcoming, clients, cases, settings, busy] = await Promise.all([
    api(`appointments?from=${from}&to=${to}&limit=5000`), api("appointments?status=waiting&limit=1000"),
    api(`appointments?from=${today()}&to=${addDaysISO(today(), 120)}&limit=5000`),
    api("clients?limit=5000"), api("cases?limit=5000"), api("settings"),
    api(`outlook_events?from=${from}&to=${to}&limit=5000`).catch(() => [])]);
  const cBy = Object.fromEntries(clients.map((c) => [c.id, c]));
  const caseBy = Object.fromEntries(cases.map((c) => [c.id, c]));
  const decorate = (a) => ({ ...a, name: a.client_id ? (cBy[a.client_id]?.name || "Deleted client") : (a.title || typeLabel(a.kind)) });
  return { appts: appts.map(decorate).filter((a) => a.status !== "waiting"), waiting: waiting.map(decorate), upcoming: upcoming.map(decorate),
    clients, cBy, cases, caseBy, S: schedSettings(settings), raw: settings,
    // other events in the connected Outlook calendar: read-only busy time
    busy: busy.filter((b) => !b.all_day).map((b) => ({ ...b, id: `o${b.id}`, name: `Outlook: ${b.subject || "Busy"}`, status: "busy", kind: "outlook" })) };
}

/* ---------------- undo toast ---------------- */
function schedToast(msg, undo) {
  $$(".undo-toast").forEach((x) => x.remove());
  const t = document.createElement("div");
  t.className = "undo-toast";
  t.innerHTML = `<span>${msg}</span>${undo ? `<button class="btn sm">Undo</button>` : ""}`;
  document.body.appendChild(t);
  if (undo) $("button", t).onclick = async () => { t.remove(); await undo(); route(); };
  setTimeout(() => t.classList.add("out"), 5200); setTimeout(() => t.remove(), 5600);
}

/* ---------------- drag & drop engine (pointer events) ---------------- */
const DND = { cur: null, quietUntil: 0 };
const clickQuiet = () => Date.now() < DND.quietUntil;   // ignore the click that ends a drag or resize
function makeDraggable(el, getPayload) {
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("[data-nodrag]")) return;
    const sx = e.clientX, sy = e.clientY, touch = e.pointerType === "touch";
    let drag = null, ready = !touch, timer = null, last = e;
    if (touch) timer = setTimeout(() => { ready = true; el.classList.add("hold"); if (navigator.vibrate) navigator.vibrate(15); }, 260);
    const move = (ev) => {
      last = ev;
      if (!drag) {
        const dist = Math.hypot(ev.clientX - sx, ev.clientY - sy);
        if (!ready) { if (dist > 8) cleanup(); return; }   // finger moved before the hold: let the page scroll
        if (dist < 5) return;
        drag = beginDrag(el, getPayload(), ev);
      }
      updateDrag(drag, ev);
    };
    const up = (ev) => { const d = drag; cleanup(); if (d) { DND.quietUntil = Date.now() + 350; endDrag(d, ev); el.dataset.justDragged = "1"; setTimeout(() => delete el.dataset.justDragged, 50); } };
    const cancel = () => { const d = drag; cleanup(); if (d) abortDrag(d); };
    const blockScroll = (ev) => { if (drag || (touch && ready)) ev.preventDefault(); };
    function cleanup() {
      clearTimeout(timer); el.classList.remove("hold");
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("touchmove", blockScroll);
    }
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", cancel);
    window.addEventListener("touchmove", blockScroll, { passive: false });
  });
  el.addEventListener("click", (e) => { if (el.dataset.justDragged) { e.stopPropagation(); e.preventDefault(); } }, true);
}
function beginDrag(el, payload, ev) {
  const ghost = document.createElement("div");
  ghost.className = "drag-ghost";
  ghost.textContent = payload.label;
  document.body.appendChild(ghost);
  document.body.classList.add("dragging");
  el.classList.add("drag-src");
  const d = DND.cur = { el, payload, ghost, target: null, preview: null, x: ev.clientX, y: ev.clientY };
  // scroll the page while the pointer is held near the top or bottom edge, so a drop target that's
  // off-screen (calendar below the To schedule list on smaller windows) can be reached
  const tick = () => {
    if (DND.cur !== d) return;
    const edge = 70, vh = window.innerHeight;
    const v = d.y < edge ? -Math.ceil((edge - d.y) / 4) : d.y > vh - edge ? Math.ceil((d.y - (vh - edge)) / 4) : 0;
    if (v) { const before = window.scrollY; window.scrollBy(0, v); if (window.scrollY !== before) updateDrag(d, { clientX: d.x, clientY: d.y }); }
    d.raf = requestAnimationFrame(tick);
  };
  d.raf = requestAnimationFrame(tick);
  return d;
}
function dropTargetAt(x, y) {
  const hit = document.elementFromPoint(x, y);
  const zone = hit && hit.closest("[data-drop]");
  if (!zone) return null;
  const r = zone.getBoundingClientRect(), kind = zone.dataset.drop;
  if (kind === "col" || kind === "trow") {
    const S = SCH.S, slot = S.slot, span = S.close - S.open;
    const frac = kind === "col" ? (y - r.top) / r.height : (x - r.left) / r.width;
    let m = S.open + Math.floor(Math.max(0, Math.min(0.9999, frac)) * span / slot) * slot;
    m = Math.min(m, S.close - slot);
    return { zone, kind, date: zone.dataset.date, min: m, dt: `${zone.dataset.date}T${hm(m)}` };
  }
  return { zone, kind, date: zone.dataset.date || null };
}
function updateDrag(d, ev) {
  d.x = ev.clientX; d.y = ev.clientY;
  d.ghost.style.transform = `translate(${ev.clientX + 12}px, ${ev.clientY + 10}px)`;
  const t = dropTargetAt(ev.clientX, ev.clientY);
  if (d.target?.zone !== t?.zone) { d.target?.zone.classList.remove("drop-over"); t?.zone.classList.add("drop-over"); }
  d.target = t;
  d.preview?.remove(); d.preview = null;
  if (t && (t.kind === "col" || t.kind === "trow")) {
    const S = SCH.S, dur = d.payload.duration || S.dur(d.payload.kind || "consultation"), span = S.close - S.open;
    const p = document.createElement("div");
    p.className = "drop-preview";
    const a = (t.min - S.open) / span * 100, b = Math.min(100, (t.min + dur - S.open) / span * 100) - a;
    if (t.kind === "col") { p.style.top = a + "%"; p.style.height = b + "%"; } else { p.style.left = a + "%"; p.style.width = b + "%"; }
    p.textContent = `${fmtMin(t.min)} – ${fmtMin(t.min + dur)}`;
    t.zone.appendChild(p); d.preview = p;
    d.ghost.dataset.when = `${fmtDay(t.date)} · ${fmtMin(t.min)}`;
  } else d.ghost.dataset.when = t ? (t.kind === "waiting" ? "To schedule" : fmtDay(t.date)) : "";
}
function abortDrag(d) {
  cancelAnimationFrame(d.raf);
  d.ghost.remove(); d.preview?.remove(); d.target?.zone.classList.remove("drop-over");
  document.body.classList.remove("dragging"); d.el.classList.remove("drag-src"); DND.cur = null;
}
async function endDrag(d, ev) {
  const t = dropTargetAt(ev.clientX, ev.clientY);
  abortDrag(d);
  if (!t) return;
  try { await handleDrop(d.payload, t); } catch (e) { console.error(e); toast("Could not move that appointment"); }
}

/* what happens on drop */
async function handleDrop(p, t) {
  const S = SCH.S;
  if (p.type === "patient") {
    const cs = p.caseId && SCH.data.caseBy[p.caseId];
    const kind = p.kind || (cs ? KIND_FOR_CASE[cs.kind] || "consultation" : SCH.data.upcoming.concat(SCH.data.appts).some((a) => a.client_id === p.clientId && a.status !== "cancelled") ? "follow_up" : "consultation");
    const dur = S.dur(kind);
    if (t.kind === "waiting") {
      await api("appointments", { method: "POST", body: { client_id: p.clientId, case_id: p.caseId || "", kind, status: "waiting", duration: dur } });
      schedToast(`${h(p.label)} added to the To schedule list`); return route();
    }
    if (t.kind === "mday") return apptEditor({ client_id: p.clientId, case_id: p.caseId, kind, date: t.date });
    const start = t.dt, end = addMinDT(start, dur);
    const r = await api("appointments", { method: "POST", body: { client_id: p.clientId, case_id: p.caseId || "", kind, status: "scheduled", start, end, duration: dur, room: S.rooms[0] || "" } });
    await syncCaseAppt(r.case_id);
    const clash = conflicts({ ...r }), soa = apptSoa(r);
    schedToast(`Booked <b>${h(p.label)}</b> · ${fmtDay(start)} ${fmtT(start)}${clash.length ? ` · <span class="warn">overlaps ${h(clash[0].name)}</span>` : ""}${soa && soa.status !== "ok" ? ` · <span class="warn">${soa.status === "late" ? "SOA under 48 h" : "no SOA yet"}</span>` : ""}`,
      async () => { await api(`appointments/${r.id}`, { method: "DELETE" }); await syncCaseAppt(r.case_id); });
    return route();
  }
  // moving an existing appointment
  const a = p.appt, before = { status: a.status, start: a.start || "", end: a.end || "" };
  let body;
  if (t.kind === "waiting") { if (a.status === "waiting") return; body = { status: "waiting", start: "", end: "" }; }
  else if (t.kind === "mday") {
    // a To schedule item dropped on a day: open the editor ready to book it (scheduled, first free time)
    if (!a.start) return apptEditor({ ...a, status: "scheduled", date: t.date, fromWaiting: true });
    const start = `${t.date}T${a.start.slice(11, 16)}`;
    body = { start, end: addMinDT(start, a.duration || 60) };
  } else {
    body = { start: t.dt, end: addMinDT(t.dt, a.duration || 60) };
  }
  if (a.status === "waiting" && body.start) body.status = "scheduled";
  if (body.start && body.start === a.start) return;
  await api(`appointments/${a.id}`, { method: "PUT", body });
  await syncCaseAppt(a.case_id);
  const clash = body.start ? conflicts({ ...a, ...body }) : [], soa = body.start ? apptSoa({ ...a, ...body }) : null;
  schedToast(body.start ? `Moved <b>${h(a.name)}</b> to ${fmtDay(body.start)} ${fmtT(body.start)}${clash.length ? ` · <span class="warn">overlaps ${h(clash[0].name)}</span>` : ""}${soa && soa.status !== "ok" && (a.status === "waiting" || apptSoa(a)?.status === "ok") ? ` · <span class="warn">${soa.status === "late" ? "SOA under 48 h" : "no SOA yet"}</span>` : ""}` : `<b>${h(a.name)}</b> moved to the To schedule list`,
    async () => { await api(`appointments/${a.id}`, { method: "PUT", body: before }); await syncCaseAppt(a.case_id); });
  route();
}
function conflicts(a) {
  if (!a.start) return [];
  const s = a.start, e = apptEnd(a);
  return [...(SCH.data?.appts || []), ...(SCH.data?.busy || [])].filter((b) => b.id !== a.id && b.start && !["cancelled", "no_show", "waiting"].includes(b.status) &&
    b.start < e && apptEnd(b) > s);
}

/* ---------------- page shell ---------------- */
async function scheduleView(parts) {
  const sub = parts[1] || "calendar";
  SCH.date = SCH.date || today();
  if (parts[2] && /^\d{4}-\d{2}-\d{2}$/.test(parts[2])) SCH.date = parts[2];
  if (sub === "summary") return scheduleSummaryView(parts[2] && !/^\d/.test(parts[2]) ? parts[2] : "day", parts[3]);
  // range to load
  let from, to;
  if (sub === "calendar") {
    if (SCH.mode === "day") { from = SCH.date; to = addDaysISO(from, 1); }
    else if (SCH.mode === "week") { from = weekStart(SCH.date); to = addDaysISO(from, 7); }
    else { from = weekStart(monthStart(SCH.date)); to = addDaysISO(from, 42); }
  } else if (sub === "timeline") { from = weekStart(SCH.date); to = addDaysISO(from, SCH.tlDays); }
  else { [from, to] = listRange(); }
  const D = SCH.data = await loadSchedule(from, to);
  SCH.S = D.S;
  const title = sub === "calendar" ? calTitle() : sub === "timeline" ? `${fmtDay(from, { month: "short", day: "numeric" })} – ${fmtDay(addDaysISO(to, -1), { month: "short", day: "numeric", year: "numeric" })}` : "";
  view().innerHTML = `<div class="page-head"><div><h1>Schedule</h1><p>Drag clients from the panel onto the calendar, between times and days, or back onto the To schedule list.</p></div>
    <div class="row"><button class="btn" id="sc-set">Schedule settings</button><button class="btn primary" id="sc-new">New appointment</button></div></div>
  <div class="sched-bar">
    <div class="seg">${[["calendar", "Calendar"], ["timeline", "Timeline"], ["list", "List"], ["summary", "Summary"]].map(([k, t]) => `<a href="#/schedule/${k}" class="${sub === k ? "on" : ""}">${t}</a>`).join("")}</div>
    ${sub !== "list" ? `<div class="row nav-dates"><button class="btn sm" id="sc-today">Today</button><button class="btn sm ghost" id="sc-prev" aria-label="Previous">‹</button><button class="btn sm ghost" id="sc-next" aria-label="Next">›</button><b class="sc-title">${title}</b></div>` : ""}
    ${sub === "calendar" ? `<div class="seg sm">${[["day", "Day"], ["week", "Week"], ["month", "Month"]].map(([k, t]) => `<button data-mode="${k}" class="${SCH.mode === k ? "on" : ""}">${t}</button>`).join("")}</div>` : ""}
    ${sub === "timeline" ? `<div class="seg sm">${[[7, "1 week"], [14, "2 weeks"], [28, "4 weeks"]].map(([k, t]) => `<button data-tl="${k}" class="${SCH.tlDays === k ? "on" : ""}">${t}</button>`).join("")}</div>` : ""}
  </div>
  <div class="sched-wrap ${sub === "list" ? "no-panel" : ""}"><div class="sched-main" id="sc-main"></div>${sub === "list" ? "" : `<aside class="sched-panel" id="sc-panel"></aside>`}</div>`;
  const step = sub === "timeline" ? SCH.tlDays : SCH.mode === "day" ? 1 : SCH.mode === "week" ? 7 : 0;
  const go = (dir) => { SCH.date = step ? addDaysISO(SCH.date, dir * step) : addMonthsISO(SCH.date, dir); route(); };
  if ($("#sc-prev")) { $("#sc-prev").onclick = () => go(-1); $("#sc-next").onclick = () => go(1); $("#sc-today").onclick = () => { SCH.date = today(); route(); }; }
  $$("[data-mode]").forEach((b) => b.onclick = () => { SCH.mode = b.dataset.mode; try { localStorage.setItem("argent-cal-mode", SCH.mode); } catch (e) {} route(); });
  $$("[data-tl]").forEach((b) => b.onclick = () => { SCH.tlDays = +b.dataset.tl; try { localStorage.setItem("argent-tl-days", SCH.tlDays); } catch (e) {} route(); });
  $("#sc-new").onclick = () => apptEditor({ date: SCH.date });
  $("#sc-set").onclick = () => scheduleSettingsModal(D.raw);
  const main = $("#sc-main");
  if (sub === "calendar") SCH.mode === "month" ? renderMonth(main, from) : renderGrid(main, SCH.mode === "day" ? [SCH.date] : weekDays(from));
  else if (sub === "timeline") renderTimeline(main, from, SCH.tlDays);
  else renderList(main, from, to);
  if ($("#sc-panel")) renderPanel($("#sc-panel"));
}
function calTitle() {
  if (SCH.mode === "day") return fmtDay(SCH.date, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  if (SCH.mode === "week") { const f = weekStart(SCH.date), l = addDaysISO(f, 6); return `${fmtDay(f, { month: "short", day: "numeric" })} – ${fmtDay(l, { month: "short", day: "numeric", year: "numeric" })}`; }
  return parseDT(SCH.date).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}
function weekDays(from) {
  const all = Array.from({ length: 7 }, (_, i) => addDaysISO(from, i));
  const open = all.filter((d) => SCH.S.days.includes(parseDT(d).getDay()));
  // a closed day that already has bookings still shows
  return all.filter((d) => open.includes(d) || SCH.data.appts.some((a) => a.start?.startsWith(d) && a.status !== "cancelled"));
}
const visibleAppts = (dayIso) => SCH.data.appts.filter((a) => a.start?.startsWith(dayIso) && (SCH.showCancelled || a.status !== "cancelled"));

/* overlapping appointments sit side by side */
function layoutDay(list) {
  const items = list.map((a) => ({ a, s: minOf(a.start), e: Math.max(minOf(a.start) + 10, a.end?.slice(0, 10) === a.start.slice(0, 10) ? minOf(a.end) : minOf(a.start) + (a.duration || 60)) }))
    .sort((x, y) => x.s - y.s || y.e - x.e);
  let group = [], groupEnd = -1;
  const flush = () => { const cols = Math.max(...group.map((g) => g.col)) + 1; group.forEach((g) => g.cols = cols); group = []; };
  for (const it of items) {
    if (it.s >= groupEnd && group.length) flush();
    const used = group.filter((g) => g.e > it.s).map((g) => g.col);
    it.col = 0; while (used.includes(it.col)) it.col++;
    group.push(it); groupEnd = Math.max(groupEnd, it.e);
  }
  if (group.length) flush();
  return items;
}
function apptBlockHtml(it, S, vertical = true) {
  const a = it.a, span = S.close - S.open;
  const s = Math.max(it.s, S.open), e = Math.min(it.e, S.close);
  const p0 = (s - S.open) / span * 100, p1 = Math.max(2.2, (e - s) / span * 100);
  const w = 100 / it.cols, pos = vertical ? `top:${p0}%;height:${p1}%;left:calc(${it.col * w}% + 2px);width:calc(${w}% - 4px)` : `left:${p0}%;width:${p1}%;top:${it.col * 34 + 4}px`;
  const short = it.e - it.s <= 30, soa = apptSoa(a), soaBad = soa && soa.status !== "ok";
  return `<div class="appt k-${a.kind} st-${a.status} ${short ? "short" : ""} ${soaBad ? "soa-bad" : ""}" style="${pos}" data-appt="${a.id}" tabindex="0" title="${h(`${a.name} · ${fmtT(a.start)}–${fmtT(apptEnd(a))} · ${typeLabel(a.kind)} · ${APPT_STATUS[a.status]}${soa ? ` · ${soa.text}` : ""}`)}">
    <b>${h(a.name)}</b><span>${fmtT(a.start)}${short ? "" : ` – ${fmtT(apptEnd(a))}`}${!short && a.room ? ` · ${h(a.room)}` : ""}</span>${!short && vertical ? `<em>${h(typeLabel(a.kind))}</em>` : ""}
    ${a.status === "completed" ? `<i class="ok" aria-label="Completed">✓</i>` : soaBad ? `<i class="soa-flag" aria-label="Scope of Appointment problem">SOA</i>` : ""}${vertical ? `<div class="rz" data-nodrag title="Drag to change length"></div>` : ""}</div>`;
}

/* ---------------- day / week time grid ---------------- */
function renderGrid(main, days) {
  const S = SCH.S, span = S.close - S.open, T = today(), hours = [];
  for (let m = Math.ceil(S.open / 60) * 60; m < S.close; m += 60) hours.push(m);
  const pxPerMin = 1.15;
  const now = new Date(), nowMin = now.getHours() * 60 + now.getMinutes();
  main.innerHTML = `<div class="tgrid ${days.length === 1 ? "one" : ""}" style="--cols:${days.length}">
    <div class="tg-head"><div></div>${days.map((d) => `<a href="#" data-day="${d}" class="${d === T ? "today" : ""} ${S.days.includes(parseDT(d).getDay()) ? "" : "closed"}"><span>${fmtDay(d, { weekday: "short" })}</span><b>${parseDT(d).getDate()}</b><em>${visibleAppts(d).filter((a) => a.status !== "cancelled").length || ""}</em></a>`).join("")}</div>
    <div class="tg-body" style="height:${Math.round(span * pxPerMin)}px">
      <div class="tg-hours">${hours.map((m) => `<span style="top:${(m - S.open) / span * 100}%">${fmtMin(m)}</span>`).join("")}</div>
      ${days.map((d) => `<div class="tg-col ${d === T ? "today" : ""}" data-drop="col" data-date="${d}" style="--slot:${S.slot / span * 100}%;--hour:${60 / span * 100}%;--off:${(Math.ceil(S.open / 60) * 60 - S.open) / span * 100}%">
        ${(SCH.data.busy || []).filter((b) => b.start.slice(0, 10) <= d && b.end.slice(0, 10) >= d).map((b) => {
          const s0 = b.start.slice(0, 10) < d ? S.open : minOf(b.start), e0 = b.end.slice(0, 10) > d ? S.close : minOf(b.end);
          const s1 = Math.max(s0, S.open), e1 = Math.min(e0, S.close); if (e1 <= s1) return "";
          return `<div class="obusy" style="top:${(s1 - S.open) / span * 100}%;height:${(e1 - s1) / span * 100}%" title="${h(`${b.name} · ${fmtT(b.start)}–${fmtT(b.end)} · from your Outlook calendar`)}"><span>${h(b.name)}</span></div>`; }).join("")}
        ${layoutDay(visibleAppts(d)).map((it) => apptBlockHtml(it, S)).join("")}
        ${d === T && nowMin > S.open && nowMin < S.close ? `<div class="now-line" style="top:${(nowMin - S.open) / span * 100}%"></div>` : ""}</div>`).join("")}
    </div></div>
    <label class="small muted chk-inline"><input type="checkbox" id="sc-cx" ${SCH.showCancelled ? "checked" : ""}> Show cancelled</label>`;
  $$("[data-day]", main).forEach((a) => a.onclick = (e) => { e.preventDefault(); SCH.date = a.dataset.day; SCH.mode = "day"; route(); });
  $("#sc-cx", main).onchange = (e) => { SCH.showCancelled = e.target.checked; route(); };
  wireAppts(main);
  // click on an empty slot: new appointment there
  $$(".tg-col", main).forEach((col) => col.addEventListener("click", (e) => {
    if (e.target !== col || clickQuiet()) return;
    const t = dropTargetAt(e.clientX, e.clientY); if (t) apptEditor({ date: t.date, time: hm(t.min) });
  }));
  // resize from the bottom edge
  $$(".appt .rz", main).forEach((rz) => rz.addEventListener("pointerdown", (e) => {
    e.stopPropagation(); e.preventDefault();
    const block = rz.closest(".appt"), a = SCH.data.appts.find((x) => x.id === +block.dataset.appt), col = block.parentElement;
    const r = col.getBoundingClientRect(), s = minOf(a.start);
    let dur = a.duration || 60;
    const mv = (ev) => {
      const m = S.open + (ev.clientY - r.top) / r.height * span;
      dur = Math.max(S.slot, Math.round((m - s) / S.slot) * S.slot);
      dur = Math.min(dur, S.close - s);
      block.style.height = dur / span * 100 + "%"; block.classList.add("resizing");
      $("span", block).textContent = `${fmtT(a.start)} – ${fmtMin(s + dur)}`;
    };
    const up = async () => {
      window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up);
      DND.quietUntil = Date.now() + 350;   // a resize isn't a click
      if (dur === (a.duration || 60)) return block.classList.remove("resizing");
      const before = { duration: a.duration, end: a.end };
      await api(`appointments/${a.id}`, { method: "PUT", body: { duration: dur, end: addMinDT(a.start, dur) } });
      await syncCaseAppt(a.case_id);
      schedToast(`<b>${h(a.name)}</b> now ${fmtDur(dur)}`, () => api(`appointments/${a.id}`, { method: "PUT", body: before }));
      route();
    };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
  }));
  // scroll so the current time (or opening time) is in view on first load
}
function wireAppts(root) {
  $$("[data-appt]", root).forEach((el) => {
    const a = SCH.data.appts.find((x) => x.id === +el.dataset.appt) || SCH.data.waiting.find((x) => x.id === +el.dataset.appt) || SCH.data.upcoming.find((x) => x.id === +el.dataset.appt);
    if (!a) return;
    makeDraggable(el, () => ({ type: "appt", appt: a, label: a.name, duration: a.duration, kind: a.kind }));
    el.addEventListener("click", () => { if (!clickQuiet()) apptDetails(a); });
    el.addEventListener("keydown", (e) => { if (e.key === "Enter") apptDetails(a); });
  });
}

/* ---------------- month grid ---------------- */
function renderMonth(main, from) {
  const T = today(), m = SCH.date.slice(0, 7);
  const days = Array.from({ length: 42 }, (_, i) => addDaysISO(from, i));
  main.innerHTML = `<div class="mgrid"><div class="mg-head">${days.slice(0, 7).map((d) => `<span>${fmtDay(d, { weekday: "short" })}</span>`).join("")}</div>
    <div class="mg-body">${days.map((d) => {
      const list = visibleAppts(d).filter((a) => a.status !== "cancelled" || SCH.showCancelled);
      return `<div class="mg-day ${d.slice(0, 7) !== m ? "other" : ""} ${d === T ? "today" : ""} ${SCH.S.days.includes(parseDT(d).getDay()) ? "" : "closed"}" data-drop="mday" data-date="${d}">
        <a href="#" class="mg-num" data-day="${d}">${parseDT(d).getDate()}</a>
        ${list.slice(0, 4).map((a) => `<div class="mchip k-${a.kind} st-${a.status} ${apptSoa(a) && apptSoa(a).status !== "ok" ? "soa-bad" : ""}" data-appt="${a.id}" title="${h(`${fmtT(a.start)} ${a.name} · ${typeLabel(a.kind)}`)}"><span>${fmtT(a.start).replace(/:00| /g, "").toLowerCase()}</span> ${h(a.name)}</div>`).join("")}
        ${list.length > 4 ? `<a href="#" class="mg-more" data-day="${d}">+${list.length - 4} more</a>` : ""}</div>`; }).join("")}</div></div>
    <p class="small muted">Drop a client on a day to pick a time. Drag an appointment to another day to keep its time.</p>`;
  $$("[data-day]", main).forEach((a) => a.onclick = (e) => { e.preventDefault(); SCH.date = a.dataset.day; SCH.mode = "day"; route(); });
  wireAppts(main);
}

/* ---------------- timeline ---------------- */
function renderTimeline(main, from, n) {
  const S = SCH.S, span = S.close - S.open, T = today();
  const days = Array.from({ length: n }, (_, i) => addDaysISO(from, i));
  const ticks = []; for (let m = Math.ceil(S.open / 60) * 60; m < S.close; m += 60) ticks.push(m);
  main.innerHTML = `<div class="tline">
    <div class="tl-axis"><div></div><div class="tl-ticks">${ticks.map((m) => `<span style="left:${(m - S.open) / span * 100}%">${fmtMin(m).replace(":00", "")}</span>`).join("")}</div></div>
    ${days.map((d) => {
      const items = layoutDay(visibleAppts(d)), lanes = Math.max(1, ...items.map((i) => i.cols));
      const booked = items.filter((i) => i.a.status !== "cancelled").reduce((s, i) => s + (i.e - i.s), 0);
      return `<div class="tl-row ${d === T ? "today" : ""} ${S.days.includes(parseDT(d).getDay()) ? "" : "closed"}">
        <a href="#" class="tl-day" data-day="${d}"><b>${fmtDay(d, { weekday: "short" })} ${parseDT(d).getDate()}</b><span>${items.length ? `${items.length} · ${fmtDur(booked)}` : "free"}</span></a>
        <div class="tl-track" data-drop="trow" data-date="${d}" style="height:${lanes * 34 + 8}px;--hour:${60 / span * 100}%;--off:${(Math.ceil(S.open / 60) * 60 - S.open) / span * 100}%">${items.map((it) => apptBlockHtml(it, S, false)).join("")}</div></div>`; }).join("")}
  </div>`;
  $$("[data-day]", main).forEach((a) => a.onclick = (e) => { e.preventDefault(); SCH.date = a.dataset.day; SCH.mode = "day"; location.hash = "#/schedule/calendar"; });
  $$(".tl-track", main).forEach((tr) => tr.addEventListener("click", (e) => { if (e.target !== tr || clickQuiet()) return; const t = dropTargetAt(e.clientX, e.clientY); if (t) apptEditor({ date: t.date, time: hm(t.min) }); }));
  wireAppts(main);
}

/* ---------------- list ---------------- */
function listRange() {
  const T = today();
  return { today: [T, addDaysISO(T, 1)], week: [weekStart(T), addDaysISO(weekStart(T), 7)], next30: [T, addDaysISO(T, 30)], past30: [addDaysISO(T, -30), addDaysISO(T, 1)],
    month: [monthStart(T), addMonthsISO(T, 1)], all: ["0000", "9999"] }[SCH.listRange] || [T, addDaysISO(T, 7)];
}
function renderList(main) {
  const D = SCH.data, q = SCH.listQ.toLowerCase();
  let rows = SCH.listRange === "waiting" ? D.waiting : D.appts;
  rows = rows.filter((a) => (!SCH.listStatus || a.status === SCH.listStatus) && (!q || `${a.name} ${a.notes || ""} ${typeLabel(a.kind)} ${a.room || ""}`.toLowerCase().includes(q)));
  const groups = {};
  rows.forEach((a) => (groups[a.start ? a.start.slice(0, 10) : "waiting"] ||= []).push(a));
  main.innerHTML = `<div class="row list-filters">
    <select id="ls-range">${[["today", "Today"], ["week", "This week"], ["next30", "Next 30 days"], ["past30", "Past 30 days"], ["month", "This month"], ["all", "Everything"], ["waiting", "To schedule"]].map(([k, t]) => `<option value="${k}" ${SCH.listRange === k ? "selected" : ""}>${t}</option>`).join("")}</select>
    <select id="ls-st"><option value="">Any status</option>${Object.entries(APPT_STATUS).filter(([k]) => k !== "waiting").map(([k, t]) => `<option value="${k}" ${SCH.listStatus === k ? "selected" : ""}>${t}</option>`).join("")}</select>
    <input id="ls-q" placeholder="Search client, type, notes..." value="${h(SCH.listQ)}"><span class="grow"></span><span class="small muted">${rows.length} appointment${rows.length === 1 ? "" : "s"}</span><button class="btn sm" id="ls-csv">Export CSV</button></div>
  ${rows.length ? Object.entries(groups).map(([d, list]) => `<div class="card list-day"><h3>${d === "waiting" ? "To schedule" : fmtDay(d, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}${d === today() ? ' <span class="pill active">Today</span>' : ""}</h3>
    <table class="tbl t-appt"><thead><tr><th>Time</th><th>Client / title</th><th>Type</th><th>Length</th><th>Where</th><th>SOA</th><th>Status</th></tr></thead><tbody>
    ${list.map((a) => `<tr class="click" data-open="${a.id}"><td><b>${a.start ? `${fmtT(a.start)}` : "—"}</b>${a.start ? `<span class="small muted"> – ${fmtT(apptEnd(a))}</span>` : ""}</td>
      <td>${a.client_id ? `<a href="#/clients/${a.client_id}" data-stop>${h(a.name)}</a>` : h(a.name)}${a.notes ? `<div class="small muted">${h(a.notes)}</div>` : ""}</td>
      <td><span class="kdot k-${a.kind}"></span>${h(typeLabel(a.kind))}</td><td>${fmtDur(a.duration || 60)}</td><td>${h(a.room || "")}</td><td>${soaTag(apptSoa(a))}</td>
      <td data-stop><select class="st-sel" data-st="${a.id}">${Object.entries(APPT_STATUS).map(([k, t]) => `<option value="${k}" ${a.status === k ? "selected" : ""} ${k === "waiting" && a.start ? "disabled" : ""}>${t}</option>`).join("")}</select></td></tr>`).join("")}
    </tbody></table></div>`).join("") : `<div class="card empty">No appointments here.</div>`}`;
  const reload = async () => { const [f, t] = SCH.listRange === "waiting" ? [today(), today()] : listRange(); SCH.data = await loadSchedule(f, t); renderList(main); };
  $("#ls-range", main).onchange = (e) => { SCH.listRange = e.target.value; reload(); };
  $("#ls-st", main).onchange = (e) => { SCH.listStatus = e.target.value; renderList(main); };
  let tm; $("#ls-q", main).oninput = (e) => { clearTimeout(tm); tm = setTimeout(() => { SCH.listQ = e.target.value; renderList(main); const i = $("#ls-q"); i.focus(); i.setSelectionRange(99, 99); }, 200); };
  $$("[data-stop]", main).forEach((x) => x.addEventListener("click", (e) => e.stopPropagation()));
  $$("tr[data-open]", main).forEach((r) => r.onclick = () => apptDetails([...D.appts, ...D.waiting].find((a) => a.id === +r.dataset.open)));
  $$("[data-st]", main).forEach((s) => s.onchange = async () => { const a = [...D.appts, ...D.waiting].find((x) => x.id === +s.dataset.st); await setStatus(a, s.value); await syncCaseAppt(a.case_id); reload(); });
  $("#ls-csv", main).onclick = () => downloadCsv(`appointments-${today()}.csv`, [["Date", "Start", "End", "Client / title", "Type", "Minutes", "Where", "Status", "Scope of Appointment", "Notes"],
    ...rows.map((a) => [a.start ? a.start.slice(0, 10) : "", a.start ? a.start.slice(11) : "", a.start ? apptEnd(a).slice(11) : "", a.name, typeLabel(a.kind), a.duration || 60, a.room || "", APPT_STATUS[a.status], apptSoa(a)?.text || "", a.notes || ""])]);
}

/* ---------------- client panel + "to schedule" list ---------------- */
function renderPanel(panel) {
  const D = SCH.data, q = SCH.panelQ.toLowerCase(), T = nowDT();
  const caseBy = {}; D.cases.filter(OPEN_CASE).forEach((c) => { if (c.client_id && !caseBy[c.client_id]) caseBy[c.client_id] = c; });
  const nextBy = {};
  D.upcoming.filter((a) => a.start >= T && !["cancelled", "no_show", "waiting"].includes(a.status)).forEach((a) => { if (!nextBy[a.client_id] || a.start < nextBy[a.client_id].start) nextBy[a.client_id] = a; });
  const waitIds = new Set(D.waiting.map((a) => a.client_id));
  const people = D.clients.filter((c) => c.kind !== "partner" && (!q || `${c.name} ${c.email || ""} ${c.phone || ""}`.toLowerCase().includes(q)))
    .sort((a, b) => (!!caseBy[b.id] - !!caseBy[a.id]) || a.name.localeCompare(b.name));
  const card = (c) => {
    const cs = caseBy[c.id], nx = nextBy[c.id], open = SCH.openPatient === c.id;
    return `<div class="pcard ${open ? "open" : ""}" data-pid="${c.id}">
      <div class="pc-main" data-drag-patient="${c.id}" title="Drag onto the calendar to book"><span class="grip" aria-hidden="true">⋮⋮</span>
        <div><b>${h(c.name)}</b><span>${nx ? `Next: ${fmtDay(nx.start)} ${fmtT(nx.start)}` : waitIds.has(c.id) ? "To schedule" : cs ? h(lab("kind", cs.kind)) + " · " + h(lab("status", cs.status)) : c.kind === "client" ? "Client" : "No upcoming appointment"}</span></div>
        <button class="btn sm ghost" data-nodrag data-toggle="${c.id}" aria-label="Show details">${open ? "▴" : "▾"}</button></div>
      ${open ? patientDetail(c, cs) : ""}</div>`;
  };
  panel.innerHTML = `<div class="sp-waiting" data-drop="waiting"><h3>To schedule <span class="muted">${D.waiting.length}</span></h3>
      ${D.waiting.length ? D.waiting.map((a) => `<div class="wchip k-${a.kind}" data-appt="${a.id}" title="Drag onto the calendar"><b>${h(a.name)}</b><span>${h(typeLabel(a.kind))} · ${fmtDur(a.duration || 60)}</span></div>`).join("") : ""}
      <p class="small muted drop-hint">New cases land here. Drag one onto the calendar to book it, or drag an appointment here to unschedule it.</p></div>
    <div class="sp-people"><h3>Clients</h3><input id="sp-q" placeholder="Find a client..." value="${h(SCH.panelQ)}">
      <div class="plist">${people.slice(0, 60).map(card).join("") || `<p class="small muted">No match.</p>`}</div>
      ${people.length > 60 ? `<p class="small muted">Showing 60 of ${people.length}. Search to narrow down.</p>` : ""}</div>`;
  $$("[data-drag-patient]", panel).forEach((el) => {
    const c = D.cBy[+el.dataset.dragPatient];
    makeDraggable(el, () => ({ type: "patient", clientId: c.id, caseId: caseBy[c.id]?.id, label: c.name }));
  });
  $$("[data-toggle]", panel).forEach((b) => b.onclick = (e) => { e.stopPropagation(); SCH.openPatient = SCH.openPatient === +b.dataset.toggle ? null : +b.dataset.toggle; renderPanel(panel); });
  $$(".pc-main", panel).forEach((el) => el.addEventListener("click", (e) => { if (e.target.closest("[data-toggle]")) return; const id = +el.closest("[data-pid]").dataset.pid; SCH.openPatient = SCH.openPatient === id ? null : id; renderPanel(panel); }));
  $$("[data-book]", panel).forEach((b) => b.onclick = () => { const c = D.cBy[+b.dataset.book]; apptEditor({ client_id: c.id, case_id: caseBy[c.id]?.id, date: SCH.date }); });
  $$("[data-wait]", panel).forEach((b) => b.onclick = async () => { const c = D.cBy[+b.dataset.wait]; await handleDrop({ type: "patient", clientId: c.id, caseId: caseBy[c.id]?.id, label: c.name }, { kind: "waiting" }); });
  let tm; $("#sp-q", panel).oninput = (e) => { clearTimeout(tm); tm = setTimeout(() => { SCH.panelQ = e.target.value; renderPanel(panel); const i = $("#sp-q"); i.focus(); i.setSelectionRange(99, 99); }, 150); };
  wireAppts(panel);
}
function patientDetail(c, cs) {
  const T = nowDT(), D = SCH.data;
  const up = D.upcoming.filter((a) => a.client_id === c.id && a.start >= T && a.status !== "cancelled").slice(0, 5);
  const w = D.waiting.filter((a) => a.client_id === c.id);
  const soa = cs && cs.soa_signed_at ? `<div class="small">SOA signed ${h(fmtDay(cs.soa_signed_at))}</div>` : cs && cs.kind !== "service" ? `<div class="small warn">No Scope of Appointment yet</div>` : "";
  return `<div class="pc-detail">
    ${c.phone || c.email ? `<div class="small muted">${h([c.phone, c.email].filter(Boolean).join(" · "))}</div>` : ""}
    ${cs ? `<div class="small">Case: <a href="#/cases/${cs.id}">${h(cs.title)}</a></div>${soa}` : ""}
    ${up.length || w.length ? `<div class="small muted" style="margin-top:6px">Upcoming (drag to move)</div>${w.concat(up).map((a) => `<div class="wchip sm k-${a.kind}" data-appt="${a.id}"><b>${a.start ? `${fmtDay(a.start)} ${fmtT(a.start)}` : "To schedule"}</b><span>${h(typeLabel(a.kind))}</span></div>`).join("")}` : `<div class="small muted" style="margin-top:6px">Nothing booked.</div>`}
    <div class="row" style="margin-top:8px"><button class="btn sm primary" data-book="${c.id}" data-nodrag>Book</button><button class="btn sm" data-wait="${c.id}" data-nodrag>Add to To schedule</button><a class="btn sm ghost" href="#/clients/${c.id}" data-nodrag>Record</a></div></div>`;
}

/* ---------------- appointment details / editor ---------------- */
async function setStatus(a, status) {
  const body = { status };
  if (status === "waiting") Object.assign(body, { start: "", end: "" });
  await api(`appointments/${a.id}`, { method: "PUT", body });
  toast(`${a.name}: ${APPT_STATUS[status]}`);
}
function apptDetails(a) {
  if (!a) return;
  const bg = document.createElement("div");
  bg.className = "modal-bg";
  const next = { scheduled: ["confirmed", "checked_in", "completed"], confirmed: ["checked_in", "completed"], checked_in: ["completed"], waiting: [], completed: [], no_show: ["scheduled"], cancelled: ["scheduled"] }[a.status] || [];
  const soa = apptSoa(a);
  bg.innerHTML = `<div class="modal" style="width:min(540px,100%)"><header><h2><span class="kdot k-${a.kind}"></span>${h(a.name)}</h2><button class="btn ghost" data-x>✕</button></header>
    <div class="body"><dl class="kv">
      <dt>When</dt><dd>${a.start ? `${fmtDay(a.start, { weekday: "long", month: "long", day: "numeric" })}, ${fmtT(a.start)} – ${fmtT(apptEnd(a))}` : "To schedule (no time yet)"} <span class="muted">· ${fmtDur(a.duration || 60)}</span></dd>
      <dt>Type</dt><dd>${h(typeLabel(a.kind))}</dd><dt>Status</dt><dd>${stPill(a.status)}</dd>
      ${a.room ? `<dt>Where</dt><dd>${h(a.room)}</dd>` : ""}${a.notes ? `<dt>Notes</dt><dd>${h(a.notes)}</dd>` : ""}
      ${a.client_id ? `<dt>Client</dt><dd><a href="#/clients/${a.client_id}" data-x>Open record</a>${a.case_id ? ` · <a href="#/cases/${a.case_id}" data-x>Case</a>` : ""}</dd>` : ""}
    </dl>
    ${soa ? `<div class="soa ${soa.status}">${h(soa.text)}</div>` : ""}
    <div class="row wrap" style="margin-top:12px">${next.map((s) => `<button class="btn sm ${s === "completed" ? "primary" : ""}" data-set="${s}">${{ confirmed: "Confirm", checked_in: "Mark arrived / started", completed: "Mark completed", scheduled: "Re-book (scheduled)" }[s]}</button>`).join("")}
      ${["scheduled", "confirmed"].includes(a.status) ? `<button class="btn sm" data-set="no_show">No-show</button><button class="btn sm" data-set="cancelled">Cancel</button>` : ""}</div>
    ${a.case_id && ["completed", "checked_in"].includes(a.status) ? `<div class="row wrap" style="margin-top:8px"><button class="btn sm" id="ap-log">Log this ${a.room && /phone|call/i.test(a.room) ? "call" : "meeting"}</button><a class="btn sm" href="#/cases/${a.case_id}" data-x>Open case</a></div>` : ""}
    ${soa && soa.status !== "ok" && a.case_id ? `<div class="row wrap" style="margin-top:8px"><a class="btn sm" href="#/cases/${a.case_id}" data-x>Record the SOA on the case</a></div>` : ""}
    </div><footer><button class="btn sm danger" id="ap-del">Delete</button>${a.start ? `<button class="btn sm ghost" id="ap-wait">Move to To schedule</button>` : ""}<span class="grow"></span><button class="btn" id="ap-edit">Edit</button></footer></div>`;
  document.body.appendChild(bg);
  const close = () => bg.remove();
  $$("[data-x]", bg).forEach((b) => b.addEventListener("click", close));
  bg.addEventListener("mousedown", (e) => { if (e.target === bg) close(); });
  $$("[data-set]", bg).forEach((b) => b.onclick = async () => { await setStatus(a, b.dataset.set); await syncCaseAppt(a.case_id); close(); route(); });
  $("#ap-edit", bg).onclick = () => { close(); apptEditor(a); };
  if ($("#ap-wait", bg)) $("#ap-wait", bg).onclick = async () => { close(); await handleDrop({ type: "appt", appt: a }, { kind: "waiting" }); };
  $("#ap-del", bg).onclick = async () => { if (!confirmBox("Delete this appointment? (Cancel keeps a record; delete doesn't.)")) return; await api(`appointments/${a.id}`, { method: "DELETE" }); await syncCaseAppt(a.case_id); close(); route(); };
  if ($("#ap-log", bg)) $("#ap-log", bg).onclick = () => { close(); apptDetails.logFor(a); };
}
apptDetails.logFor = (a) => {
  {
    const call = apptMode(a) === "phone";
    openModal({ title: `Log ${call ? "call" : "meeting"}`, values: { date: (a.start || today()).slice(0, 10), duration_min: String(a.duration || ""), direction: "outbound", recorded: "", disclaimer_read: "" },
      fields: [{ k: "date", label: "Date", type: "date" }, { k: "duration_min", label: "Minutes", type: "number" },
        { k: "recorded", label: "Recorded?", type: "select", opts: [["", "—"], ["yes", "Yes"], ["no", "No"]], hint: "Required for marketing & enrollment calls" },
        { k: "disclaimer_read", label: "TPMO disclaimer read?", type: "select", opts: [["", "—"], ["yes", "Yes"], ["no", "No"]] },
        { k: "summary", label: "Summary", type: "textarea", full: true, rows: 3 }, { k: "outcome", label: "Outcome", full: true }, { k: "next_steps", label: "Next steps", full: true }],
      onSave: async (v) => { await api("activities", { method: "POST", body: { ...v, case_id: a.case_id, kind: call ? "call" : "meeting", direction: call ? "outbound" : "" } }); toast("Logged on the case"); },
    });
  };
}
async function apptEditor(v0 = {}) {
  const S = SCH.S || schedSettings(await api("settings"));
  const editing = !!v0.id;
  const clients = (await api("clients?limit=5000")).sort((a, b) => a.name.localeCompare(b.name));
  const slots = []; for (let m = S.open; m < S.close; m += Math.min(S.slot, 15)) slots.push(m);
  const durs = [10, 15, 20, 30, 45, 60, 75, 90, 120, 150, 180, 240];
  const date0 = v0.start ? v0.start.slice(0, 10) : v0.date || today();
  let time0 = v0.start ? v0.start.slice(11, 16) : v0.time || "";
  const kind0 = v0.kind || "consultation";
  const fields = [
    { k: "kind", label: "Type", type: "select", opts: Object.entries(APPT_TYPES).map(([k, t]) => [k, t.label]) },
    { k: "client_id", label: "Client", type: "select", opts: [["", "— none (seminar / meeting / blocked time) —"], ...clients.map((c) => [String(c.id), c.name])] },
    { k: "case_id", label: "Case", type: "select", opts: [["", "None"]] },
    { k: "title", label: "Title", hint: "For seminars, meetings or blocked time" },
    { k: "date", label: "Date", type: "date" },
    { k: "time", label: "Start", type: "select", opts: [["", "Choose..."], ...slots.map((m) => [hm(m), fmtMin(m)])] },
    { k: "duration", label: "Length", type: "select", opts: durs.map((d) => [String(d), fmtDur(d)]) },
    { k: "room", label: "Where", type: "select", opts: [["", "—"], ...S.rooms.map((r) => [r, r])] },
    { k: "status", label: "Status", type: "select", opts: Object.entries(APPT_STATUS).map(([k, t]) => [k, t]) },
    { k: "notes", label: "Notes", type: "textarea", full: true, rows: 2 },
  ];
  const m = openModal({ title: editing ? "Edit appointment" : "New appointment", fields, saveLabel: editing ? "Save" : "Book",
    values: { kind: kind0, client_id: v0.client_id ? String(v0.client_id) : "", title: v0.title || "", date: date0, time: time0, duration: String(v0.duration || S.dur(kind0)),
      room: v0.room ?? (S.rooms[0] || ""), status: v0.status && !(v0.status === "waiting" && !editing) ? v0.status : "scheduled", notes: v0.notes || "" },
    extra: `<div class="full small" id="ap-clash" style="grid-column:1/-1"></div>`,
    onSave: async (v) => {
      if (!v.client_id && !APPT_TYPES[v.kind]?.noPatient) { toast("Choose a client (or pick Seminar / Meeting / Blocked time)"); throw new Error("x"); }
      const waiting = v.status === "waiting";
      if (!waiting && !v.time) { toast("Choose a start time (or set the status to To schedule)"); throw new Error("x"); }
      const start = waiting ? "" : `${v.date}T${v.time}`, dur = +v.duration;
      const body = { kind: v.kind, client_id: v.client_id || "", case_id: v.case_id || "", title: v.title, start, end: start ? addMinDT(start, dur) : "", duration: dur, room: v.room || "", status: v.status, notes: v.notes };
      if (editing) await api(`appointments/${v0.id}`, { method: "PUT", body }); else await api("appointments", { method: "POST", body });
      await syncCaseAppt(body.case_id);
      if (editing && v0.case_id && String(v0.case_id) !== String(body.case_id)) await syncCaseAppt(v0.case_id);
      toast(editing ? "Appointment saved" : "Appointment booked");
      if (start && (!editing || v0.fromWaiting)) SCH.date = v.date;
      route();
    } });
  const f = m.form;
  let cases = [];
  const loadCases = async () => {
    const cid = f.client_id.value; f.case_id.innerHTML = `<option value="">None</option>`; cases = [];
    if (cid) {
      cases = await api(`cases?client_id=${cid}`);
      f.case_id.innerHTML += cases.map((c) => `<option value="${c.id}">${h(c.title)}</option>`).join("");
      const want = v0.case_id || (cases.find(OPEN_CASE) || {}).id;
      if (want) f.case_id.value = String(want);
    }
    check();
  };
  const check = () => {
    const out = $("#ap-clash", m.bg); out.innerHTML = "";
    const cs = cases.find((c) => String(c.id) === f.case_id.value);
    if (!f.time.value || f.status.value === "waiting") return;
    const start = `${f.date.value}T${f.time.value}`;
    const c = conflicts({ id: v0.id, start, end: addMinDT(start, +f.duration.value), room: f.room?.value || "", kind: f.kind.value });
    const closed = !S.days.includes(parseDT(f.date.value).getDay());
    const soa = APPT_TYPES[f.kind.value]?.sales && f.client_id.value ? apptSoa({ kind: f.kind.value, start, status: f.status.value, case_id: cs ? cs.id : null }, cs ? { [cs.id]: cs } : {}) : null;
    out.innerHTML = (c.length ? `<span class="warn">Overlaps ${c.map((x) => `${h(x.name)} (${fmtT(x.start)})`).join(", ")}</span> ` : "") + (closed ? `<span class="warn">The office is normally closed that day.</span> ` : "") +
      (soa && soa.status !== "ok" ? `<div class="soa ${soa.status}" style="margin:6px 0 0">${h(soa.text)}</div>` : soa ? `<div class="soa ok" style="margin:6px 0 0">${h(soa.text)}</div>` : "");
  };
  f.kind.onchange = () => { if (!editing) f.duration.value = String(S.dur(f.kind.value)); check(); };
  f.client_id.onchange = loadCases;
  f.case_id.onchange = () => { const cs = cases.find((c) => String(c.id) === f.case_id.value); if (cs && !editing && KIND_FOR_CASE[cs.kind]) { f.kind.value = KIND_FOR_CASE[cs.kind]; f.duration.value = String(S.dur(f.kind.value)); } check(); };
  ["date", "time", "duration", "status"].forEach((k) => f[k].addEventListener("change", check));
  if (f.room) f.room.addEventListener("change", check);
  // a client dropped on a month day: suggest the first free slot
  if (!time0 && v0.date && (!editing || v0.fromWaiting)) {
    const dayAppts = [...(SCH.data?.appts || []), ...(SCH.data?.busy || [])].filter((a) => a.start?.slice(0, 10) <= v0.date && apptEnd(a).slice(0, 10) >= v0.date && !["cancelled", "no_show"].includes(a.status));
    const need = +f.duration.value;
    for (let mm = S.open; mm + need <= S.close; mm += S.slot) {
      const st = `${v0.date}T${hm(mm)}`, e = addMinDT(st, need);
      if (!dayAppts.some((a) => a.start < e && apptEnd(a) > st)) { f.time.value = hm(mm); break; }
    }
  }
  await loadCases();
}

/* ---------------- settings ---------------- */
function scheduleSettingsModal(s) {
  const S = schedSettings(s), durations = safeJson(s.sched_durations, {});
  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const m = openModal({ title: "Schedule settings", wide: true,
    values: { open: hm(S.open), close: hm(S.close), sched_slot: String(S.slot), sched_rooms: S.rooms.join(", "), ...Object.fromEntries(Object.keys(APPT_TYPES).map((k) => ["d_" + k, String(durations[k] || APPT_TYPES[k].dur)])) },
    fields: [
      { k: "open", label: "Opens", type: "time" }, { k: "close", label: "Closes", type: "time" },
      { k: "sched_slot", label: "Calendar slots", type: "select", opts: [["10", "10 minutes"], ["15", "15 minutes"], ["20", "20 minutes"], ["30", "30 minutes"], ["60", "1 hour"]] },
      { k: "sched_rooms", label: "Where appointments happen", hint: "Comma separated, e.g. Office, Phone, Video, Client's home" },
      ...Object.entries(APPT_TYPES).map(([k, t]) => ({ k: "d_" + k, label: `${t.label} (minutes)`, type: "number" })),
    ],
    extra: `<div class="full" style="grid-column:1/-1"><div class="small" style="margin-bottom:6px">Open days</div><div class="row wrap">${dayNames.map((n, i) => `<label class="chk-inline"><input type="checkbox" name="day" value="${i}" ${S.days.includes(i) ? "checked" : ""}> ${n}</label>`).join("")}</div></div>`,
    onSave: async (v) => {
      const days = $$("input[name=day]:checked", m.bg).map((x) => x.value).join(",");
      if (!days) { toast("Pick at least one open day"); throw new Error("x"); }
      if (!v.open || !v.close || v.close <= v.open) { toast("Closing time must be after opening time"); throw new Error("x"); }
      await api("settings", { method: "PUT", body: { sched_hours: `${v.open}-${v.close}`, sched_slot: v.sched_slot, sched_rooms: v.sched_rooms, sched_days: days,
        sched_durations: JSON.stringify(Object.fromEntries(Object.keys(APPT_TYPES).map((k) => [k, +v["d_" + k] || APPT_TYPES[k].dur]))) } });
      toast("Schedule settings saved"); route();
    } });
}

/* =====================================================================
   SUMMARIES: day, month, 3 months
   ===================================================================== */
async function scheduleSummaryView(span = "day", dateArg) {
  const T = today();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateArg || "") ? dateArg : (SCH.sumDate || T);
  SCH.sumDate = date;
  let from, to, label;
  if (span === "day") { from = date; to = addDaysISO(date, 1); label = fmtDay(date, { weekday: "long", month: "long", day: "numeric", year: "numeric" }); }
  else if (span === "month") { from = monthStart(date); to = addMonthsISO(date, 1); label = parseDT(from).toLocaleDateString(undefined, { month: "long", year: "numeric" }); }
  else { from = monthStart(date); to = addMonthsISO(date, 3); label = `${parseDT(from).toLocaleDateString(undefined, { month: "short", year: "numeric" })} – ${parseDT(addMonthsISO(date, 2)).toLocaleDateString(undefined, { month: "short", year: "numeric" })}`; }
  const [all, clients, settings, cases] = await Promise.all([api("appointments?limit=5000"), api("clients?limit=5000"), api("settings"), api("cases?limit=5000")]);
  const S = SCH.S = schedSettings(settings);
  const cBy = Object.fromEntries(clients.map((c) => [c.id, c]));
  const named = all.map((a) => ({ ...a, name: a.client_id ? (cBy[a.client_id]?.name || "Deleted client") : (a.title || typeLabel(a.kind)) }));
  const inRange = named.filter((a) => a.start && a.start >= from && a.start < to);
  const firstVisit = {};
  named.filter((a) => a.start && a.client_id && ACTIVE_ST.includes(a.status)).forEach((a) => { if (!firstVisit[a.client_id] || a.start < firstVisit[a.client_id]) firstVisit[a.client_id] = a.start; });
  const stats = summaryStats(inRange, from, to, S, firstVisit);
  view().innerHTML = `<div class="page-head"><div><h1>Schedule summary</h1><p>${label}</p></div>
    <div class="row no-print"><button class="btn" onclick="print()">Print</button><a class="btn" href="#/schedule/calendar">Calendar</a></div></div>
  <div class="sched-bar no-print">
    <div class="seg">${[["calendar", "Calendar"], ["timeline", "Timeline"], ["list", "List"], ["summary", "Summary"]].map(([k, t]) => `<a href="#/schedule/${k}" class="${k === "summary" ? "on" : ""}">${t}</a>`).join("")}</div>
    <div class="row nav-dates"><button class="btn sm" id="ss-today">Today</button><button class="btn sm ghost" id="ss-prev" aria-label="Previous">‹</button><button class="btn sm ghost" id="ss-next" aria-label="Next">›</button><input type="date" id="ss-date" value="${date}"></div>
    <div class="seg sm">${[["day", "Day"], ["month", "Month"], ["quarter", "3 months"]].map(([k, t]) => `<a href="#/schedule/summary/${k}/${date}" class="${span === k ? "on" : ""}">${t}</a>`).join("")}</div>
  </div>
  <div class="stats">
    <div class="stat"><b>${stats.booked}</b><span>Appointments${stats.cancelled + stats.noShow ? ` · ${stats.cancelled} cancelled, ${stats.noShow} no-show` : ""}</span></div>
    <div class="stat"><b>${fmtDur(stats.minutes)}</b><span>Booked time</span></div>
    <div class="stat"><b>${stats.util}%</b><span>Of open hours booked (${fmtDur(stats.openMin)})</span></div>
    <div class="stat"><b>${stats.patients}</b><span>Clients seen${stats.newPatients ? ` · ${stats.newPatients} first meetings` : ""}</span></div>
    <div class="stat ${stats.noShowRate >= 10 ? "alert" : ""}"><b>${stats.noShowRate}%</b><span>No-show / late-cancel rate</span></div>
  </div>
  <div id="ss-body"></div>`;
  const nav = (dir) => { const d = span === "day" ? addDaysISO(date, dir) : addMonthsISO(date, dir * (span === "month" ? 1 : 3)); location.hash = `#/schedule/summary/${span}/${d}`; };
  $("#ss-prev").onclick = () => nav(-1); $("#ss-next").onclick = () => nav(1);
  $("#ss-today").onclick = () => location.hash = `#/schedule/summary/${span}/${T}`;
  $("#ss-date").onchange = (e) => e.target.value && (location.hash = `#/schedule/summary/${span}/${e.target.value}`);
  const body = $("#ss-body");
  if (span === "day") await daySummary(body, date, inRange, S, cBy, cases, named, firstVisit);
  else periodSummary(body, span, from, to, inRange, S, stats, cases);
}
function summaryStats(list, from, to, S, firstVisit) {
  const live = list.filter((a) => ACTIVE_ST.includes(a.status));
  const minutes = live.reduce((s, a) => s + (a.duration || 60), 0);
  let openMin = 0;
  for (let d = from; d < to; d = addDaysISO(d, 1)) if (S.days.includes(parseDT(d).getDay())) openMin += S.close - S.open;
  const pts = new Set(live.filter((a) => a.client_id).map((a) => a.client_id));
  const newPatients = [...pts].filter((id) => firstVisit[id] >= from && firstVisit[id] < to).length;
  const cancelled = list.filter((a) => a.status === "cancelled").length, noShow = list.filter((a) => a.status === "no_show").length;
  const patientAppts = list.filter((a) => a.client_id && a.status !== "waiting");
  return { booked: live.length, minutes, openMin, util: openMin ? Math.round(100 * minutes / openMin) : 0, patients: pts.size, newPatients, cancelled, noShow,
    noShowRate: patientAppts.length ? Math.round(100 * noShow / patientAppts.length) : 0, live };
}
async function daySummary(body, date, list, S, cBy, cases, all, firstVisit) {
  const live = list.filter((a) => a.status !== "cancelled").sort((a, b) => a.start.localeCompare(b.start));
  const gone = list.filter((a) => a.status === "cancelled");
  // free gaps of 30+ minutes during open hours
  const gaps = [];
  if (S.days.includes(parseDT(date).getDay())) {
    let cur = S.open;
    for (const a of live.filter((x) => x.status !== "no_show")) { const s = minOf(a.start), e = s + (a.duration || 60); if (s - cur >= 30) gaps.push([cur, s]); cur = Math.max(cur, e); }
    if (S.close - cur >= 30) gaps.push([cur, S.close]);
  }
  const caseBy = Object.fromEntries(cases.map((c) => [c.id, c]));
  const visitNo = (a) => all.filter((x) => x.client_id === a.client_id && x.start && x.start <= a.start && ACTIVE_ST.includes(x.status)).length;
  const byType = {}; live.forEach((a) => byType[a.kind] = (byType[a.kind] || 0) + 1);
  body.innerHTML = `<div class="grid g2 day-sum">
    <div class="card span2"><h3>Agenda</h3>${live.length ? `<div class="agenda">${live.map((a) => {
      const c = cBy[a.client_id] || {}, cs = caseBy[a.case_id], soa = apptSoa(a, caseBy);
      const isNew = a.client_id && firstVisit[a.client_id] === a.start && c.kind === "prospect";
      return `<div class="ag-row k-${a.kind}"><div class="ag-time"><b>${fmtT(a.start)}</b><span>${fmtDur(a.duration || 60)}</span></div>
        <div class="ag-main"><div class="row"><b class="grow">${a.client_id ? `<a href="#/clients/${a.client_id}">${h(a.name)}</a>` : h(a.name)}</b>${isNew ? '<span class="pill new">First meeting</span>' : ""}${soaTag(soa)}${stPill(a.status)}</div>
          <div class="small muted">${h(typeLabel(a.kind))}${a.room ? ` · ${h(a.room)}` : ""}${a.client_id ? ` · contact ${visitNo(a)}` : ""}${c.phone ? ` · ${h(c.phone)}` : ""}</div>
          ${cs ? `<div class="small">Case: <a href="#/cases/${cs.id}">${h(cs.title)}</a> · ${h(lab("status", cs.status))}${cs.election_period ? ` · ${h(cs.election_period)}` : ""}</div>` : ""}
          ${c.medicaid && c.medicaid !== "No" ? `<div class="small muted">${h(c.medicaid)}</div>` : ""}${c.authorized_rep ? `<div class="small muted">Authorized rep: ${h(c.authorized_rep)}</div>` : ""}
          ${a.notes ? `<div class="small">${h(a.notes)}</div>` : ""}</div>
        <button class="btn sm no-print" data-open="${a.id}">Open</button></div>`; }).join("")}</div>` : `<div class="empty">Nothing booked${S.days.includes(parseDT(date).getDay()) ? "" : " (the office is closed this day)"}.</div>`}</div>
    <div class="card"><h3>Open times</h3>${gaps.length ? `<ul class="list">${gaps.map(([s, e]) => `<li><span class="grow">${fmtMin(s)} – ${fmtMin(e)}</span><span class="muted small">${fmtDur(e - s)}</span><button class="btn sm no-print" data-gap="${hm(s)}">Book</button></li>`).join("")}</ul>` : `<div class="empty small">${S.days.includes(parseDT(date).getDay()) ? "Fully booked." : "Closed."}</div>`}</div>
    <div class="card"><h3>By type</h3>${Object.keys(byType).length ? typeBars(byType) : `<div class="empty small">—</div>`}
      ${gone.length ? `<h3 style="margin-top:14px">Cancelled</h3><ul class="list">${gone.map((a) => `<li><span class="grow">${h(a.name)}</span><span class="small muted">${fmtT(a.start)}</span></li>`).join("")}</ul>` : ""}</div>
  </div>`;
  $$("[data-open]", body).forEach((b) => b.onclick = () => { SCH.data = { appts: list, waiting: [], upcoming: [] }; apptDetails(list.find((a) => a.id === +b.dataset.open)); });
  $$("[data-gap]", body).forEach((b) => b.onclick = () => apptEditor({ date, time: b.dataset.gap }));
}
function typeBars(byType) {
  const max = Math.max(...Object.values(byType)), total = Object.values(byType).reduce((s, x) => s + x, 0);
  return `<div class="catbars">${Object.entries(byType).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<div class="catbar"><span><span class="kdot k-${k}"></span>${h(typeLabel(k))}</span><div class="bar"><i class="k-${k}" style="width:${100 * n / max}%"></i></div><b>${n}</b><em>${Math.round(100 * n / total)}%</em></div>`).join("")}</div>`;
}
function periodSummary(body, span, from, to, list, S, st, cases = []) {
  const live = st.live;
  const byType = {}; live.forEach((a) => byType[a.kind] = (byType[a.kind] || 0) + 1);
  const byStatus = {}; list.forEach((a) => byStatus[a.status] = (byStatus[a.status] || 0) + 1);
  // per day counts (month heatmap) / per week (3 months)
  const perDay = {}; live.forEach((a) => { const d = a.start.slice(0, 10); perDay[d] = (perDay[d] || 0) + 1; });
  const maxDay = Math.max(1, ...Object.values(perDay));
  const wd = [0, 0, 0, 0, 0, 0, 0]; live.forEach((a) => wd[(parseDT(a.start).getDay() + 6) % 7]++);
  const hours = {}; live.forEach((a) => { const hh = +a.start.slice(11, 13); hours[hh] = (hours[hh] || 0) + 1; });
  const topPts = Object.entries(live.filter((a) => a.client_id).reduce((m, a) => { m[a.name] = (m[a.name] || 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const heat = (n) => n ? Math.min(5, Math.ceil(5 * n / maxDay)) : 0;
  const monthGrid = (ms) => {
    const start = weekStart(ms), me = addMonthsISO(ms, 1);
    const cells = []; for (let d = start; d < me || cells.length % 7; d = addDaysISO(d, 1)) cells.push(d);
    return `<div class="heat"><div class="heat-head">${["M", "T", "W", "T", "F", "S", "S"].map((x) => `<span>${x}</span>`).join("")}</div><div class="heat-grid">${cells.map((d) => d < ms || d >= me ? `<span class="hc out"></span>` :
      `<a class="hc h${heat(perDay[d] || 0)} ${S.days.includes(parseDT(d).getDay()) ? "" : "closed"} ${d === today() ? "today" : ""}" href="#/schedule/summary/day/${d}" data-tip="<b>${fmtDay(d)}</b><br>${perDay[d] || 0} appointment${perDay[d] === 1 ? "" : "s"}"><span>${parseDT(d).getDate()}</span></a>`).join("")}</div></div>`;
  };
  const legend = `<div class="heat-legend small"><span>Fewer</span>${[0, 1, 2, 3, 4, 5].map((i) => `<i class="hc h${i}"></i>`).join("")}<span>More (busiest day: ${maxDay})</span></div>`;
  let main = "";
  if (span === "month") main = `<div class="card"><h3>Appointments per day</h3>${monthGrid(from)}${legend}</div>`;
  else {
    // weeks across the 3 months
    const weeks = []; for (let w = weekStart(from); w < to; w = addDaysISO(w, 7)) weeks.push(w);
    const wk = weeks.map((w) => { const e = addDaysISO(w, 7); const l = list.filter((a) => a.start >= w && a.start < e && a.start >= from && a.start < to);
      return { w, done: l.filter((a) => a.status === "completed").length, booked: l.filter((a) => ["scheduled", "confirmed", "checked_in"].includes(a.status)).length, lost: l.filter((a) => ["cancelled", "no_show"].includes(a.status)).length }; });
    const wmax = Math.max(1, ...wk.map((x) => x.done + x.booked + x.lost));
    const months = [0, 1, 2].map((i) => { const ms = addMonthsISO(from, i), me = addMonthsISO(from, i + 1); const l = list.filter((a) => a.start >= ms && a.start < me);
      const s = summaryStats(l, ms, me, S, {}); return { ms, ...s }; });
    main = `<div class="card"><h3>Appointments per week</h3>
      <div class="wbars">${wk.map((x) => `<a class="wbar" href="#/schedule/summary/day/${x.w}" data-tip="<b>Week of ${fmtDay(x.w, { month: "short", day: "numeric" })}</b><br>Completed ${x.done}<br>Booked ${x.booked}<br>Cancelled / no-show ${x.lost}">
        <div class="wb-stack" style="height:${100 * (x.done + x.booked + x.lost) / wmax}%"><i class="wb-lost" style="flex:${x.lost}"></i><i class="wb-booked" style="flex:${x.booked}"></i><i class="wb-done" style="flex:${x.done}"></i></div>
        <span>${fmtDay(x.w, { month: "numeric", day: "numeric" })}</span></a>`).join("")}</div>
      <div class="mc-legend small"><span><i class="wb-done"></i>Completed</span><span><i class="wb-booked"></i>Booked</span><span><i class="wb-lost"></i>Cancelled / no-show</span></div></div>
    <div class="card"><h3>Month by month</h3><table class="tbl"><thead><tr><th>Month</th><th class="num">Appointments</th><th class="num">Booked time</th><th class="num">Utilisation</th><th class="num">Clients</th><th class="num">Cancelled</th><th class="num">No-shows</th></tr></thead><tbody>
      ${months.map((m) => `<tr class="click" data-month="${m.ms}"><td><b>${parseDT(m.ms).toLocaleDateString(undefined, { month: "long", year: "numeric" })}</b></td><td class="num">${m.booked}</td><td class="num">${fmtDur(m.minutes)}</td><td class="num">${m.util}%</td><td class="num">${m.patients}</td><td class="num">${m.cancelled}</td><td class="num">${m.noShow}</td></tr>`).join("")}</tbody></table></div>
    <div class="grid g3">${[0, 1, 2].map((i) => `<div class="card"><h3>${parseDT(addMonthsISO(from, i)).toLocaleDateString(undefined, { month: "long" })}</h3>${monthGrid(addMonthsISO(from, i))}</div>`).join("")}</div>${legend}`;
  }
  const wdMax = Math.max(1, ...wd), hrs = Object.keys(hours).map(Number).sort((a, b) => a - b), hMax = Math.max(1, ...Object.values(hours));
  body.innerHTML = `${main}
  <div class="grid g2">
    <div class="card"><h3>By type</h3>${live.length ? typeBars(byType) : `<div class="empty small">No appointments.</div>`}</div>
    <div class="card"><h3>By status</h3>${list.length ? `<div class="catbars">${Object.entries(byStatus).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<div class="catbar"><span>${stPill(k)}</span><div class="bar"><i style="width:${100 * n / Math.max(...Object.values(byStatus))}%"></i></div><b>${n}</b><em>${Math.round(100 * n / list.length)}%</em></div>`).join("")}</div>` : `<div class="empty small">—</div>`}</div>
    <div class="card"><h3>Busiest days of the week</h3><div class="vbars">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d, i) => `<div class="vbar" data-tip="${d}: ${wd[i]}"><div style="height:${100 * wd[i] / wdMax}%"></div><b>${wd[i] || ""}</b><span>${d}</span></div>`).join("")}</div></div>
    <div class="card"><h3>Busiest times</h3>${hrs.length ? `<div class="vbars">${hrs.map((hh) => `<div class="vbar" data-tip="${fmtMin(hh * 60)}: ${hours[hh]}"><div style="height:${100 * hours[hh] / hMax}%"></div><b>${hours[hh]}</b><span>${fmtMin(hh * 60).replace(":00", "")}</span></div>`).join("")}</div>` : `<div class="empty small">—</div>`}</div>
    <div class="card"><h3>Most appointments</h3>${topPts.length ? `<ul class="list">${topPts.map(([n, c]) => `<li><span class="grow">${h(n)}</span><b>${c}</b></li>`).join("")}</ul>` : `<div class="empty small">—</div>`}</div>
    <div class="card"><h3>Capacity</h3><dl class="kv"><dt>Open hours</dt><dd>${fmtDur(st.openMin)}</dd><dt>Booked</dt><dd>${fmtDur(st.minutes)} (${st.util}%)</dd><dt>Still free</dt><dd>${fmtDur(Math.max(0, st.openMin - st.minutes))}</dd>
      <dt>Average per open day</dt><dd>${(st.booked / Math.max(1, st.openMin / (S.close - S.open))).toFixed(1)} appointments</dd></dl></div>
  </div>`;
  $$("tr[data-month]", body).forEach((r) => r.onclick = () => location.hash = `#/schedule/summary/month/${r.dataset.month}`);
}

/* ---------------- dashboard + client record helpers ---------------- */
async function todayScheduleCard(el) {
  const T = today();
  const [list, clients, cases] = await Promise.all([api(`appointments?from=${T}&to=${addDaysISO(T, 1)}`), api("clients?limit=5000"), api("cases?limit=5000")]);
  const cBy = Object.fromEntries(clients.map((c) => [c.id, c])), caseBy = Object.fromEntries(cases.map((c) => [c.id, c]));
  const live = list.filter((a) => !["cancelled", "waiting"].includes(a.status));
  el.innerHTML = `<div class="card"><h3>Today's schedule <a class="small" href="#/schedule/calendar">Calendar →</a></h3>
    ${live.length ? `<ul class="list">${live.map((a) => `<li><b style="min-width:72px">${fmtT(a.start)}</b><span class="kdot k-${a.kind}"></span><a class="grow" href="#/schedule/summary/day/${T}">${h(a.client_id ? cBy[a.client_id]?.name || "" : a.title || typeLabel(a.kind))}</a>${soaTag(apptSoa(a, caseBy))}${stPill(a.status)}</li>`).join("")}</ul>` : `<div class="empty small">Nothing booked today.</div>`}</div>`;
}
async function clientScheduleCard(cid, el) {
  const [list, cases] = await Promise.all([api(`appointments?client_id=${cid}&limit=5000`), api(`cases?client_id=${cid}`)]);
  const caseBy = Object.fromEntries(cases.map((c) => [c.id, c]));
  const T = nowDT();
  const up = list.filter((a) => (a.start >= T || a.status === "waiting") && !["cancelled"].includes(a.status)).slice(0, 5);
  const past = list.filter((a) => a.start && a.start < T).sort((a, b) => b.start.localeCompare(a.start));
  const done = past.filter((a) => a.status === "completed").length, ns = past.filter((a) => a.status === "no_show").length;
  el.innerHTML = `<div class="card"><div class="row"><h3 class="grow" style="margin:0">Appointments</h3><button class="btn sm primary" id="cs-book">Book</button></div>
    ${up.length ? `<ul class="list">${up.map((a) => `<li><span class="kdot k-${a.kind}"></span><span class="grow">${a.start ? `${fmtDay(a.start)} · ${fmtT(a.start)}` : "To schedule"}</span><span class="small muted">${h(typeLabel(a.kind))}</span>${soaTag(apptSoa(a, caseBy))}${stPill(a.status)}</li>`).join("")}</ul>` : `<div class="empty small">No upcoming appointments.</div>`}
    <p class="small muted" style="margin-bottom:0">${done} completed appointment${done === 1 ? "" : "s"}${past[0] ? ` · last ${fmtDay(past[0].start)}` : ""}${ns ? ` · ${ns} no-show${ns === 1 ? "" : "s"}` : ""}</p></div>`;
  $("#cs-book", el).onclick = () => {
    const cs = cases.find(OPEN_CASE);
    apptEditor({ client_id: cid, case_id: cs ? cs.id : "", kind: cs ? KIND_FOR_CASE[cs.kind] || "consultation" : past.length ? "follow_up" : "consultation" });
  };
}
async function caseScheduleCard(c, el) {
  const list = await api(`appointments?case_id=${c.id}&limit=500`);
  const T = nowDT();
  const up = list.filter((a) => (a.start >= T || a.status === "waiting") && a.status !== "cancelled").sort((a, b) => (a.start || "0").localeCompare(b.start || "0"));
  const past = list.filter((a) => a.start && a.start < T).sort((a, b) => b.start.localeCompare(a.start)).slice(0, 3);
  const caseBy = { [c.id]: c };
  const row = (a) => `<li data-ap="${a.id}" class="click"><span class="kdot k-${a.kind}"></span><span class="grow">${a.start ? `${fmtDay(a.start)} · ${fmtT(a.start)}` : "To schedule"}</span><span class="small muted">${h(typeLabel(a.kind))}${a.room ? ` · ${h(a.room)}` : ""}</span>${soaTag(apptSoa(a, caseBy))}${stPill(a.status)}</li>`;
  el.innerHTML = `${up.length ? `<ul class="list">${up.map(row).join("")}</ul>` : `<div class="muted">No appointment booked.</div>`}
    ${past.length ? `<div class="small muted" style="margin-top:8px">Earlier</div><ul class="list">${past.map(row).join("")}</ul>` : ""}`;
  const all = [...up, ...past].map((a) => ({ ...a, name: c.client_name || c.title }));
  $$("[data-ap]", el).forEach((li) => li.onclick = () => { SCH.data = SCH.data || { appts: [], waiting: [], upcoming: [], caseBy }; SCH.data.caseBy = { ...(SCH.data.caseBy || {}), ...caseBy }; apptDetails(all.find((a) => a.id === +li.dataset.ap)); });
}

/* small tooltips for the summary charts (data-tip) */
(() => {
  let tip = null;
  document.addEventListener("pointerover", (e) => {
    const t = e.target.closest && e.target.closest("[data-tip]");
    if (!t) { tip && tip.classList.remove("show"); return; }
    if (!tip) { tip = document.createElement("div"); tip.className = "tip"; document.body.appendChild(tip); }
    tip.innerHTML = t.dataset.tip; tip.classList.add("show");
  });
  document.addEventListener("pointermove", (e) => { if (tip && tip.classList.contains("show")) tip.style.transform = `translate(${Math.min(e.clientX + 14, innerWidth - 270)}px, ${e.clientY + 14}px)`; });
})();

/* ---------------- today's clients: the day's appointments with what you need for each (from MeridianDesk's "Today's patients") ---------------- */
const TODAYV = { date: null };
async function todayClientsView(dateArg) {
  const T = today();
  const date = TODAYV.date = dateArg && /^\d{4}-\d{2}-\d{2}$/.test(dateArg) ? dateArg : T;
  const [list, clients, cases, settings] = await Promise.all([api(`appointments?from=${date}&to=${addDaysISO(date, 1)}&limit=1000`), api("clients?limit=5000"),
    api("cases?limit=5000"), api("settings")]);
  SCH.S = SCH.S || schedSettings(settings);
  const cBy = Object.fromEntries(clients.map((c) => [c.id, c])), caseBy = Object.fromEntries(cases.map((c) => [c.id, c]));
  const openCase = (cid) => cases.filter((c) => c.client_id === cid && OPEN_CASE(c)).sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""))[0];
  const appts = list.filter((a) => a.start && !["cancelled", "waiting"].includes(a.status)).sort((a, b) => a.start.localeCompare(b.start));
  // compliance flags from each client's intake forms and record (permission to contact, POA, dementia, interpreter...)
  const flagsBy = {};
  await Promise.all([...new Set(appts.filter((a) => a.client_id).map((a) => a.client_id))].map(async (cid) => {
    const its = await api(`intakes?client_id=${cid}`).catch(() => []);
    const c = cBy[cid] || {};
    const ans = Object.assign({}, ...its.map((it) => safeJson(it.data, {})));
    const facts = { ...ans, dob: c.dob || ans.dob, medicaid: c.medicaid || ans.medicaid, mbi: c.mbi || ans.mbi, authorized_rep: c.authorized_rep || ans.authorized_rep,
      language: c.language || ans.language, contact_basis: ans.contact_basis || (c.ptc_date ? "ptc" : ""), soa_signature: "on case" };
    const kind = its[0]?.kind === "referral" && !c.ptc_date ? "referral" : "beneficiary";
    flagsBy[cid] = MEDICARE.flags(facts, { kind }).filter((f) => f.level === "warn" || /Authorized representative|Preferred language|ESRD|Medicaid|Extra Help/.test(f.text))
      .map((f) => f.text.split(/[.:]/)[0]);
    const ptc = MEDICARE.ptcStatus(c.ptc_date);
    if (c.kind === "prospect" && ["expired", "expiring"].includes(ptc.status)) flagsBy[cid].push(ptc.status === "expired" ? "Permission to contact expired" : "Permission to contact expiring");
  }));
  const now = nowDT(), isToday = date === T;
  const nextId = isToday ? (appts.find((a) => apptEnd(a) > now && !["completed", "no_show", "checked_in"].includes(a.status)) || {}).id : null;
  const done = appts.filter((a) => a.status === "completed").length, inMeeting = appts.filter((a) => a.status === "checked_in").length;
  const card = (a) => {
    const c = a.client_id ? cBy[a.client_id] || { name: "Deleted client" } : null;
    const cs = (a.case_id && caseBy[a.case_id]) || (a.client_id && openCase(a.client_id)), flags = (a.client_id && flagsBy[a.client_id]) || [];
    const soa = apptSoa(a, caseBy);
    const act = [];
    if (["scheduled", "confirmed"].includes(a.status)) act.push(`<button class="btn sm primary" data-tp-st="checked_in" data-id="${a.id}">Start</button>`);
    if (a.status === "checked_in") act.push(`<button class="btn sm primary" data-tp-st="completed" data-id="${a.id}">✓ Complete</button>`);
    if (cs) {
      act.push(`<a class="btn sm jade" href="#/cases/${cs.id}">Open case</a>`);
      act.push(`<button class="btn sm" data-tp-log="${a.id}">+ Log ${apptMode(a) === "phone" ? "call" : "meeting"}</button>`);
      if (can.licensed() && APPT_TYPES[a.kind]?.sales) act.push(`<a class="btn sm" href="#/cases/${cs.id}/recommend">Recommendation</a>`);
      if (soa && soa.status !== "ok") act.push(`<a class="btn sm" href="#/cases/${cs.id}">Record SOA</a>`);
    } else if (c) act.push(`<button class="btn sm" data-tp-new="${a.client_id}">Start a case</button>`);
    if (c) act.push(`<a class="btn sm ghost" href="#/clients/${a.client_id}">Client record</a>`);
    return `<div class="card tp-card st-${a.status} ${a.id === nextId ? "tp-next" : ""}">
      <div class="tp-time"><b>${fmtT(a.start)}</b><span>${fmtT(apptEnd(a))}</span>${a.id === nextId ? `<em>Next</em>` : ""}</div>
      <div class="tp-body">
        <div class="row">${c ? `<a class="tp-name" href="#/clients/${a.client_id}">${h(c.name)}</a>` : `<span class="tp-name">${h(a.title || typeLabel(a.kind))}</span>`}${stPill(a.status)}${soaTag(soa)}<span class="small muted"><span class="kdot k-${a.kind}"></span> ${h(typeLabel(a.kind))} · ${fmtDur(a.duration || 60)}${a.room ? ` · ${h(a.room)}` : ""}</span></div>
        ${c ? `<div class="tp-case">${cs ? `<a href="#/cases/${cs.id}"><b>${h(cs.title)}</b></a> ${pill("status", cs.status)}${cs.election_period ? ` <span class="pill">${h(cs.election_period)}</span>` : ""} <span class="small muted">${cs.last_activity ? `Last contact ${fmtDate(cs.last_activity)}` : "No calls logged yet"}</span>` : `<span class="muted">No open case for this client.</span>`}${c.phone ? ` <span class="small muted">· ${h(c.phone)}</span>` : ""}</div>` : ""}
        ${flags.length ? `<div class="tp-flags">${flags.map((f) => `<span class="pill urgent">⚠ ${h(f)}</span>`).join("")}</div>` : ""}
        ${a.notes ? `<div class="small muted">${h(a.notes)}</div>` : ""}
        <div class="row tp-act no-print">${act.join("")}</div>
      </div></div>`;
  };
  const people = appts.filter((a) => a.client_id).length;
  view().innerHTML = `<div class="page-head"><div><h1>Today's clients</h1><p>${fmtDay(date, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}${isToday ? "" : ` · <a href="#/today/${T}">Back to today</a>`}</p></div>
    <div class="row no-print"><button class="btn sm ghost" id="tp-prev" aria-label="Previous day">‹</button><button class="btn sm" id="tp-today">Today</button><button class="btn sm ghost" id="tp-next" aria-label="Next day">›</button><a class="btn" href="#/schedule/calendar">Schedule</a></div></div>
    ${appts.length ? `<p class="small muted">${people} client appointment${people === 1 ? "" : "s"}${appts.length > people ? ` and ${appts.length - people} other event${appts.length - people === 1 ? "" : "s"}` : ""}${done ? ` · ${done} done` : ""}${inMeeting ? ` · ${inMeeting} in progress` : ""}</p>
      <div class="tp-list">${appts.map(card).join("")}</div>` : `<div class="card"><div class="empty">Nothing booked ${isToday ? "today" : "on this day"}.</div></div>`}`;
  const go = (d) => { location.hash = `#/today/${d}`; };
  $("#tp-prev").onclick = () => go(addDaysISO(date, -1));
  $("#tp-next").onclick = () => go(addDaysISO(date, 1));
  $("#tp-today").onclick = () => go(T);
  $$("[data-tp-st]").forEach((b) => b.onclick = async () => { const a = list.find((x) => x.id === +b.dataset.id); await setStatus({ ...a, name: a.client_id ? cBy[a.client_id]?.name : a.title }, b.dataset.tpSt); await syncCaseAppt(a.case_id); route(); });
  $$("[data-tp-log]").forEach((b) => b.onclick = () => {
    const a = list.find((x) => x.id === +b.dataset.tpLog), cs = (a.case_id && caseBy[a.case_id]) || openCase(a.client_id);
    apptDetails.logFor({ ...a, case_id: cs.id });
  });
  $$("[data-tp-new]").forEach((b) => b.onclick = () => { const c = cBy[+b.dataset.tpNew]; newCase({ client_id: String(c.id), title: `${c.name} - `, kind: c.part_b_date ? "plan_change" : "new_to_medicare" }); });
}
