"""Admin dashboard API: user accounts, monitoring schedules and the seat plan."""
import re
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from app import config, history
from app.auth import ROLES, check_new_password, check_username, db, hash_pw, require_admin

router = APIRouter(prefix="/api/admin", dependencies=[Depends(require_admin)])   # every route here needs an admin login
TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
MAC = re.compile(r"^([0-9A-F]{2}:){5}[0-9A-F]{2}$")

class NewUser(BaseModel):
    username: str
    password: str
    full_name: str = ""
    email: str = ""
    role: str

class UserChange(BaseModel):
    full_name: str | None = None
    email: str | None = None
    role: str | None = None
    active: bool | None = None
    password: str | None = None

class NewSlot(BaseModel):
    user_id: int
    weekday: int       # 0 = Monday ... 6 = Sunday
    start: str         # HH:MM
    end: str

class SeatChange(BaseModel):
    available: bool | None = None
    user_id: int | None = None   # send null to empty the seat; leave out to keep it
    cam: int | None = None       # the camera channel that watches this seat; null = none
    tag_mac: str | None = None   # Bluetooth address of the workstation tag, like C4:7F:51:02:04:08; null or empty = none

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
        return [dict(r) for r in c.execute("""SELECT u.id, u.username, u.full_name, u.email, u.role, u.active, s.id AS seat_id, s.code AS seat_code
            FROM users u LEFT JOIN seats s ON s.user_id = u.id ORDER BY u.role, u.username""")]

@router.post("/users")
def add_user(b: NewUser):
    check_username(b.username); check_new_password(b.password)
    email = clean_email(b.email)
    if b.role not in ROLES:
        raise HTTPException(400, "Role must be admin, user or pt")
    with db() as c:
        if c.execute("SELECT 1 FROM users WHERE username=?", (b.username,)).fetchone():
            raise HTTPException(409, "That username is already taken")
        c.execute("INSERT INTO users(username, full_name, email, role, pw) VALUES(?,?,?,?,?)",
                  (b.username, b.full_name.strip()[:80], email, b.role, hash_pw(b.password)))
    return {"ok": True}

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
        if role != "user" or not active:
            c.execute("UPDATE seats SET user_id=NULL WHERE user_id=?", (uid,))     # only active 'user' accounts sit
            c.execute("DELETE FROM schedules WHERE user_id=?", (uid,))
        c.execute("UPDATE users SET full_name=?, email=?, role=?, active=?, pw=? WHERE id=?",
                  ((b.full_name if b.full_name is not None else u["full_name"]).strip()[:80],
                   clean_email(b.email) if b.email is not None else u["email"], role, active,
                   hash_pw(b.password) if b.password is not None else u["pw"], uid))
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
    return {"ok": True}

@router.get("/schedules")
def schedules():
    with db() as c:
        return [dict(r) for r in c.execute("""SELECT sc.id, sc.user_id, u.username, u.full_name, sc.weekday, sc.start_time AS start,
            sc.end_time AS end, s.code AS seat_code FROM schedules sc JOIN users u ON u.id = sc.user_id
            LEFT JOIN seats s ON s.user_id = u.id ORDER BY sc.weekday, sc.start_time, u.username""")]

@router.post("/schedules")
def add_slot(b: NewSlot):
    if not 0 <= b.weekday <= 6 or not TIME.match(b.start) or not TIME.match(b.end):
        raise HTTPException(400, "Choose a day and times like 08:30")
    if b.end <= b.start:
        raise HTTPException(400, "The end time must be after the start time")
    with db() as c:
        u = c.execute("SELECT role, active FROM users WHERE id=?", (b.user_id,)).fetchone()
        if not u or u["role"] != "user" or not u["active"]:
            raise HTTPException(400, "Schedules are for active accounts with the User role")
        if c.execute("SELECT 1 FROM schedules WHERE user_id=? AND weekday=? AND start_time<? AND end_time>?",
                     (b.user_id, b.weekday, b.end, b.start)).fetchone():
            raise HTTPException(409, "This overlaps another schedule of the same person")
        c.execute("INSERT INTO schedules(user_id, weekday, start_time, end_time) VALUES(?,?,?,?)", (b.user_id, b.weekday, b.start, b.end))
    return {"ok": True}

@router.delete("/schedules/{sid}")
def delete_slot(sid: int):
    with db() as c:
        c.execute("DELETE FROM schedules WHERE id=?", (sid,))
    return {"ok": True}

@router.get("/seats")
def seats():
    with db() as c:
        return [dict(r) for r in c.execute("""SELECT s.id, s.code, s.available, s.user_id, s.cam, s.tag_mac, u.username, u.full_name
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
        cam, tag = s["cam"], s["tag_mac"]
        if "cam" in b.model_fields_set:
            cam = b.cam
            if cam is not None:
                if not 1 <= cam <= max(1, len(config.CAMERA_URLS)):
                    raise HTTPException(400, f"There is no camera channel {cam}")
                if c.execute("SELECT 1 FROM seats WHERE cam=? AND id<>?", (cam, sid)).fetchone():
                    raise HTTPException(409, f"Another seat already uses camera channel {cam}")
        if "tag_mac" in b.model_fields_set:
            tag = (b.tag_mac or "").strip().upper().replace("-", ":") or None
            if tag and not MAC.match(tag):
                raise HTTPException(400, "The tag address must look like C4:7F:51:02:04:08")
        c.execute("UPDATE seats SET available=?, user_id=?, cam=?, tag_mac=? WHERE id=?", (available, user_id, cam, tag, sid))
    return {"ok": True}
