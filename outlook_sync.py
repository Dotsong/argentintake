"""
Two-way sync between the Argent Intake schedule and an Outlook / Microsoft 365 calendar (Microsoft Graph).

How it works
  * Sign-in uses Microsoft's "device code" flow: Argent Intake shows a short code, you enter it at
    microsoft.com/devicelogin and approve. Works with work/school (Microsoft 365) and personal
    (Outlook.com) accounts. No password is ever typed into Argent Intake.
  * Needs an app registration (free, one time) with "Allow public client flows" turned on and the
    delegated permissions Calendars.ReadWrite and User.Read. Its Application (client) ID goes in Settings.
  * Every few minutes (and soon after you change an appointment):
      - appointments booked here are created / updated / removed in Outlook (titles can hide client names);
      - when one of those events is moved or deleted in Outlook, the appointment here follows;
      - your other Outlook events are copied in as read-only "busy" blocks so you don't double-book.
  * If the same appointment changed in both places since the last sync, the change made here wins.

Only the Python standard library is used. All times in the database are local wall-clock times
('YYYY-MM-DDTHH:MM'); Graph is spoken to in UTC.
"""
import datetime as dt
import json
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

LOGIN = os.environ.get("ARGENT_MS_LOGIN", "https://login.microsoftonline.com").rstrip("/")
GRAPH = os.environ.get("ARGENT_GRAPH", "https://graph.microsoft.com/v1.0").rstrip("/")
SCOPES = "offline_access User.Read Calendars.ReadWrite"
CATEGORY = "Argent Intake"
ACTIVE = ("scheduled", "confirmed", "checked_in", "completed", "no_show")
TYPE_LABEL = {"consultation": "Consultation", "plan_review": "Plan review", "enrollment": "Enrollment",
              "annual_review": "Annual review", "follow_up": "Follow-up call", "service": "Service call",
              "seminar": "Seminar", "meeting": "Meeting", "blocked": "Blocked"}


class SyncError(Exception):
    pass


# ---------------- small helpers ----------------
def _get(con, key, default=""):
    r = con.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return r[0] if r and r[0] is not None else default


def _set(con, key, value):
    if value is None:
        con.execute("DELETE FROM settings WHERE key=?", (key,))
    else:
        con.execute("INSERT OR REPLACE INTO settings VALUES (?,?)", (key, value if isinstance(value, str) else json.dumps(value)))


def _now():
    return dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def to_utc(local):
    """'YYYY-MM-DDTHH:MM' (this computer's local time) -> Graph dateTime in UTC."""
    d = dt.datetime.fromisoformat(local[:16]).astimezone(dt.timezone.utc)
    return d.strftime("%Y-%m-%dT%H:%M:%S")


def to_local(graph_dt):
    """Graph {'dateTime': ..., 'timeZone': 'UTC'} -> 'YYYY-MM-DDTHH:MM' local."""
    s = (graph_dt or {}).get("dateTime", "")[:19]
    d = dt.datetime.fromisoformat(s).replace(tzinfo=dt.timezone.utc).astimezone().replace(tzinfo=None)
    return d.strftime("%Y-%m-%dT%H:%M")


def http(method, url, data=None, token=None, form=False, headers=None):
    hdr = {"Accept": "application/json"}
    body = None
    if data is not None:
        if form:
            body = urllib.parse.urlencode(data).encode()
            hdr["Content-Type"] = "application/x-www-form-urlencoded"
        else:
            body = json.dumps(data).encode()
            hdr["Content-Type"] = "application/json"
    if token:
        hdr["Authorization"] = f"Bearer {token}"
    hdr.update(headers or {})
    req = urllib.request.Request(url, data=body, headers=hdr, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw)
        except ValueError:
            return e.code, {"error": raw.decode("utf-8", "replace")[:300]}
    except (urllib.error.URLError, OSError) as e:
        raise SyncError(f"Can't reach Microsoft ({getattr(e, 'reason', e)}). Check the internet connection.")


def _tenant(con):
    return (_get(con, "outlook_tenant") or "common").strip() or "common"


