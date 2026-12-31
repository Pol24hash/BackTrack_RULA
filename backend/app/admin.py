"""Admin dashboard API: user accounts, monitoring schedules and the seat plan."""
import datetime, re, time
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from app import cloud, config, history, monitor
from app.auth import ROLES, check_new_password, check_username, db, hash_pw, require_admin

router = APIRouter(prefix="/api/admin", dependencies=[Depends(require_admin)])   # every route here needs an admin login
TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")

class Plan(BaseModel):
    days: list[str]              # the dates to monitor, YYYY-MM-DD
    start: str                   # HH:MM
    end: str
    break_start: str | None = None   # optional break inside the time: monitoring pauses, then comes back
    break_end: str | None = None

class NewUser(BaseModel):
    username: str
    password: str
    full_name: str = ""
    email: str = ""
    role: str
    seat_id: int | None = None   # the station, chosen on the floor plan (User role only)
    schedule: Plan | None = None # the monitoring dates and times (User role only)

class UserChange(BaseModel):
    username: str | None = None
    full_name: str | None = None
    email: str | None = None
    role: str | None = None
    active: bool | None = None
    password: str | None = None

class NewSlot(BaseModel):
    user_id: int
    weekday: int | None = None   # 0 = Monday ... 6 = Sunday: repeats every week (old style)
    days: list[str] | None = None   # or a list of dates YYYY-MM-DD (use one of the two)
    start: str         # HH:MM
    end: str
    break_start: str | None = None
    break_end: str | None = None

class SeatChange(BaseModel):
    available: bool | None = None
    user_id: int | None = None   # send null to empty the seat; leave out to keep it
    cam: int | None = None       # the camera channel that watches this seat; null = none

def check_times(start, end, bs, be):
    if not TIME.match(start or "") or not TIME.match(end or ""):
        raise HTTPException(400, "Choose times like 08:30")
    if end <= start:
        raise HTTPException(400, "The end time must be after the start time")
    if bs or be:
        if not (bs and be and TIME.match(bs) and TIME.match(be)):
            raise HTTPException(400, "Choose both the start and the end of the break")
        if not start <= bs < be <= end:
            raise HTTPException(400, "The break must be inside the monitoring time, and end after it starts")
    return (bs or None), (be or None)

def check_days(days):
    out = []
    for d in sorted(set(days)):
        try:
            datetime.date.fromisoformat(d)
        except ValueError:
            raise HTTPException(400, f"{d} is not a date")
        if d < monitor.today():
            raise HTTPException(400, f"{d} is in the past")
        out.append(d)
    if len(out) > 400:
        raise HTTPException(400, "That is too many dates at once (400 at most)")
    return out

def add_plan(c, uid, days, start, end, bs, be):
    for d in days:
        if c.execute("SELECT 1 FROM schedules WHERE user_id=? AND day=? AND start_time<? AND end_time>?", (uid, d, end, start)).fetchone():
            raise HTTPException(409, f"{d} overlaps another schedule of this person")
    c.executemany("INSERT INTO schedules(user_id, weekday, day, start_time, end_time, break_start, break_end) VALUES(?,?,?,?,?,?,?)",
                  [(uid, datetime.date.fromisoformat(d).weekday(), d, start, end, bs, be) for d in days])

def clean_email(e):
    e = (e or "").strip()[:120]
    if e and not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", e):
        raise HTTPException(400, "That email address does not look right")
    return e

def other_admins(c, uid):
    return c.execute("SELECT COUNT(*) FROM users WHERE role='admin' AND active=1 AND id<>?", (uid,)).fetchone()[0]

@router.get("/users")
def users():
    with db() as c:
        return [{**dict(r), "cloud": bool(r["cloud"])} for r in c.execute("""SELECT u.id, u.username, u.full_name, u.email, u.role, u.active, u.cloud_id IS NOT NULL AS cloud,
            s.id AS seat_id, s.code AS seat_code
            FROM users u LEFT JOIN seats s ON s.user_id = u.id ORDER BY u.role, u.username""")]

@router.get("/cloud")
def cloud_status():
    return cloud.status()

@router.post("/cloud/sync")
def cloud_sync():
    cloud.WAKE.set()
    return {"ok": True}

