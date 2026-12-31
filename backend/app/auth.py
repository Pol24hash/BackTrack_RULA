"""Accounts, login sessions and the small database (users, schedules, seats) behind the admin dashboard."""
import hashlib, hmac, os, re, secrets, sqlite3, time
from contextlib import contextmanager
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel
from app import config

DB = os.path.join(config.DATA_DIR, "app.db")
SESSION_SECONDS = 8 * 3600
ROLES = ("admin", "user", "pt")
USERNAME = re.compile(r"^[A-Za-z0-9_.-]{3,32}$")
OFF_AT_START = {9, 13, 14, 15, 16}   # greyed out "Not available" on the floor plan
SESSIONS = {}                        # token -> (user id, expiry)
FAILS = {}                           # username -> (failed attempts, locked until)

@contextmanager
def db():
    c = sqlite3.connect(DB, timeout=10)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA foreign_keys=ON")
    try:
        yield c
        c.commit()
    except Exception:
        c.rollback()
        raise
    finally:
        c.close()

def init_db():
    with db() as c:
        c.executescript("""
        CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE NOT NULL,
            full_name TEXT NOT NULL DEFAULT '', role TEXT NOT NULL, pw TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
        CREATE TABLE IF NOT EXISTS schedules(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            weekday INTEGER NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS seats(id INTEGER PRIMARY KEY, code TEXT NOT NULL, available INTEGER NOT NULL,
            user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE SET NULL, cam INTEGER);
        CREATE TABLE IF NOT EXISTS posture_log(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            seat_id INTEGER, posture TEXT NOT NULL, started REAL NOT NULL, ended REAL NOT NULL, snapshot TEXT);
        CREATE INDEX IF NOT EXISTS posture_log_user ON posture_log(user_id, started);
        CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, key TEXT NOT NULL, payload TEXT NOT NULL DEFAULT '{}',
            created REAL NOT NULL, tries INTEGER NOT NULL DEFAULT 0, last_error TEXT, UNIQUE(kind, key));
        CREATE TABLE IF NOT EXISTS cloud_state(key TEXT PRIMARY KEY, value TEXT);""")
        for col, typ in (("rula_sum", "REAL NOT NULL DEFAULT 0"), ("rula_n", "INTEGER NOT NULL DEFAULT 0"), ("rula_max", "INTEGER"),
                         ("keypoints", "TEXT"), ("snap_at", "REAL"), ("synced", "INTEGER NOT NULL DEFAULT 0"), ("snap_synced", "INTEGER NOT NULL DEFAULT 0")):
            if col not in {r["name"] for r in c.execute("PRAGMA table_info(posture_log)")}:   # added for the RULA score, keypoints and the cloud copy
                c.execute(f"ALTER TABLE posture_log ADD COLUMN {col} {typ}")
        if "cloud_id" not in {r["name"] for r in c.execute("PRAGMA table_info(users)")}:   # the account's id in Supabase
            c.execute("ALTER TABLE users ADD COLUMN cloud_id TEXT")
        have = {r["name"] for r in c.execute("PRAGMA table_info(schedules)")}
        for col in ("day", "break_start", "break_end"):   # dated schedules with a break; old rows keep day = NULL and repeat weekly
            if col not in have:
                c.execute(f"ALTER TABLE schedules ADD COLUMN {col} TEXT")
        if "email" not in {r["name"] for r in c.execute("PRAGMA table_info(users)")}:   # accounts made before the email column
            c.execute("ALTER TABLE users ADD COLUMN email TEXT NOT NULL DEFAULT ''")
        have = {r["name"] for r in c.execute("PRAGMA table_info(seats)")}
        for col, kind in (("cam", "INTEGER"),):   # databases made before the personal dashboard existed
            if col not in have:
                c.execute(f"ALTER TABLE seats ADD COLUMN {col} {kind}")
        if not c.execute("SELECT 1 FROM seats").fetchone():
            c.executemany("INSERT INTO seats(id, code, available) VALUES(?,?,?)",
                          [(n, f"{'ABCDE'[(n - 1) // 4]}{(n - 1) % 4 + 1}", int(n not in OFF_AT_START)) for n in range(1, 18)])

