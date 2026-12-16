/* Argent Intake - sign-in, auto-lock, accounts, activity log and encrypted backups (same system as MeridianDesk).
   Logins are optional until the owner turns them on in Settings. Encrypted backups are made in the
   browser with the Web Crypto API (AES-256-GCM, key from your password with PBKDF2-SHA256), so the
   password never leaves this screen and the file can only be opened with it. */

const SEC = { enabled: false, user: null, lockMin: 10, users: [], demo: false, loginPromise: null, last: Date.now(), timer: null };
const ROLE_NAMES = { owner: "Owner / principal", agent: "Licensed agent", assistant: "Assistant (unlicensed)" };
const can = {
  owner: () => !SEC.enabled || SEC.user?.role === "owner",
  // recommending plans, taking applications and seeing commissions need a licensed agent
  licensed: () => !SEC.enabled || SEC.user?.role !== "assistant",
};

async function secStatus() {
  const r = await fetch("/api/auth/status");
  const s = await r.json().catch(() => ({}));
  Object.assign(SEC, { enabled: !!s.enabled, user: s.user || null, lockMin: s.lock_minutes ?? 10, users: s.users || [], demo: !!s.demo });
  return s;
}
async function secInit() {
  try { await secStatus(); } catch (e) { return; }
  if (SEC.enabled && !SEC.user) await showLogin();
  applyRole();
  if (!SEC.timer) {
    ["pointerdown", "keydown", "wheel", "touchstart"].forEach((ev) => window.addEventListener(ev, () => { SEC.last = Date.now(); }, { passive: true }));
    SEC.timer = setInterval(() => { if (SEC.enabled && SEC.user && SEC.lockMin > 0 && Date.now() - SEC.last > SEC.lockMin * 60000) lockNow(); }, 10000);
  }
}
function applyRole() {
  const role = SEC.enabled ? SEC.user?.role || "" : "";
  document.body.dataset.role = role;
  const show = (sel, ok) => $$(sel).forEach((el) => { el.hidden = !ok; });
  show('#nav a[data-r="commissions"]', can.licensed());
  const box = $("#side-user");
  if (box) box.innerHTML = SEC.enabled && SEC.user ? `<div class="su-name"><b>${h(SEC.user.name)}</b><span>${ROLE_NAMES[SEC.user.role] || ""}</span></div><button class="btn sm" id="lock-now" title="Lock the screen">Lock</button>` : "";
  if ($("#lock-now")) $("#lock-now").onclick = () => lockNow();
}
async function lockNow() {
  if (!SEC.user) return;
  const who = SEC.user;
  await fetch("/api/auth/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lock: true }) }).catch(() => {});
  SEC.user = null;
  $$(".modal-bg").forEach((m) => m.remove());
  view().innerHTML = "";                       // nothing from a client record stays on screen
  await showLogin(who.username || null, true);
  route();
}

/* the sign-in / lock screen */
function showLogin(preselect, locked) {
  if (SEC.loginPromise) return SEC.loginPromise;
  SEC.loginPromise = new Promise(async (resolve) => {
    try { await secStatus(); } catch (e) {}
    if (!SEC.enabled || SEC.user) { SEC.loginPromise = null; applyRole(); return resolve(); }
    const ov = document.createElement("div");
    ov.className = "lock-screen"; ov.setAttribute("role", "dialog"); ov.setAttribute("aria-label", "Sign in");
    const practice = $("#agency-name")?.textContent || "Argent Intake";
    let username = preselect || (SEC.users.length === 1 ? SEC.users[0].username : "");
    ov.innerHTML = `<div class="lock-card">
      <div class="lock-seal"><img src="/icon.svg" alt=""></div><h2>${h(practice)}</h2><p class="muted small" id="lk-sub">${locked ? "Locked. Sign in to continue." : "Sign in to continue."}</p>
      <div class="lock-users">${SEC.users.map((u) => `<button type="button" class="lock-user" data-u="${h(u.username)}"><span>${h(u.name.split(/\s+/).map((x) => x[0]).join("").slice(0, 2).toUpperCase())}</span>${h(u.name)}</button>`).join("")}</div>
      <form id="lk-form" autocomplete="off"><input id="lk-user" placeholder="User name" value="${h(username)}" autocapitalize="off" spellcheck="false">
        <input id="lk-pin" type="password" placeholder="PIN or password" autocomplete="current-password">
        <div class="keypad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, "⌫", 0, "→"].map((k) => `<button type="${k === "→" ? "submit" : "button"}" class="${k === "→" ? "go" : ""}" data-key="${k}" aria-label="${k === "⌫" ? "Delete" : k === "→" ? "Sign in" : k}">${k}</button>`).join("")}</div>
        <div class="lock-err" id="lk-err" role="alert"></div></form></div>`;
    document.body.appendChild(ov);
    document.body.classList.add("locked");
    const pin = $("#lk-pin", ov), user = $("#lk-user", ov), err = $("#lk-err", ov);
    const pick = (u) => { username = u; user.value = u; $$(".lock-user", ov).forEach((b) => b.classList.toggle("on", b.dataset.u === u)); pin.value = ""; pin.focus(); };
    $$(".lock-user", ov).forEach((b) => b.onclick = () => pick(b.dataset.u));
    if (username) pick(username); else user.focus();
    $$(".keypad [data-key]", ov).forEach((b) => b.addEventListener("click", (e) => {
      const k = b.dataset.key; if (k === "→") return;
      e.preventDefault();
      pin.value = k === "⌫" ? pin.value.slice(0, -1) : pin.value + k; pin.focus();
    }));
    $("#lk-form", ov).onsubmit = async (e) => {
      e.preventDefault(); err.textContent = "";
      const r = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: user.value.trim(), pin: pin.value }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { err.textContent = d.error || "Could not sign in"; pin.value = ""; ov.querySelector(".lock-card").classList.remove("shake"); void ov.offsetWidth; ov.querySelector(".lock-card").classList.add("shake"); return; }
      SEC.user = d.user; SEC.last = Date.now();
      ov.remove(); document.body.classList.remove("locked");
      SEC.loginPromise = null; applyRole(); resolve();
    };
  });
  return SEC.loginPromise;
}