@router.post("/users")
def add_user(b: NewUser):
    """Creates the account and, for a User, also puts them on the chosen seat and adds their monitoring dates, all or nothing."""
    check_username(b.username); check_new_password(b.password)
    email = clean_email(b.email)
    if b.role not in ROLES:
        raise HTTPException(400, "Role must be admin, user or pt")
    if b.role != "user" and (b.seat_id is not None or b.schedule is not None):
        raise HTTPException(400, "Only the User role has a seat and a schedule")
    plan = None
    if b.schedule and b.schedule.days:
        bs, be = check_times(b.schedule.start, b.schedule.end, b.schedule.break_start, b.schedule.break_end)
        plan = (check_days(b.schedule.days), b.schedule.start, b.schedule.end, bs, be)
    with db() as c:
        if c.execute("SELECT 1 FROM users WHERE username=?", (b.username,)).fetchone():
            raise HTTPException(409, "That username is already taken")
        if b.seat_id is not None:
            s = c.execute("SELECT available, user_id FROM seats WHERE id=?", (b.seat_id,)).fetchone()
            if not s:
                raise HTTPException(400, "There is no such seat")
            if not s["available"] or s["user_id"] is not None:
                raise HTTPException(409, "That seat is not free")
        uid = c.execute("INSERT INTO users(username, full_name, email, role, pw) VALUES(?,?,?,?,?)",
                        (b.username, b.full_name.strip()[:80], email, b.role, hash_pw(b.password))).lastrowid
        if b.seat_id is not None:
            c.execute("UPDATE seats SET user_id=? WHERE id=?", (uid, b.seat_id))
        if plan:
            add_plan(c, uid, *plan)
    cloud.sync_user(uid, b.password)   # also uploads the seat and the schedule once the account exists there
    return {"ok": True, "id": uid}

@router.put("/users/{uid}")
def change_user(uid: int, b: UserChange, me=Depends(require_admin)):
    with db() as c:
        u = c.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
        if not u:
            raise HTTPException(404, "No such user")
        role = b.role if b.role is not None else u["role"]
        active = int(b.active) if b.active is not None else u["active"]
        if role not in ROLES:
            raise HTTPException(400, "Role must be admin, user or pt")
        if uid == me["id"] and not active:
            raise HTTPException(400, "You cannot deactivate your own account")
        if u["role"] == "admin" and u["active"] and (role != "admin" or not active) and not other_admins(c, uid):
            raise HTTPException(400, "There must be at least one active administrator")
        if b.password is not None:
            check_new_password(b.password)
        name = u["username"]
        if b.username is not None and b.username.strip() != name:
            name = b.username.strip()
            check_username(name)
            if c.execute("SELECT 1 FROM users WHERE username=? AND id<>?", (name, uid)).fetchone():   # the column ignores upper/lower case
                raise HTTPException(409, "That username is already taken")
        if role != "user" or not active:
            c.execute("UPDATE seats SET user_id=NULL WHERE user_id=?", (uid,))     # only active 'user' accounts sit
            c.execute("DELETE FROM schedules WHERE user_id=?", (uid,))
        c.execute("UPDATE users SET username=?, full_name=?, email=?, role=?, active=?, pw=? WHERE id=?",
                  (name, (b.full_name if b.full_name is not None else u["full_name"]).strip()[:80],
                   clean_email(b.email) if b.email is not None else u["email"], role, active,
                   hash_pw(b.password) if b.password is not None else u["pw"], uid))
    cloud.sync_user(uid, b.password, temp=uid != me["id"])   # people set their own password only for themselves
    cloud.sync_seats(); cloud.sync_schedules(uid)
    return {"ok": True}

@router.delete("/users/{uid}")
def delete_user(uid: int, me=Depends(require_admin)):
    with db() as c:
        u = c.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
        if not u:
            raise HTTPException(404, "No such user")
        if uid == me["id"]:
            raise HTTPException(400, "You cannot delete your own account")
        if u["role"] == "admin" and u["active"] and not other_admins(c, uid):
            raise HTTPException(400, "There must be at least one active administrator")
        history.forget_user(c, uid)   # their saved pictures go too
        c.execute("DELETE FROM users WHERE id=?", (uid,))
    cloud.forget_user(u["cloud_id"])
    cloud.sync_seats()
    return {"ok": True}

@router.get("/schedules")
def schedules():
    with db() as c:
        return [dict(r) for r in c.execute("""SELECT sc.id, sc.user_id, u.username, u.full_name, sc.weekday, sc.day, sc.start_time AS start,
            sc.end_time AS end, sc.break_start, sc.break_end, s.code AS seat_code FROM schedules sc JOIN users u ON u.id = sc.user_id
            LEFT JOIN seats s ON s.user_id = u.id ORDER BY COALESCE(sc.day, '9999'), sc.weekday, sc.start_time, u.username""")]