def hash_pw(pw):
    salt = os.urandom(16)
    return f"scrypt${salt.hex()}${hashlib.scrypt(pw.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32).hex()}"

def check_pw(pw, stored):
    try:
        _, salt, h = stored.split("$")
        return hmac.compare_digest(hashlib.scrypt(pw.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1, dklen=32).hex(), h)
    except ValueError:
        return False

DUMMY = hash_pw("not-a-real-password")   # so an unknown username takes as long as a wrong password

def check_new_password(pw):
    if not 8 <= len(pw) <= 128:
        raise HTTPException(400, "The password must be 8 to 128 characters")

def check_username(name):
    if not USERNAME.match(name):
        raise HTTPException(400, "The username must be 3 to 32 letters, numbers, dots, dashes or underscores")

def current_user(request: Request):
    return user_from_token(request.cookies.get("session"))

def user_from_token(token):
    s = SESSIONS.get(token or "")
    if not s or s[1] < time.time():
        SESSIONS.pop(token or "", None)
        return None
    with db() as c:
        u = c.execute("SELECT id, username, full_name, role, active FROM users WHERE id=?", (s[0],)).fetchone()
    return dict(u) if u and u["active"] else None

def require_admin(request: Request):
    u = current_user(request)
    if not u:
        raise HTTPException(401, "Login required")
    if u["role"] != "admin":
        raise HTTPException(403, "Administrators only")
    return u

def start_session(response: Response, uid):
    token = secrets.token_urlsafe(32)
    SESSIONS[token] = (uid, time.time() + SESSION_SECONDS)
    response.set_cookie("session", token, max_age=SESSION_SECONDS, httponly=True, samesite="strict")

router = APIRouter(prefix="/api/auth")

class Login(BaseModel):
    username: str
    password: str

class Setup(Login):
    full_name: str = ""

@router.get("/status")
def status(request: Request):
    with db() as c:
        empty = c.execute("SELECT 1 FROM users").fetchone() is None
    u = current_user(request)
    return {"setup_needed": empty, "user": u and {k: u[k] for k in ("id", "username", "full_name", "role")}}

@router.post("/setup")
def setup(b: Setup, response: Response):
    """Creates the very first administrator. Only works while there are no accounts at all."""
    check_username(b.username); check_new_password(b.password)
    with db() as c:
        if c.execute("SELECT 1 FROM users").fetchone():
            raise HTTPException(409, "An account already exists")
        uid = c.execute("INSERT INTO users(username, full_name, role, pw) VALUES(?,?,?,?)",
                        (b.username, b.full_name.strip()[:80], "admin", hash_pw(b.password))).lastrowid
    from app import cloud   # imported here because cloud.py needs this module
    cloud.sync_user(uid, b.password, temp=False)   # the first admin chose this password themselves
    start_session(response, uid)
    return {"ok": True}

@router.post("/login")
def login(b: Login, response: Response):
    key = b.username.lower()
    fails, until = FAILS.get(key, (0, 0))
    if until > time.time():
        raise HTTPException(429, f"Too many wrong attempts. Wait {int(until - time.time()) + 1} seconds.")
    with db() as c:
        u = c.execute("SELECT * FROM users WHERE username=?", (b.username,)).fetchone()
    ok = check_pw(b.password, u["pw"] if u else DUMMY) and u is not None and u["active"]
    if not ok:
        fails += 1
        FAILS[key] = (0, time.time() + 30) if fails >= 5 else (fails, 0)
        raise HTTPException(401, "Wrong username or password")
    FAILS.pop(key, None)
    if u["role"] != "admin":
        raise HTTPException(403, "This account cannot open the dashboard (administrators only)")
    start_session(response, u["id"])
    return {"ok": True}

@router.post("/logout")
def logout(request: Request, response: Response):
    SESSIONS.pop(request.cookies.get("session") or "", None)
    response.delete_cookie("session")
    return {"ok": True}