def _client_id(con):
    cid = (_get(con, "outlook_client_id") or "").strip()
    if not cid:
        raise SyncError("Enter the Application (client) ID from your app registration first.")
    return cid


# ---------------- sign-in (device code) ----------------
def start_sign_in(con):
    st, j = http("POST", f"{LOGIN}/{_tenant(con)}/oauth2/v2.0/devicecode",
                 {"client_id": _client_id(con), "scope": SCOPES}, form=True)
    if st != 200:
        raise SyncError(_ms_error(j))
    _set(con, "_outlook_device", {"device_code": j["device_code"], "interval": j.get("interval", 5),
                                  "expires": time.time() + int(j.get("expires_in", 900))})
    return {"user_code": j["user_code"], "verification_uri": j.get("verification_uri", "https://microsoft.com/devicelogin"),
            "message": j.get("message", ""), "interval": j.get("interval", 5), "expires_in": j.get("expires_in", 900)}


def poll_sign_in(con):
    dev = json.loads(_get(con, "_outlook_device") or "{}")
    if not dev:
        raise SyncError("Start the sign-in again.")
    if time.time() > dev["expires"]:
        _set(con, "_outlook_device", None)
        raise SyncError("The code expired. Start the sign-in again.")
    st, j = http("POST", f"{LOGIN}/{_tenant(con)}/oauth2/v2.0/token",
                 {"grant_type": "urn:ietf:params:oauth:grant-type:device_code", "client_id": _client_id(con),
                  "device_code": dev["device_code"]}, form=True)
    if st != 200:
        err = j.get("error", "")
        if err in ("authorization_pending", "slow_down"):
            return {"pending": True}
        _set(con, "_outlook_device", None)
        raise SyncError(_ms_error(j))
    _save_tokens(con, j)
    _set(con, "_outlook_device", None)
    st, me = http("GET", f"{GRAPH}/me?$select=displayName,mail,userPrincipalName", token=j["access_token"])
    acct = (me.get("mail") or me.get("userPrincipalName") or me.get("displayName") or "Microsoft account") if st == 200 else "Microsoft account"
    _set(con, "_outlook_account", acct)
    _set(con, "_outlook_error", None)
    return {"connected": True, "account": acct}


def _save_tokens(con, j):
    _set(con, "_outlook_token", {"access": j["access_token"], "refresh": j.get("refresh_token", ""),
                                 "expires": time.time() + int(j.get("expires_in", 3600)) - 120})


def _ms_error(j):
    d = j.get("error_description") or j.get("error", {})
    if isinstance(d, dict):
        d = d.get("message", "")
    d = str(d).split("\r\n")[0].split("Trace ID")[0].strip()
    hints = {"AADSTS7000218": " Turn on 'Allow public client flows' in the app registration (Authentication page).",
             "AADSTS700016": " Check the Application (client) ID and the account type.",
             "AADSTS50059": " Check the account type setting (work/school or personal)."}
    for code, hint in hints.items():
        if code in d:
            d += hint
    return d or "Microsoft sign-in failed."


def access_token(con):
    tok = json.loads(_get(con, "_outlook_token") or "{}")
    if not tok:
        raise SyncError("Outlook isn't connected.")
    if time.time() < tok.get("expires", 0):
        return tok["access"]
    st, j = http("POST", f"{LOGIN}/{_tenant(con)}/oauth2/v2.0/token",
                 {"grant_type": "refresh_token", "client_id": _client_id(con), "refresh_token": tok.get("refresh", ""),
                  "scope": SCOPES}, form=True)
    if st != 200:
        raise SyncError("Outlook sign-in has expired: " + _ms_error(j) + " Connect again in Settings.")
    if not j.get("refresh_token"):
        j["refresh_token"] = tok.get("refresh", "")
    _save_tokens(con, j)
    return j["access_token"]