@router.post("/schedules")
def add_slot(b: NewSlot):
    if (b.weekday is None) == (not b.days):
        raise HTTPException(400, "Choose dates on the calendar")
    bs, be = check_times(b.start, b.end, b.break_start, b.break_end)
    with db() as c:
        u = c.execute("SELECT role, active FROM users WHERE id=?", (b.user_id,)).fetchone()
        if not u or u["role"] != "user" or not u["active"]:
            raise HTTPException(400, "Schedules are for active accounts with the User role")
        if b.days:
            add_plan(c, b.user_id, check_days(b.days), b.start, b.end, bs, be)
        else:
            if not 0 <= b.weekday <= 6:
                raise HTTPException(400, "Choose a day")
            if c.execute("SELECT 1 FROM schedules WHERE user_id=? AND day IS NULL AND weekday=? AND start_time<? AND end_time>?",
                         (b.user_id, b.weekday, b.end, b.start)).fetchone():
                raise HTTPException(409, "This overlaps another schedule of the same person")
            c.execute("INSERT INTO schedules(user_id, weekday, start_time, end_time, break_start, break_end) VALUES(?,?,?,?,?,?)",
                      (b.user_id, b.weekday, b.start, b.end, bs, be))
    cloud.sync_schedules(b.user_id)
    return {"ok": True}

@router.delete("/schedules/{sid}")
def delete_slot(sid: int):
    with db() as c:
        r = c.execute("SELECT user_id FROM schedules WHERE id=?", (sid,)).fetchone()
        c.execute("DELETE FROM schedules WHERE id=?", (sid,))
    if r:
        cloud.sync_schedules(r["user_id"])
    return {"ok": True}

@router.get("/seats")
def seats():
    with db() as c:
        return [dict(r) for r in c.execute("""SELECT s.id, s.code, s.available, s.user_id, s.cam, u.username, u.full_name
            FROM seats s LEFT JOIN users u ON u.id = s.user_id ORDER BY s.id""")]

@router.put("/seats/{sid}")
def change_seat(sid: int, b: SeatChange):
    with db() as c:
        s = c.execute("SELECT * FROM seats WHERE id=?", (sid,)).fetchone()
        if not s:
            raise HTTPException(404, "No such seat")
        available = int(b.available) if b.available is not None else s["available"]
        user_id = b.user_id if "user_id" in b.model_fields_set else s["user_id"]
        if user_id is not None:
            u = c.execute("SELECT role, active FROM users WHERE id=?", (user_id,)).fetchone()
            if not u or u["role"] != "user" or not u["active"]:
                raise HTTPException(400, "Only active accounts with the User role can be seated")
            if not available:
                if user_id == s["user_id"]:
                    raise HTTPException(409, "Someone is in this seat. Remove them before switching it off.")
                raise HTTPException(400, "This seat is not available. Switch it on first.")
            if s["user_id"] != user_id:
                if s["user_id"] is not None:
                    raise HTTPException(409, "Someone is already in this seat. Remove them first.")
                c.execute("UPDATE seats SET user_id=NULL WHERE user_id=?", (user_id,))   # moving from another seat
        cam = s["cam"]
        if "cam" in b.model_fields_set:
            cam = b.cam
            if cam is not None:
                if not 1 <= cam <= max(1, len(config.CAMERA_URLS)):
                    raise HTTPException(400, f"There is no camera channel {cam}")
                if c.execute("SELECT 1 FROM seats WHERE cam=? AND id<>?", (cam, sid)).fetchone():
                    raise HTTPException(409, f"Another seat already uses camera channel {cam}")
        c.execute("UPDATE seats SET available=?, user_id=?, cam=? WHERE id=?", (available, user_id, cam, sid))
    cloud.sync_seats()
    return {"ok": True}

@router.get("/seats/{sid}/preview")
def seat_preview(sid: int):
    """Who sits here right now and what the monitoring is doing: the floor plan shows this next to the camera picture."""
    with db() as c:
        s = c.execute("SELECT id, code, cam, user_id FROM seats WHERE id=?", (sid,)).fetchone()
        if not s:
            raise HTTPException(404, "No such seat")
        if s["user_id"] is None:
            return dict(seat=s["id"], cam=s["cam"], person=None)
        u = c.execute("SELECT id, username, full_name, email FROM users WHERE id=?", (s["user_id"],)).fetchone()
        last = c.execute("SELECT posture, started, ended FROM posture_log WHERE user_id=? ORDER BY ended DESC LIMIT 1", (u["id"],)).fetchone()
        mon = monitor.state(c, u["id"])
        today = [dict(r) for r in c.execute("""SELECT start_time AS start, end_time AS end, break_start, break_end FROM schedules
            WHERE user_id=? AND (day=? OR (day IS NULL AND weekday=?)) ORDER BY start_time""", (u["id"], monitor.today(), monitor.local().weekday()))]
    live = bool(last) and time.time() - last["ended"] <= config.LIVE_SECONDS
    return dict(seat=s["id"], cam=s["cam"], person=dict(id=u["id"], name=u["full_name"] or u["username"], username=u["username"], email=u["email"]),
                monitoring=mon, today=today, posture=last["posture"] if live and not monitor.paused(mon) else None)