/* ---------------- settings: logins & security ---------------- */
async function securitySettingsCard(el) {
  await secStatus().catch(() => {});
  if (SEC.demo) { el.innerHTML = `<div class="card"><h3>Logins &amp; security</h3><p class="small">Logins, roles, auto-lock and the activity log are part of the desktop app. The online demo has no accounts.</p></div>`; return; }
  if (!SEC.enabled) {
    el.innerHTML = `<div class="card"><h3>Logins &amp; security</h3>
      <p class="small">Logins are off: anyone at this computer can open Argent Intake, including Medicare numbers and health details. Turn them on to give each person their own PIN, lock the screen after a few idle minutes, keep plan recommendations, applications and commissions to licensed agents, and record who opened or changed each client record.</p>
      <div class="row"><button class="btn primary" id="sec-on">Turn on logins</button><a class="btn" href="#/settings/audit">Activity log</a></div></div>`;
    $("#sec-on", el).onclick = () => openModal({ title: "Turn on logins", saveLabel: "Create owner account",
      fields: [{ k: "name", label: "Your name", req: true }, { k: "username", label: "User name", req: true, hint: "Letters and numbers, e.g. jordan" },
        { k: "pin", label: "PIN or password", type: "password", req: true, hint: "4–12 digits, or a password of 6+ characters" }, { k: "pin2", label: "Repeat it", type: "password", req: true }],
      extra: `<p class="full small muted">You'll be the owner: you add the other people, choose their roles, and see the activity log. Keep your PIN safe; it can't be recovered, only reset by another owner.</p>`,
      onSave: async (v) => {
        if (v.pin !== v.pin2) { toast("The two PINs don't match"); throw new Error("x"); }
        const r = await fetch("/api/auth/setup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(v) });
        const d = await r.json(); if (!r.ok) { toast(d.error); throw new Error("x"); }
        toast("Logins are on"); await secInit(); route();
      } });
    return;
  }
  if (!can.owner()) {
    el.innerHTML = `<div class="card"><h3>Logins &amp; security</h3><p class="small">Signed in as <b>${h(SEC.user.name)}</b> (${ROLE_NAMES[SEC.user.role]}). The screen locks after ${SEC.lockMin ? `${SEC.lockMin} idle minutes` : "you press Lock"}.</p>
      <div class="row"><button class="btn" id="sec-pin">Change my PIN</button></div></div>`;
    $("#sec-pin", el).onclick = changePinModal; return;
  }
  const users = await api("users");
  el.innerHTML = `<div class="card"><div class="row"><h3 class="grow" style="margin:0">Logins &amp; security</h3><a class="btn sm" href="#/settings/audit">Activity log</a></div>
    <table class="tbl" style="margin-top:10px"><thead><tr><th>Name</th><th>User name</th><th>Role</th><th>NPN</th><th>Last sign-in</th><th></th></tr></thead><tbody>
    ${users.map((u) => `<tr class="${u.active ? "" : "muted"}"><td><b>${h(u.name)}</b>${u.id === SEC.user.id ? ' <span class="pill new">You</span>' : ""}</td><td>${h(u.username)}</td><td>${ROLE_NAMES[u.role]}${u.active ? "" : " · <i>inactive</i>"}</td><td class="small">${h(u.npn || "")}</td><td class="small">${u.last_login ? fmtDate(u.last_login) + " " + u.last_login.slice(11, 16) : "—"}</td><td><button class="btn sm ghost" data-eu="${u.id}">Edit</button></td></tr>`).join("")}</tbody></table>
    <div class="row" style="margin-top:10px"><button class="btn primary sm" id="sec-add">Add a person</button><button class="btn sm" id="sec-pin">Change my PIN</button>
      <label class="small row" style="gap:6px;margin-left:auto">Lock the screen after <select id="sec-lock">${[[2, "2 minutes"], [5, "5 minutes"], [10, "10 minutes"], [15, "15 minutes"], [30, "30 minutes"], [60, "1 hour"], [0, "Never (not recommended)"]].map(([v, t]) => `<option value="${v}" ${SEC.lockMin === v ? "selected" : ""}>${t}</option>`).join("")}</select> idle</label></div>
    <p class="small muted" style="margin-bottom:0"><b>Owner / principal</b>: everything, including people, the activity log, backups and commission rates. <b>Licensed agent</b>: everything else, including plan recommendations, applications and commissions. <b>Assistant (unlicensed)</b>: intake, schedule, client contact details and service requests, but not plan recommendations, applications or commissions, since unlicensed staff may not discuss plan specifics.</p></div>`;
  const roleOpts = Object.entries(ROLE_NAMES);
  $("#sec-add", el).onclick = () => openModal({ title: "Add a person", saveLabel: "Add",
    fields: [{ k: "name", label: "Name", req: true }, { k: "username", label: "User name", req: true }, { k: "role", label: "Role", type: "select", opts: roleOpts },
      { k: "npn", label: "NPN", hint: "National Producer Number (licensed agents)" },
      { k: "pin", label: "Starting PIN or password", type: "password", req: true, hint: "They can change it after signing in" }], values: { role: "agent" },
    onSave: async (v) => { await api("users", { method: "POST", body: v }); toast(`${v.name} added`); route(); } });
  $$("[data-eu]", el).forEach((b) => b.onclick = () => {
    const u = users.find((x) => x.id === +b.dataset.eu);
    openModal({ title: `Edit ${u.name}`, values: { ...u, active: String(u.active) },
      fields: [{ k: "name", label: "Name" }, { k: "role", label: "Role", type: "select", opts: roleOpts }, { k: "npn", label: "NPN" },
        { k: "active", label: "Status", type: "select", opts: [["1", "Active"], ["0", "Inactive (can't sign in)"]] },
        { k: "pin", label: "Reset PIN", type: "password", hint: "Leave empty to keep their PIN" }],
      onSave: async (v) => { if (!v.pin) delete v.pin; v.active = +v.active; await api(`users/${u.id}`, { method: "PUT", body: v }); toast("Saved"); route(); } });
  });
  $("#sec-pin", el).onclick = changePinModal;
  $("#sec-lock", el).onchange = async (e) => { await api("settings", { method: "PUT", body: { lock_minutes: e.target.value } }); SEC.lockMin = +e.target.value; toast("Saved"); };
}
function changePinModal() {
  openModal({ title: "Change my PIN", fields: [{ k: "current", label: "Current PIN", type: "password", req: true }, { k: "new", label: "New PIN or password", type: "password", req: true, hint: "4–12 digits, or 6+ characters" }, { k: "new2", label: "Repeat new PIN", type: "password", req: true }],
    onSave: async (v) => { if (v.new !== v.new2) { toast("The new PINs don't match"); throw new Error("x"); } await api("auth/pin", { method: "PUT", body: v }); toast("PIN changed"); } });
}

/* ---------------- activity log ---------------- */
const AUD = { user: "", action: "", q: "", from: "", to: "", limit: 300 };
const AUD_ACTIONS = { view: "Opened", create: "Created", update: "Changed", delete: "Deleted", convert: "Accepted intake", application: "Recorded application", login: "Signed in", login_failed: "Failed sign-in", logout: "Signed out", lock: "Locked",
  export: "Exported data", backup: "Backup", restore: "Restored backup", settings: "Settings", user_added: "Person added", user_changed: "Person changed", pin_changed: "Changed own PIN", logins_on: "Logins turned on" };
const AUD_TABLE = { clients: "client record", cases: "case", tasks: "task", activities: "call / note", intakes: "intake", policies: "plan", appointments: "appointment", recommendations: "recommendation", commissions: "commission", users: "account" };
async function auditView(parts) {
  if (SEC.enabled && !can.owner()) { view().innerHTML = `<div class="card">Only the agency owner can see the activity log.</div>`; return; }
  const clientId = parts[2] === "client" ? +parts[3] : null;
  const qs = new URLSearchParams({ limit: AUD.limit });
  if (clientId) qs.set("client_id", clientId);
  for (const k of ["action", "q", "from"]) if (AUD[k]) qs.set(k, AUD[k]);
  if (AUD.user) qs.set("user_id", AUD.user);
  if (AUD.to) qs.set("to", addDaysISO(AUD.to, 1));
  const [rowsA, users] = await Promise.all([api("audit?" + qs), SEC.enabled ? api("users").catch(() => []) : Promise.resolve([])]);
  const patient = clientId ? (await api(`clients/${clientId}`).catch(() => null)) : null;
  const link = (r) => {
    if (!r.record_id || r.action === "delete") return "";
    const href = { clients: `#/clients/${r.record_id}`, cases: `#/cases/${r.record_id}`, intakes: `#/intakes/${r.record_id}` }[r.tbl];
    return href ? ` <a href="${href}" class="small">open</a>` : "";
  };
  view().innerHTML = `<div class="page-head"><div><a class="small" href="#/settings">← Settings</a><h1>Activity log</h1>
      <p>${patient ? `Everything recorded for <b>${h(patient.name)}</b>.` : "Who opened or changed client records, sign-ins, exports and backups."}</p></div>
      <div class="row"><button class="btn" id="au-csv">Export CSV</button></div></div>
    <div class="row list-filters">${users.length ? `<select id="au-user"><option value="">Everyone</option>${users.map((u) => `<option value="${u.id}" ${AUD.user == u.id ? "selected" : ""}>${h(u.name)}</option>`).join("")}</select>` : ""}
      <select id="au-act"><option value="">Any action</option>${Object.entries(AUD_ACTIONS).map(([k, t]) => `<option value="${k}" ${AUD.action === k ? "selected" : ""}>${t}</option>`).join("")}</select>
      ${patient ? `<a class="btn sm" href="#/settings/audit">Show everyone's activity</a>` : `<input id="au-q" placeholder="Client or person..." value="${h(AUD.q)}">`}
      <label class="small">From <input type="date" id="au-from" value="${AUD.from}"></label><label class="small">to <input type="date" id="au-to" value="${AUD.to}"></label>
      <span class="grow"></span><span class="small muted">${rowsA.length}${rowsA.length >= AUD.limit ? "+" : ""} entries</span></div>
    ${rowsA.length ? `<div class="card"><table class="tbl t-audit"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Client</th><th>Details</th></tr></thead><tbody>
      ${rowsA.map((r) => `<tr class="${r.action === "login_failed" ? "warn-row" : ""}"><td class="small" style="white-space:nowrap">${fmtDate(r.at)} ${(r.at || "").slice(11, 16)}</td><td>${h(r.user_name || "")}</td>
        <td>${h(AUD_ACTIONS[r.action] || r.action)}${r.tbl ? ` <span class="muted">${h(AUD_TABLE[r.tbl] || r.tbl)}${r.record_id ? ` #${r.record_id}` : ""}</span>` : ""}${link(r)}</td>
        <td>${r.client_id ? `<a href="#/clients/${r.client_id}">${h(r.client_name || "#" + r.client_id)}</a>` : h(r.client_name || "")}</td><td class="small muted">${h(r.detail || "")}</td></tr>`).join("")}</tbody></table>
      ${rowsA.length >= AUD.limit ? `<div class="row" style="margin-top:10px"><button class="btn sm" id="au-more">Show more</button></div>` : ""}</div>` : `<div class="card empty">Nothing recorded${AUD.action || AUD.q || AUD.from ? " for these filters" : " yet"}.</div>`}
    <p class="small muted">The log records sign-ins, every change, and every time an individual client record, case, intake, plan or appointment is opened. Entries can't be edited or deleted from the app. Keep exports with your compliance records.</p>`;
  const set = (k, v) => { AUD[k] = v; AUD.limit = 300; route(); };
  $("#au-user") && ($("#au-user").onchange = (e) => set("user", e.target.value));
  $("#au-act").onchange = (e) => set("action", e.target.value);
  let tm; $("#au-q") && ($("#au-q").oninput = (e) => { clearTimeout(tm); tm = setTimeout(() => set("q", e.target.value), 350); });
  $("#au-from").onchange = (e) => set("from", e.target.value);
  $("#au-to").onchange = (e) => set("to", e.target.value);
  $("#au-more") && ($("#au-more").onclick = () => { AUD.limit += 1000; route(); });
  $("#au-csv").onclick = () => downloadCsv(`activity-log-${today()}.csv`, [["When", "Who", "Action", "Record type", "Record id", "Client", "Details"],
    ...rowsA.map((r) => [r.at, r.user_name, AUD_ACTIONS[r.action] || r.action, AUD_TABLE[r.tbl] || r.tbl || "", r.record_id || "", r.client_name || "", r.detail || ""])]);
}

/* ---------------- encrypted backups ---------------- */
const MDBK = new TextEncoder().encode("AIBK");
async function deriveKey(password, salt, rounds) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: rounds, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
function needCrypto() {
  if (window.crypto?.subtle) return true;
  toast("Encrypted backups need a secure connection. Open Argent Intake on the computer it runs on (http://127.0.0.1).");
  return false;
}
function encryptedBackupModal() {
  if (!needCrypto()) return;
  openModal({ title: "Download an encrypted backup", saveLabel: "Encrypt & download",
    fields: [{ k: "pw", label: "Backup password", type: "password", req: true, hint: "At least 10 characters. Write it down somewhere safe." }, { k: "pw2", label: "Repeat password", type: "password", req: true }],
    extra: `<p class="full small">The file holds all your Argent Intake data, including Medicare numbers and health details, locked with this password (AES-256). Put it on a USB drive or in cloud storage; without the password nobody can read it. <b>If you lose the password, the backup can't be opened, by anyone.</b></p>`,
    onSave: async (v) => {
      if (v.pw.length < 10) { toast("Use at least 10 characters"); throw new Error("x"); }
      if (v.pw !== v.pw2) { toast("The passwords don't match"); throw new Error("x"); }
      const r = await fetch("/api/backup/raw");
      if (!r.ok) { const d = await r.json().catch(() => ({})); toast(d.error || "Backup failed"); throw new Error("x"); }
      const db = new Uint8Array(await r.arrayBuffer());
      const meta = new TextEncoder().encode(JSON.stringify({ app: "Argent Intake", created: new Date().toISOString(), practice: $("#agency-name")?.textContent || "", bytes: db.length }));
      const plain = new Uint8Array(4 + meta.length + db.length);
      new DataView(plain.buffer).setUint32(0, meta.length); plain.set(meta, 4); plain.set(db, 4 + meta.length);
      const rounds = 600000, salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
      const head = new Uint8Array(4 + 1 + 4 + 16 + 12);
      head.set(MDBK, 0); head[4] = 1; new DataView(head.buffer).setUint32(5, rounds); head.set(salt, 9); head.set(iv, 25);
      const key = await deriveKey(v.pw, salt, rounds);
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: head }, key, plain));
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([head, ct], { type: "application/octet-stream" }));
      a.download = `Argent-Intake-backup-${today()}.aibackup`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast("Encrypted backup downloaded");
    } });
}
function restoreBackupModal() {
  if (!needCrypto()) return;
  const m = openModal({ title: "Restore from an encrypted backup", saveLabel: "Check backup",
    fields: [{ k: "pw", label: "Backup password", type: "password", req: true }],
    extra: `<label class="full">Backup file<input type="file" id="rb-file" accept=".aibackup,application/octet-stream"></label>
      <p class="full small warn">Restoring replaces everything currently in Argent Intake with the backup. A copy of the current data is saved in the backups folder first.</p>`,
    onSave: async (v) => {
      const f = $("#rb-file", m.bg).files[0];
      if (!f) { toast("Choose the backup file"); throw new Error("x"); }
      const buf = new Uint8Array(await f.arrayBuffer());
      const head = buf.slice(0, 37);
      if (buf.length < 60 || new TextDecoder().decode(head.slice(0, 4)) !== "AIBK") { toast("That isn't an Argent Intake encrypted backup"); throw new Error("x"); }
      const rounds = new DataView(head.buffer).getUint32(5), salt = head.slice(9, 25), iv = head.slice(25, 37);
      let plain;
      try { plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: head }, await deriveKey(v.pw, salt, rounds), buf.slice(37))); }
      catch (e) { toast("Wrong password, or the file is damaged"); throw new Error("x"); }
      const ml = new DataView(plain.buffer).getUint32(0), meta = JSON.parse(new TextDecoder().decode(plain.slice(4, 4 + ml))), db = plain.slice(4 + ml);
      const when = new Date(meta.created).toLocaleString();
      if (!confirmBox(`Backup from ${when}${meta.practice ? ` (${meta.practice})` : ""}.\n\nReplace ALL current Argent Intake data with this backup?`)) throw new Error("x");
      let bin = ""; for (let i = 0; i < db.length; i += 0x8000) bin += String.fromCharCode.apply(null, db.subarray(i, i + 0x8000));
      await api("restore", { method: "POST", body: { data: btoa(bin) } });
      toast("Backup restored");
      setTimeout(() => location.reload(), 800);
    } });
}
