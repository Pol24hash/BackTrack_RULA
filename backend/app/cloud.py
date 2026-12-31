"""The cloud copy: accounts, seats, schedules, posture logs and snapshots are uploaded to Supabase so the PWA can show them.

The Hub stays the boss. Everything works without internet (or without Supabase at all); this module only copies:
 - account, seat and schedule changes wait in the `outbox` table until they are uploaded, oldest first,
 - posture periods and snapshot pictures carry a `synced` flag and are swept up every CLOUD_EVERY seconds,
 - the per-day totals are recomputed from the local log, so they are right even after a restart or a long outage.
Only this computer writes to Supabase, with the secret key. The PWA can only read, and only its own rows (see supabase/setup.sql)."""
import datetime, json, os, secrets, threading, time, urllib.error, urllib.parse, urllib.request
from app import config, history, monitor
from app.auth import db

WAKE = threading.Event()
STATE = dict(online=None, last_ok=None, last_error="")
BAN = "876000h"   # about 100 years: how a disabled account is kept from logging in to the PWA

class CloudError(Exception):
    def __init__(self, msg, status=0):
        super().__init__(msg)
        self.status = status   # 0 means no connection

def enabled():
    return bool(config.SUPABASE_URL and config.SUPABASE_KEY)

def login_email(username):
    return f"{username.lower()}@{config.LOGIN_DOMAIN}"

