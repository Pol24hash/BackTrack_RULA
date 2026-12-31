"""Posture history: how long each seated person spent in each posture, plus one picture when it was bad.

Every view-only page that watches a camera feeds its readings in here (engine.py). A reading counts for the
account that is seated in the seat whose camera channel is that camera, so no seat/camera link = nothing is stored.
A posture only counts as changed after it has lasted POSTURE_DEBOUNCE seconds, so flicker does not fill the log."""
import json, os, threading, time
import cv2
from app import config, monitor
from app.auth import db

GOOD = "upright"
POSTURES = ("upright", "leanback", "slouching", "leaning_sideways")   # the labels of the posture model; anything else is not a reading
LOCK = threading.Lock()
OPEN = {}    # camera -> the posture period that is being recorded right now
SEATS = {}   # camera -> (checked at, seat id, user id, monitoring state); looked up again every few seconds

EDGES = ((5, 6), (5, 7), (7, 9), (6, 8), (8, 10), (5, 11), (6, 12), (11, 12), (0, 1), (0, 2), (1, 3), (2, 4))   # the first 13 COCO keypoints

def draw_skeleton(frame, points, text=""):
    """A copy of the picture with the keypoints and the body lines drawn on it (and a caption)."""
    img = frame.copy()
    k = max(1, round(min(img.shape[:2]) / 360))
    pts = [None if p is None else (int(p[0]), int(p[1])) for p in points]
    for a, b in EDGES:
        if a < len(pts) and b < len(pts) and pts[a] and pts[b]:
            cv2.line(img, pts[a], pts[b], (255, 255, 255), 2 * k, cv2.LINE_AA)
    if len(pts) > 6 and pts[0] and pts[5] and pts[6]:   # the neck
        cv2.line(img, pts[0], ((pts[5][0] + pts[6][0]) // 2, (pts[5][1] + pts[6][1]) // 2), (255, 255, 255), 2 * k, cv2.LINE_AA)
    for p in pts:
        if p:
            cv2.circle(img, p, 4 * k, (0, 0, 0), -1, cv2.LINE_AA); cv2.circle(img, p, 3 * k, (0, 220, 255), -1, cv2.LINE_AA)
    if text:
        cv2.putText(img, text, (12 * k, 28 * k), cv2.FONT_HERSHEY_SIMPLEX, 0.8 * k, (0, 0, 0), 4 * k, cv2.LINE_AA)
        cv2.putText(img, text, (12 * k, 28 * k), cv2.FONT_HERSHEY_SIMPLEX, 0.8 * k, (255, 255, 255), 2 * k, cv2.LINE_AA)
    return img

def _who(cam, now):
    seen = SEATS.get(cam)
    if not seen or now - seen[0] > 5:
        with db() as c:
            r = c.execute("""SELECT s.id, s.user_id FROM seats s JOIN users u ON u.id = s.user_id
                             WHERE s.cam=? AND u.active=1 AND u.role='user'""", (cam,)).fetchone()
            mon = monitor.state(c, r["user_id"], now) if r else None
        seen = SEATS[cam] = (now, r["id"] if r else None, r["user_id"] if r else None, mon)
    return seen[1], seen[2], seen[3]

def monitoring(cam):
    """The monitoring state of the person at this camera (free / on / break / off), or None when nobody is seated there."""
    with LOCK:
        try:
            return _who(cam, time.time())[2]
        except Exception:
            return None

def _start(seat, user, posture, at, now):
    with db() as c:
        rid = c.execute("INSERT INTO posture_log(user_id, seat_id, posture, started, ended) VALUES(?,?,?,?,?)",
                        (user, seat, posture, at, at)).lastrowid
    return dict(id=rid, user=user, posture=posture, start=at, seen=now, pending=None, wrote=now, snap=False, r_sum=0.0, r_n=0, r_max=None)

def _flush(cur, end):
    with db() as c:
        c.execute("UPDATE posture_log SET ended=?, rula_sum=?, rula_n=?, rula_max=? WHERE id=?",
                  (end, cur["r_sum"], cur["r_n"], cur["r_max"], cur["id"]))
    cur["wrote"] = time.time()

def _snapshot(cur, frame, points, rula, now):
    cur["snap"] = True   # one try per period, even if saving fails
    os.makedirs(config.SNAPSHOT_DIR, exist_ok=True)
    name = f"{cur['id']}.jpg"
    if points:
        frame = draw_skeleton(frame, points, f"{cur['posture'].replace('_', ' ')}" + (f" | RULA {rula}" if rula else ""))
    if cv2.imwrite(os.path.join(config.SNAPSHOT_DIR, name), frame, [cv2.IMWRITE_JPEG_QUALITY, 80]):
        kp = json.dumps(dict(size=[frame.shape[1], frame.shape[0]], points=points, rula=rula)) if points else None
        with db() as c:
            c.execute("UPDATE posture_log SET snapshot=?, keypoints=?, snap_at=? WHERE id=?", (name, kp, now, cur["id"]))

def _rula(cur, rula):
    if rula:   # the RULA score of this reading, averaged over the period when it is uploaded
        cur["r_sum"] += rula; cur["r_n"] += 1; cur["r_max"] = max(cur["r_max"] or 0, rula)

def _record(cam, posture, frame, now, points=None, rula=None):
    seat, user, mon = _who(cam, now)
    if user is not None and monitor.paused(mon):   # on a break or outside the scheduled times: close the current period and wait
        user = None
    cur = OPEN.get(cam)
    if cur and (user != cur["user"] or now - cur["seen"] > config.POSTURE_GAP):   # someone else sits there, or the readings stopped
        _flush(cur, cur["seen"])
        del OPEN[cam]
        cur = None
    if user is None:
        return
    if cur is None:
        OPEN[cam] = cur = _start(seat, user, posture, now, now)
        _rula(cur, rula)
        return
    cur["seen"] = now
    if posture == cur["posture"]:
        cur["pending"] = None
        _rula(cur, rula)
    elif cur["pending"] and cur["pending"][0] == posture:
        if now - cur["pending"][1] >= config.POSTURE_DEBOUNCE:   # it has lasted: the change counts from when it began
            at = cur["pending"][1]
            _flush(cur, at)
            OPEN[cam] = cur = _start(seat, user, posture, at, now)
            _rula(cur, rula)
    else:
        cur["pending"] = (posture, now)
    if now - cur["wrote"] >= 2:
        _flush(cur, now)
    if (frame is not None and not cur["snap"] and cur["posture"] != GOOD and posture == cur["posture"]
            and now - cur["start"] >= config.SNAPSHOT_AFTER):
        _snapshot(cur, frame, points, rula, now)

def record(cam, posture, frame=None, points=None, rula=None):
    """One reading of one camera. Safe to call from any thread, and from several pages watching the same camera."""
    if posture not in POSTURES:
        return
    with LOCK:
        try:
            _record(cam, posture, frame, time.time(), points, rula)
        except Exception as e:   # the history must never stop the live picture
            print("history stopped:", repr(e), flush=True)

def forget_user(c, uid):
    """Deletes the saved pictures of an account that is being removed (the log rows go with it)."""
    for r in c.execute("SELECT snapshot FROM posture_log WHERE user_id=? AND snapshot IS NOT NULL", (uid,)).fetchall():
        try:
            os.remove(os.path.join(config.SNAPSHOT_DIR, r["snapshot"]))
        except OSError:
            pass