def status(con):
    connected = bool(_get(con, "_outlook_token"))
    return {"connected": connected, "account": _get(con, "_outlook_account") if connected else "",
            "last_sync": _get(con, "_outlook_last_sync"), "last_result": json.loads(_get(con, "_outlook_last_result") or "{}"),
            "error": _get(con, "_outlook_error"), "client_id_set": bool(_get(con, "outlook_client_id").strip()),
            "busy_events": con.execute("SELECT COUNT(*) FROM outlook_events").fetchone()[0],
            "linked": con.execute("SELECT COUNT(*) FROM appointments WHERE outlook_id IS NOT NULL").fetchone()[0]}


def disconnect(con):
    for k in ("_outlook_token", "_outlook_account", "_outlook_device", "_outlook_error", "_outlook_last_sync", "_outlook_last_result"):
        _set(con, k, None)
    con.execute("UPDATE appointments SET outlook_id=NULL, outlook_synced=NULL, outlook_modified=NULL")
    con.execute("DELETE FROM outlook_events")
    con.execute("DELETE FROM outlook_deletes")
    return {"ok": True}


# ---------------- the sync itself ----------------
def _title(a, mode):
    kind = TYPE_LABEL.get(a["kind"], (a["kind"] or "Appointment").replace("_", " ").title())
    name = a.get("client_name") or ""
    if not name:
        return a.get("title") or kind
    if mode == "full":
        return f"{name} - {kind}"
    if mode == "type":
        return kind
    initials = ".".join(w[0].upper() for w in name.replace("-", " ").split() if w[:1].isalpha()) + "."
    return f"{initials} - {kind}"


def _event_body(a, mode):
    return {"subject": _title(a, mode),
            "start": {"dateTime": to_utc(a["start"]), "timeZone": "UTC"},
            "end": {"dateTime": to_utc(a["end"] or a["start"]), "timeZone": "UTC"},
            "location": {"displayName": a.get("room") or ""},
            "body": {"contentType": "text", "content": "Booked in Argent Intake. Client details are kept in Argent Intake."},
            "categories": [CATEGORY], "showAs": "busy"}