def _call(method, path, body=None, *, raw=None, ctype="application/json", headers=None, timeout=20):
    key = config.SUPABASE_KEY
    h = {"apikey": key, **({"Authorization": f"Bearer {key}"} if key.count(".") == 2 else {}), **(headers or {})}   # new sb_secret_ keys are not JWTs
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    if data is not None:
        h["Content-Type"] = ctype
    req = urllib.request.Request(config.SUPABASE_URL + path, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            text = r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        raise CloudError(e.read().decode("utf-8", "replace")[:300], e.code) from None
    except (urllib.error.URLError, OSError, TimeoutError) as e:
        raise CloudError(f"no connection: {e}", 0) from None
    return json.loads(text) if text.strip() else None

def _upsert(table, rows, conflict):
    if rows:
        _call("POST", f"/rest/v1/{table}?on_conflict={conflict}", rows, headers={"Prefer": "resolution=merge-duplicates,return=minimal"})

def _state(c, key, default=None):
    r = c.execute("SELECT value FROM cloud_state WHERE key=?", (key,)).fetchone()
    return r["value"] if r else default

def _set_state(c, key, value):
    c.execute("INSERT INTO cloud_state(key, value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, str(value)))

def _hub_key(c, rid):
    """Row ids restart if this computer's database is ever reset, so every uploaded row is named with a random id of this Hub."""
    uid = _state(c, "hub_uid")
    if not uid:
        uid = secrets.token_hex(4)
        _set_state(c, "hub_uid", uid)
        c.commit()   # saved before anything else writes from another connection
    return f"{uid}-{rid}"

def _utc(ts):
    return datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).isoformat().replace("+00:00", "Z")

def _day(ts):
    return monitor.local(ts).date().isoformat()

# ---------------------------------------------------------------- the queue

def queue(kind, key, payload=None):
    """Remember that something changed. Never raises: a problem with the cloud must not break the dashboard."""
    if not enabled():
        return
    try:
        with db() as c:
            old = c.execute("SELECT payload FROM outbox WHERE kind=? AND key=?", (kind, str(key))).fetchone()
            merged = {**(json.loads(old["payload"]) if old else {}), **(payload or {})}   # a password waiting to be uploaded is not lost by a later edit
            c.execute("""INSERT INTO outbox(kind, key, payload, created) VALUES(?,?,?,?)
                         ON CONFLICT(kind, key) DO UPDATE SET payload=excluded.payload, tries=0""", (kind, str(key), json.dumps(merged), time.time()))
        WAKE.set()
    except Exception as e:
        print("cloud queue failed:", repr(e), flush=True)

def sync_user(uid, password=None, temp=True):
    """An account was created or changed. `password` is only given when someone typed a new one; temp = the person must change it at first login."""
    queue("user", uid, {**({"password": password, "temp": temp} if password else {})})

def sync_seats():
    queue("seats", "all")

def sync_schedules(uid):
    queue("schedules", uid)

def forget_user(cloud_id):
    if cloud_id:
        queue("user_delete", cloud_id)

# ---------------------------------------------------------------- one kind of change at a time

def _user(c, uid, p):
    u = c.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
    if not u:
        return
    pw, cid = p.get("password"), u["cloud_id"]
    attrs = dict(email=login_email(u["username"]), ban_duration="none" if u["active"] else BAN, user_metadata={"username": u["username"]})
    if pw:
        attrs["password"] = pw
    if cid:
        try:
            _call("PUT", f"/auth/v1/admin/users/{cid}", attrs)
        except CloudError as e:
            if e.status != 404:
                raise
            cid = None   # it was deleted in the Supabase dashboard
            c.execute("UPDATE users SET cloud_id=NULL WHERE id=?", (uid,))
    if not cid:
        if not pw:
            return   # nothing to log in with yet: the admin has to set a password once (Edit account)
        try:
            cid = _call("POST", "/auth/v1/admin/users", {**attrs, "email_confirm": True})["id"]
        except CloudError as e:
            if e.status not in (409, 422):
                raise
            found = _call("GET", f"/rest/v1/profiles?username=eq.{urllib.parse.quote(u['username'])}&select=id")   # it exists from an earlier Hub
            if not found:
                raise
            cid = found[0]["id"]
            _call("PUT", f"/auth/v1/admin/users/{cid}", attrs)
        c.execute("UPDATE users SET cloud_id=? WHERE id=?", (cid, uid))
    prof = dict(id=cid, hub_user_id=uid, username=u["username"], full_name=u["full_name"], email=u["email"] or None, role=u["role"], active=bool(u["active"]))
    if pw:
        prof["must_change_password"] = bool(p.get("temp", True))
    _upsert("profiles", [prof], "id")
    c.commit()
    queue("seats", "all"); queue("schedules", uid)

def _user_delete(c, cid, p):
    for _ in range(100):   # their pictures first: deleting the account removes the rows, not the files
        rows = _call("GET", f"/rest/v1/snapshots?user_id=eq.{cid}&select=id,path&limit=100") or []
        if not rows:
            break
        _call("DELETE", "/storage/v1/object/snapshots", {"prefixes": [r["path"] for r in rows]})
        _call("DELETE", f"/rest/v1/snapshots?id=in.({','.join(str(r['id']) for r in rows)})")
    try:
        _call("DELETE", f"/auth/v1/admin/users/{cid}")   # the profile, seats, schedules and logs go with it
    except CloudError as e:
        if e.status != 404:
            raise
    queue("seats", "all")

def _seats(c, key, p):
    rows = [dict(id=s["id"], code=s["code"], cam=s["cam"], available=bool(s["available"]), user_id=s["cloud_id"])
            for s in c.execute("SELECT s.id, s.code, s.cam, s.available, u.cloud_id FROM seats s LEFT JOIN users u ON u.id = s.user_id")]
    _upsert("seats", rows, "id")

def _schedules(c, uid, p):
    u = c.execute("SELECT cloud_id FROM users WHERE id=?", (uid,)).fetchone()
    if not u or not u["cloud_id"]:
        return
    cid = u["cloud_id"]
    rows = [dict(user_id=cid, day=r["day"], weekday=r["weekday"], start_time=r["start_time"], end_time=r["end_time"],
                 break_start=r["break_start"], break_end=r["break_end"])
            for r in c.execute("SELECT * FROM schedules WHERE user_id=? ORDER BY COALESCE(day, '9999'), start_time", (uid,))]
    _call("DELETE", f"/rest/v1/schedules?user_id=eq.{cid}")
    if rows:
        _call("POST", "/rest/v1/schedules", rows, headers={"Prefer": "return=minimal"})

def _open_ids():
    with history.LOCK:
        return {cur["id"] for cur in history.OPEN.values()}

def _day_totals(c, key, p):
    """The minutes of each posture on one day, worked out again from the local log."""
    uid, day = key.split("|")
    u = c.execute("SELECT cloud_id FROM users WHERE id=?", (uid,)).fetchone()
    if not u or not u["cloud_id"]:
        return
    d0 = datetime.date.fromisoformat(day)
    zone = monitor.ZONE
    lo = datetime.datetime(d0.year, d0.month, d0.day, tzinfo=zone).timestamp()
    hi = datetime.datetime.combine(d0 + datetime.timedelta(days=1), datetime.time(), tzinfo=zone).timestamp()
    secs, changes, snaps, rs, rn, rmax = {}, 0, 0, 0.0, 0, None
    skip = _open_ids()
    for r in c.execute("SELECT * FROM posture_log WHERE user_id=? AND ended>? AND started<? AND ended>started", (uid, lo, hi)):
        if r["id"] in skip:
            continue
        secs[r["posture"]] = secs.get(r["posture"], 0) + min(r["ended"], hi) - max(r["started"], lo)
        if lo <= r["started"] < hi:   # a period belongs to the day it began on for the count, the RULA average and the pictures
            changes += 1; snaps += r["snapshot"] is not None; rs += r["rula_sum"]; rn += r["rula_n"]
            if r["rula_max"]:
                rmax = max(rmax or 0, r["rula_max"])
    cid = u["cloud_id"]
    _upsert("daily_posture", [dict(user_id=cid, day=day, posture=k, seconds=round(v)) for k, v in secs.items()], "user_id,day,posture")
    if secs:
        total = sum(secs.values())
        _upsert("daily_summary", [dict(user_id=cid, day=day, observed_seconds=round(total), upright_seconds=round(secs.get(history.GOOD, 0)),
                                       rula_avg=round(rs / rn, 1) if rn else None, rula_max=rmax, changes=changes, snapshots=snaps)], "user_id,day")

HANDLERS = {"user": _user, "user_delete": _user_delete, "seats": _seats, "schedules": _schedules, "day": _day_totals}

def _outbox(c):
    for r in c.execute("SELECT * FROM outbox ORDER BY id LIMIT 100").fetchall():
        try:
            HANDLERS[r["kind"]](c, r["key"], json.loads(r["payload"]))
            c.execute("DELETE FROM outbox WHERE id=?", (r["id"],))
        except CloudError as e:
            c.execute("UPDATE outbox SET tries=tries+1, last_error=? WHERE id=?", (f"{e.status}: {e}"[:300], r["id"]))
            c.commit()
            if e.status == 0 or e.status >= 500 or e.status in (401, 403):
                raise   # offline or a wrong key: stop here and try again later
            STATE["last_error"] = f"{r['kind']} {r['key']}: {e}"[:300]   # this one will not go through, carry on with the others
        c.commit()

# ---------------------------------------------------------------- the posture log and the pictures

def _periods(c):
    for _ in range(20):
        rows = c.execute("""SELECT p.*, u.cloud_id FROM posture_log p JOIN users u ON u.id = p.user_id
                            WHERE p.synced=0 AND u.cloud_id IS NOT NULL ORDER BY p.id LIMIT 200""").fetchall()
        skip = _open_ids()
        rows = [r for r in rows if r["id"] not in skip]
        if not rows:
            return
        send = [r for r in rows if r["ended"] > r["started"]]   # a period that lasted no time says nothing
        _upsert("posture_log", [dict(hub_key=_hub_key(c, r["id"]), user_id=r["cloud_id"], seat_id=r["seat_id"], posture=r["posture"],
                                     started=_utc(r["started"]), ended=_utc(r["ended"]), day=_day(r["started"]),
                                     rula_avg=round(r["rula_sum"] / r["rula_n"], 1) if r["rula_n"] else None, rula_max=r["rula_max"], samples=r["rula_n"])
                                for r in send], "hub_key")
        for r in send:   # the totals of every day this period touched
            for d in {_day(r["started"]), _day(r["ended"])}:
                queue("day", f"{r['user_id']}|{d}")
        c.executemany("UPDATE posture_log SET synced=1 WHERE id=?", [(r["id"],) for r in rows])
        c.commit()

def _pictures(c):
    for _ in range(20):
        rows = c.execute("""SELECT p.*, u.cloud_id FROM posture_log p JOIN users u ON u.id = p.user_id
                            WHERE p.snapshot IS NOT NULL AND p.snap_synced=0 AND p.synced=1 AND u.cloud_id IS NOT NULL ORDER BY p.id LIMIT 10""").fetchall()
        if not rows:
            return
        for r in rows:
            f = os.path.join(config.SNAPSHOT_DIR, r["snapshot"])
            if os.path.exists(f):
                at = r["snap_at"] or r["started"]
                path = f"{r['cloud_id']}/{_day(at)}/{monitor.local(at).strftime('%H%M%S')}-{r['id']}.jpg"
                with open(f, "rb") as fh:
                    _call("POST", f"/storage/v1/object/snapshots/{urllib.parse.quote(path)}", raw=fh.read(), ctype="image/jpeg", headers={"x-upsert": "true"}, timeout=60)
                kp = json.loads(r["keypoints"]) if r["keypoints"] else None
                _upsert("snapshots", [dict(hub_key=_hub_key(c, r["id"]), user_id=r["cloud_id"], taken_at=_utc(at), day=_day(at), posture=r["posture"], path=path,
                                           rula=kp.get("rula") if kp else None, keypoints=kp)], "hub_key")
                queue("day", f"{r['user_id']}|{_day(r['started'])}")
            c.execute("UPDATE posture_log SET snap_synced=1 WHERE id=?", (r["id"],))   # a picture that is gone locally is not waited for
            c.commit()

def _cleanup(c):
    """Once a day: delete cloud pictures (and their rows) older than SNAPSHOT_KEEP_DAYS. The numbers and logs stay."""
    if time.time() - float(_state(c, "cleaned", 0)) < 86400:
        return
    cut = urllib.parse.quote(_utc(time.time() - config.SNAPSHOT_KEEP_DAYS * 86400))
    for _ in range(50):
        rows = _call("GET", f"/rest/v1/snapshots?taken_at=lt.{cut}&select=id,path&limit=200") or []
        if not rows:
            break
        _call("DELETE", "/storage/v1/object/snapshots", {"prefixes": [r["path"] for r in rows]})
        _call("DELETE", f"/rest/v1/snapshots?id=in.({','.join(str(r['id']) for r in rows)})")
    _set_state(c, "cleaned", time.time())
    c.commit()

# ---------------------------------------------------------------- running it

def run_once():
    """One round of uploads. Returns quietly when there is no internet; the next round tries again."""
    if not enabled():
        return
    try:
        with db() as c:
            _outbox(c); _periods(c); _outbox(c); _pictures(c); _outbox(c); _cleanup(c)
        STATE.update(online=True, last_ok=time.time(), last_error="")
    except CloudError as e:
        STATE.update(online=e.status != 0, last_error=("no connection" if e.status == 0 else f"{e.status}: {e}")[:300])
    except Exception as e:
        STATE.update(last_error=repr(e)[:300])
        print("cloud sync failed:", repr(e), flush=True)

def _loop():
    while True:
        WAKE.wait(config.CLOUD_EVERY)
        WAKE.clear()
        run_once()

def start():
    if not enabled():
        print("Cloud copy is off (SUPABASE_URL / SUPABASE_SECRET_KEY are not set).", flush=True)
        return
    threading.Thread(target=_loop, name="cloud", daemon=True).start()
    WAKE.set()

def status():
    with db() as c:
        waiting = c.execute("SELECT COUNT(*) FROM outbox").fetchone()[0]
        waiting += c.execute("SELECT COUNT(*) FROM posture_log p JOIN users u ON u.id=p.user_id WHERE p.synced=0 AND u.cloud_id IS NOT NULL AND p.ended>p.started").fetchone()[0]
        waiting += c.execute("SELECT COUNT(*) FROM posture_log p JOIN users u ON u.id=p.user_id WHERE p.snapshot IS NOT NULL AND p.snap_synced=0 AND u.cloud_id IS NOT NULL").fetchone()[0]
        unlinked = c.execute("SELECT COUNT(*) FROM users WHERE cloud_id IS NULL").fetchone()[0]
    return dict(enabled=enabled(), online=STATE["online"], waiting=waiting, unlinked=unlinked, last_ok=STATE["last_ok"], error=STATE["last_error"])
