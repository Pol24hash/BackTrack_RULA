"""The personal dashboard of one monitored person: today's posture, reports, schedule and saved pictures.
People do not log in. An administrator opens it from Users (double-click a row) and sees that person's data.
Every route needs an administrator login; the person must be a User with a seat."""
import datetime, os, time
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from app import config, monitor
from app.auth import db, require_admin
from app.history import GOOD

router = APIRouter(prefix="/api/admin/users/{uid}/view", dependencies=[Depends(require_admin)])
EPOCH = datetime.date(1970, 1, 1)

def seated(uid: int):
    with db() as c:
        u = c.execute("SELECT id, username, full_name, role FROM users WHERE id=?", (uid,)).fetchone()
        s = c.execute("SELECT id, code, cam FROM seats WHERE user_id=?", (uid,)).fetchone() if u else None
    if not u:
        raise HTTPException(404, "No such account")
    if u["role"] != "user":
        raise HTTPException(409, "Only User accounts have a personal dashboard")
    if not s:
        raise HTTPException(409, "This person has no station yet. Assign a seat in Seat plan first.")
    return u, dict(s)

def summary(segs):
    observed = sum(s["end"] - s["start"] for s in segs)
    upright = sum(s["end"] - s["start"] for s in segs if s["posture"] == GOOD)
    return dict(observed=round(observed), upright=round(upright), needs=round(observed - upright), changes=len(segs),
                snapshots=sum(1 for s in segs if s["snapshot"]), first=segs[0]["start"] if segs else None, last=segs[-1]["end"] if segs else None)

@router.get("/dashboard")
def dashboard(since: int, until: int, who=Depends(seated)):
    """since/until: the start and end of the person's own day, as seconds since 1970 (the page knows its time zone)."""
    u, seat = who
    until = min(until, since + 2 * 86400)
    now = time.time()
    with db() as c:
        rows = c.execute("""SELECT id, posture, started, ended, snapshot FROM posture_log
                            WHERE user_id=? AND ended>? AND started<? ORDER BY started""", (u["id"], since, until)).fetchall()
        last = c.execute("SELECT posture, started, ended FROM posture_log WHERE user_id=? ORDER BY ended DESC LIMIT 1", (u["id"],)).fetchone()
        mon = monitor.state(c, u["id"])
    segs = [dict(id=r["id"], posture=r["posture"], start=round(max(r["started"], since)), end=round(min(r["ended"], until)),
                 snapshot=r["snapshot"] is not None) for r in rows if min(r["ended"], until) > max(r["started"], since)]
    live = bool(last) and now - last["ended"] <= config.LIVE_SECONDS
    return dict(name=u["full_name"] or u["username"], now=round(now), live=live,
                current=dict(posture=last["posture"], since=round(last["started"])) if live else None,
                last_seen=round(last["ended"]) if last else None, monitoring=mon,
                seat=dict(id=seat["id"], code=seat["code"]),
                segments=segs, summary=summary(segs))

@router.get("/reports")
def reports(since: int, offset: int = 0, who=Depends(seated)):
    """One line per day with readings, from `since` on. offset: the person's time zone in seconds east of UTC."""
    u, _ = who
    offset = max(-14 * 3600, min(14 * 3600, offset))
    since = max(since, int(time.time()) - 400 * 86400)
    with db() as c:
        rows = c.execute("SELECT posture, started, ended, snapshot FROM posture_log WHERE user_id=? AND ended>? ORDER BY started",
                         (u["id"], since)).fetchall()
    days = {}
    day = lambda d: days.setdefault(d, dict(observed=0.0, upright=0.0, changes=0, snapshots=0, mix={}))
    for r in rows:
        t = max(r["started"], since)
        first = day(int((t + offset) // 86400))
        first["changes"] += 1
        first["snapshots"] += r["snapshot"] is not None
        while t < r["ended"]:   # a period that runs past midnight is split between the two days
            d = int((t + offset) // 86400)
            e = min(r["ended"], (d + 1) * 86400 - offset)
            day(d)["observed"] += e - t
            day(d)["mix"][r["posture"]] = day(d)["mix"].get(r["posture"], 0) + (e - t)
            if r["posture"] == GOOD:
                day(d)["upright"] += e - t
            t = e
    return [dict(day=(EPOCH + datetime.timedelta(days=d)).isoformat(), observed=round(v["observed"]), upright=round(v["upright"]),
                 changes=v["changes"], snapshots=v["snapshots"],
                 mix={k: round(x) for k, x in v["mix"].items()}) for d, v in sorted(days.items())]

@router.get("/sessions")
def sessions(since: int, who=Depends(seated)):
    """The posture history grouped into sessions, newest first. A session is one stretch of observation:
    a gap of more than SESSION_GAP seconds without a reading (a break, lunch, leaving) starts a new one."""
    u, seat = who
    since = max(since, int(time.time()) - 90 * 86400)
    with db() as c:
        rows = c.execute("SELECT id, posture, started, ended, snapshot FROM posture_log WHERE user_id=? AND ended>? ORDER BY started",
                         (u["id"], since)).fetchall()
    out = []
    for r in rows:
        seg = dict(id=r["id"], posture=r["posture"], start=round(r["started"]), end=round(r["ended"]), snapshot=r["snapshot"] is not None)
        if not out or r["started"] - out[-1]["end"] > config.SESSION_GAP:
            out.append(dict(start=seg["start"], end=seg["end"], segments=[]))
        out[-1]["segments"].append(seg)
        out[-1]["end"] = seg["end"]
    for i, s in enumerate(out):
        s.update(id=i, **summary(s["segments"]))
        s["start"], s["end"] = s["segments"][0]["start"], s["segments"][-1]["end"]
    return dict(seat=dict(id=seat["id"], code=seat["code"]), sessions=out[::-1][:200])

@router.get("/schedule")
def schedule(who=Depends(seated)):
    with db() as c:
        return [dict(r) for r in c.execute("""SELECT weekday, day, start_time AS start, end_time AS end, break_start, break_end FROM schedules
                                              WHERE user_id=? AND (day IS NULL OR day>=?) ORDER BY COALESCE(day, '9999'), weekday, start_time""",
                                           (who[0]["id"], monitor.today()))]

@router.get("/snapshots")
def snapshots(who=Depends(seated)):
    with db() as c:
        return [dict(r) for r in c.execute("""SELECT id, posture, started AS start, ended AS end FROM posture_log
                                              WHERE user_id=? AND snapshot IS NOT NULL ORDER BY started DESC LIMIT 120""", (who[0]["id"],))]

def own_snapshot(sid, uid):
    with db() as c:
        r = c.execute("SELECT snapshot FROM posture_log WHERE id=? AND user_id=? AND snapshot IS NOT NULL", (sid, uid)).fetchone()
    if not r:
        raise HTTPException(404, "No such picture")
    return r["snapshot"]

@router.get("/snapshots/{sid}/image")
def snapshot_image(sid: int, who=Depends(seated)):
    path = os.path.join(config.SNAPSHOT_DIR, os.path.basename(own_snapshot(sid, who[0]["id"])))
    if not os.path.exists(path):
        raise HTTPException(404, "The picture file is missing")
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "private, no-cache"})

@router.delete("/snapshots/{sid}")
def delete_snapshot(sid: int, who=Depends(seated)):
    name = os.path.basename(own_snapshot(sid, who[0]["id"]))
    try:
        os.remove(os.path.join(config.SNAPSHOT_DIR, name))
    except OSError:
        pass
    with db() as c:
        c.execute("UPDATE posture_log SET snapshot=NULL WHERE id=?", (sid,))
    return {"ok": True}