def sync(con):
    token = access_token(con)
    mode = _get(con, "outlook_titles") or "initials"
    days = max(14, min(365, int(_get(con, "outlook_days") or 90)))
    d0 = dt.date.today() - dt.timedelta(days=14)
    d1 = dt.date.today() + dt.timedelta(days=days)
    w0, w1 = d0.isoformat(), d1.isoformat()
    out = {"created": 0, "updated": 0, "removed": 0, "from_outlook": 0, "busy": 0, "conflicts": 0}
    now = _now()

    # 0. appointments deleted here that had an Outlook event
    for r in con.execute("SELECT outlook_id FROM outlook_deletes").fetchall():
        st, _ = http("DELETE", f"{GRAPH}/me/events/{r[0]}", token=token)
        if st in (204, 200, 404):
            con.execute("DELETE FROM outlook_deletes WHERE outlook_id=?", (r[0],))
            out["removed"] += st != 404

    # 1. read Outlook (window, UTC)
    events = {}
    url = (f"{GRAPH}/me/calendarView?startDateTime={to_utc(w0 + 'T00:00')}Z&endDateTime={to_utc(w1 + 'T00:00')}Z"
           "&$select=id,subject,start,end,showAs,isAllDay,isCancelled,lastModifiedDateTime,categories&$top=200")
    pages = 0
    while url and pages < 50:
        st, j = http("GET", url, token=token, headers={"Prefer": 'outlook.timezone="UTC"'})
        if st != 200:
            raise SyncError("Couldn't read the Outlook calendar: " + _ms_error(j))
        for e in j.get("value", []):
            events[e["id"]] = e
        url = j.get("@odata.nextLink")
        pages += 1

    def appts():
        return [dict(r) for r in con.execute(
            "SELECT a.*, cl.name AS client_name FROM appointments a LEFT JOIN clients cl ON cl.id=a.client_id")]

    def changed_here(a):
        if a.get("outlook_id") and not a.get("outlook_synced"):
            return True
        return bool(a.get("updated_at") and (not a.get("outlook_synced") or a["updated_at"] > a["outlook_synced"]))

    # 2. Outlook -> here, for events this app created
    for a in [x for x in appts() if x.get("outlook_id")]:
        e = events.get(a["outlook_id"])
        if e is None:
            if not (a.get("start") and w0 <= a["start"][:10] < w1):
                continue                      # outside the window: nothing to compare
            st, e = http("GET", f"{GRAPH}/me/events/{a['outlook_id']}?$select=id,start,end,isCancelled,lastModifiedDateTime",
                         token=token, headers={"Prefer": 'outlook.timezone="UTC"'})
            if st == 404:
                e = {"isCancelled": True}
            elif st != 200:
                continue
        if e.get("isCancelled"):
            if a["status"] in ("waiting", "cancelled"):
                continue
            if changed_here(a):              # changed here since: put it back in Outlook below
                con.execute("UPDATE appointments SET outlook_id=NULL WHERE id=?", (a["id"],))
                out["conflicts"] += 1
                continue
            con.execute("UPDATE appointments SET status='cancelled', outlook_id=NULL, outlook_modified=NULL, "
                        "outlook_synced=?, updated_at=?, notes=TRIM(COALESCE(notes,'') || char(10) || ?) WHERE id=?",
                        (now, now, f"Deleted in Outlook {now[:16]}", a["id"]))
            out["from_outlook"] += 1
            continue
        if e.get("lastModifiedDateTime") == a.get("outlook_modified"):
            continue
        if changed_here(a):
            out["conflicts"] += 1           # changed in both places: this app's version is pushed below
            continue
        s, en = to_local(e["start"]), to_local(e["end"])
        if (s, en) != (a.get("start"), a.get("end")):
            dur = int((dt.datetime.fromisoformat(en) - dt.datetime.fromisoformat(s)).total_seconds() // 60)
            con.execute("UPDATE appointments SET start=?, \"end\"=?, duration=?, updated_at=?, outlook_synced=?, outlook_modified=? WHERE id=?",
                        (s, en, max(5, dur), now, now, e.get("lastModifiedDateTime"), a["id"]))
            out["from_outlook"] += 1
        else:
            con.execute("UPDATE appointments SET outlook_modified=?, outlook_synced=? WHERE id=?",
                        (e.get("lastModifiedDateTime"), now, a["id"]))

    # 3. here -> Outlook
    linked_ids = {x["outlook_id"] for x in appts() if x.get("outlook_id")}
    # events this app made earlier but lost track of (e.g. after reconnecting): match them by time instead of duplicating
    orphans = {}
    for e in events.values():
        if CATEGORY in (e.get("categories") or []) and e["id"] not in linked_ids and not e.get("isCancelled"):
            orphans.setdefault((to_local(e["start"]), to_local(e["end"])), []).append(e)
    for a in appts():
        live = bool(a.get("start")) and a["status"] in ACTIVE and w0 <= a["start"][:10] < w1
        if live and not a.get("outlook_id") and orphans.get((a["start"], a.get("end") or a["start"])):
            e = orphans[(a["start"], a.get("end") or a["start"])].pop(0)
            con.execute("UPDATE appointments SET outlook_id=?, outlook_modified=?, outlook_synced=? WHERE id=?",
                        (e["id"], e.get("lastModifiedDateTime"), "", a["id"]))   # synced='' -> its title is refreshed below
            a = dict(a, outlook_id=e["id"], outlook_synced="")
        if live and not a.get("outlook_id"):
            st, j = http("POST", f"{GRAPH}/me/events", _event_body(a, mode), token=token)
            if st in (200, 201):
                con.execute("UPDATE appointments SET outlook_id=?, outlook_modified=?, outlook_synced=? WHERE id=?",
                            (j["id"], j.get("lastModifiedDateTime"), now, a["id"]))
                out["created"] += 1
            else:
                raise SyncError("Couldn't add an event to Outlook: " + _ms_error(j))
        elif live and changed_here(a):
            st, j = http("PATCH", f"{GRAPH}/me/events/{a['outlook_id']}", _event_body(a, mode), token=token)
            if st == 404:                     # gone from Outlook meanwhile: create it again
                st, j = http("POST", f"{GRAPH}/me/events", _event_body(a, mode), token=token)
            if st in (200, 201):
                con.execute("UPDATE appointments SET outlook_id=?, outlook_modified=?, outlook_synced=? WHERE id=?",
                            (j["id"], j.get("lastModifiedDateTime"), now, a["id"]))
                out["updated"] += 1
        elif a.get("outlook_id") and (not a.get("start") or a["status"] in ("waiting", "cancelled")):
            st, _ = http("DELETE", f"{GRAPH}/me/events/{a['outlook_id']}", token=token)
            if st in (200, 204, 404):
                con.execute("UPDATE appointments SET outlook_id=NULL, outlook_modified=NULL, outlook_synced=? WHERE id=?", (now, a["id"]))
                out["removed"] += 1

    # 4. everything else in Outlook -> read-only busy blocks
    ours = {r[0] for r in con.execute("SELECT outlook_id FROM appointments WHERE outlook_id IS NOT NULL")}
    con.execute("DELETE FROM outlook_events")
    for e in events.values():
        if e["id"] in ours or e.get("isCancelled") or e.get("showAs") == "free" or CATEGORY in (e.get("categories") or []):
            continue
        con.execute("INSERT OR REPLACE INTO outlook_events(outlook_id,subject,start,\"end\",show_as,all_day) VALUES (?,?,?,?,?,?)",
                    (e["id"], e.get("subject") or "Busy", to_local(e["start"]), to_local(e["end"]), e.get("showAs"),
                     1 if e.get("isAllDay") else 0))
        out["busy"] += 1
    _set(con, "_outlook_last_sync", now)
    _set(con, "_outlook_last_result", out)
    _set(con, "_outlook_error", None)
    return out


def ics(con, mode="initials"):
    """A one-way calendar file of upcoming appointments (for Outlook's 'Add calendar from file')."""
    rows = [dict(r) for r in con.execute(
        "SELECT a.*, cl.name AS client_name FROM appointments a LEFT JOIN clients cl ON cl.id=a.client_id "
        "WHERE a.start >= ? AND a.status IN ('scheduled','confirmed','checked_in','completed','no_show') ORDER BY a.start",
        ((dt.date.today() - dt.timedelta(days=30)).isoformat(),))]

    def esc(t):
        return str(t or "").replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Argent Intake//Schedule//EN", "CALSCALE:GREGORIAN",
             "X-WR-CALNAME:Argent Intake"]
    for a in rows:
        z = lambda v: to_utc(v).replace("-", "").replace(":", "") + "Z"
        lines += ["BEGIN:VEVENT", f"UID:argent-appt-{a['id']}@argentintake", f"DTSTAMP:{stamp}",
                  f"DTSTART:{z(a['start'])}", f"DTEND:{z(a['end'] or a['start'])}",
                  f"SUMMARY:{esc(_title(a, mode))}", f"LOCATION:{esc(a.get('room'))}", "END:VEVENT"]
    lines.append("END:VCALENDAR")
    return "\r\n".join(lines) + "\r\n"


# ---------------- background sync ----------------
WAKE = threading.Event()


def nudge():
    """Something changed here: sync soon (if Outlook is connected)."""
    WAKE.set()


def start_background(connect, every=300):
    def loop():
        last = 0.0
        while True:
            woke = WAKE.wait(timeout=60)
            if woke:
                WAKE.clear()
                time.sleep(10)              # let a burst of drags settle
            try:
                con = connect()
                try:
                    if not _get(con, "_outlook_token") or _get(con, "outlook_auto") == "off":
                        continue
                    if not woke and time.time() - last < every:
                        continue
                    last = time.time()
                    sync(con)
                    con.commit()
                except SyncError as e:
                    con.rollback()
                    _set(con, "_outlook_error", str(e))
                    con.commit()
                finally:
                    con.close()
            except Exception as e:  # pragma: no cover - never let the thread die
                print("Outlook sync:", e)
    threading.Thread(target=loop, name="outlook-sync", daemon=True).start()
