"""When a person is monitored. A schedule row is one date (or, for old rows, one weekday that repeats every week)
with a start and end time and an optional break. Someone with no schedule at all is monitored whenever the camera sees them.

    free   no schedule at all: always monitored
    on     inside a scheduled time
    break  inside the break of a scheduled time: monitoring is paused and comes back by itself when the break ends
    off    outside every scheduled time

Times are read in the server's time zone (config.TIMEZONE, set with TZ in docker-compose.yml)."""
import datetime, time
from app import config

try:
    from zoneinfo import ZoneInfo
    ZONE = ZoneInfo(config.TIMEZONE)
except Exception:      # unknown zone name or no tz database: fall back to the server's own clock
    ZONE = None

def local(ts=None):
    return datetime.datetime.fromtimestamp(time.time() if ts is None else ts, ZONE)

def today():
    return local().date().isoformat()

def _applies(r, day, weekday):
    return r["day"] == day if r["day"] else r["weekday"] == weekday

def state(c, uid, ts=None):
    """-> dict(state=..., until='HH:MM' when it changes today, next=dict(day, start) of the next scheduled time)"""
    rows = c.execute("SELECT weekday, day, start_time, end_time, break_start, break_end FROM schedules WHERE user_id=?", (uid,)).fetchall()
    if not rows:
        return dict(state="free")
    now = local(ts)
    day, weekday, hhmm = now.date().isoformat(), now.weekday(), now.strftime("%H:%M")
    for r in rows:
        if _applies(r, day, weekday) and r["start_time"] <= hhmm < r["end_time"]:
            bs, be = r["break_start"], r["break_end"]
            if bs and be and bs <= hhmm < be:
                return dict(state="break", until=be, ends=r["end_time"])
            return dict(state="on", until=bs if bs and hhmm < bs else r["end_time"])
    best = None
    for k in range(0, 15):   # the next scheduled time within two weeks
        d = now.date() + datetime.timedelta(days=k)
        for r in rows:
            if _applies(r, d.isoformat(), d.weekday()) and (k > 0 or r["start_time"] > hhmm):
                cand = (d.isoformat(), r["start_time"])
                best = min(best, cand) if best else cand
        if best:
            break
    return dict(state="off", next=dict(day=best[0], start=best[1]) if best else None)

def paused(s):
    return s["state"] in ("break", "off")
