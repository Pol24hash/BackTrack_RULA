"""Geometry on the 17 COCO keypoints. All angles are 2D image-plane estimates."""
import numpy as np
from app import config, rula

# one-camera estimate thresholds: tune these during validation
ABDUCT_DEG = 45     # upper arm this far out to the side counts as abducted
NOSE_DEPTH = 0.27   # nose distance in front of the ears / shoulder width
EXTEND_DEG = 15     # head tipped back this far counts as neck extension

NOSE, LEYE, REYE, LEAR, REAR, LSH, RSH, LEL, REL, LWR, RWR, LHIP, RHIP = range(13)

def ok(c, *ids):
    return all(c[i] >= config.KP_CONF for i in ids)

def angle(u, v):
    n = np.linalg.norm(u) * np.linalg.norm(v)
    return float(np.degrees(np.arccos(np.clip(np.dot(u, v) / n, -1, 1)))) if n > 1e-6 else 0.0

def tilt(a, b):
    """Tilt of the line a-b from horizontal, independent of point order."""
    d = b - a
    if d[0] < 0: d = -d
    return float(np.degrees(np.arctan2(d[1], d[0])))

def head_point(p, c):
    ids = [i for i in (LEAR, REAR) if c[i] >= config.KP_CONF] or [NOSE]
    return p[ids].mean(axis=0)

def snapshot(p, c):
    """Values needed for calibration. None if the shoulders or the whole head are hidden.
    The nose is optional, so cameras behind the person work."""
    if not ok(c, LSH, RSH) or not any(c[i] >= config.KP_CONF for i in (NOSE, LEAR, REAR)):
        return None
    mid = (p[LSH] + p[RSH]) / 2
    v = head_point(p, c) - mid
    return dict(mid=mid, width=float(np.linalg.norm(p[LSH] - p[RSH])),
                neck=float(np.degrees(np.arctan2(v[0], -v[1]))),
                sh_tilt=tilt(p[RSH], p[LSH]),
                ear_tilt=tilt(p[REAR], p[LEAR]) if ok(c, LEAR, REAR) else 0.0,
                trunk=trunk_angle(p, c), pitch=head_pitch(p, c), torso=torso_ratio(p, c))

def head_pitch(p, c):
    """How far the nose sits below the ears, in shoulder widths."""
    if not ok(c, NOSE, LSH, RSH) or not (ok(c, LEAR) or ok(c, REAR)):
        return None
    return float((p[NOSE][1] - head_point(p, c)[1]) / np.linalg.norm(p[LSH] - p[RSH]))

def torso_ratio(p, c):
    """Torso length in shoulder widths; it shrinks when leaning toward or away."""
    if not ok(c, LSH, RSH, LHIP, RHIP):
        return None
    d = (p[LSH] + p[RSH]) / 2 - (p[LHIP] + p[RHIP]) / 2
    return float(np.linalg.norm(d) / np.linalg.norm(p[LSH] - p[RSH]))

def trunk_angle(p, c):
    if not ok(c, LSH, RSH, LHIP, RHIP):
        return None
    v = (p[LSH] + p[RSH]) / 2 - (p[LHIP] + p[RHIP]) / 2
    return float(np.degrees(np.arctan2(v[0], -v[1])))

def mlp_features(p, c, base):
    """18 numbers, all relative to the user's calibrated upright pose."""
    now = snapshot(p, c)
    if now is None or base is None:
        return None
    f = []
    for i in range(7):  # nose, eyes, ears, shoulders
        f += list((p[i] - base["mid"]) / base["width"]) if ok(c, i) else [0.0, 0.0]
    head = np.linalg.norm(head_point(p, c) - now["mid"]) / base["width"]
    f += [now["width"] / base["width"], head,
          (now["neck"] - base["neck"]) / 45, (now["sh_tilt"] - base["sh_tilt"]) / 45]
    return np.array(f, dtype=float)

def assess(p, c, hands, base, settings, posture, static_arm=False, static_body=False):
    """hands: {'L': 21x2 array, 'R': ...}. Returns a dict for the UI, or None."""
    m, now = {**config.MANUAL, **settings}, snapshot(p, c)
    if now is None or base is None:
        return None
    mid = now["mid"]
    down = np.array([0.0, 1.0])
    if ok(c, LHIP, RHIP):
        down = (p[LHIP] + p[RHIP]) / 2 - mid

    notes, arms = [], {}
    for side, s, e, w in (("L", LSH, LEL, LWR), ("R", RSH, REL, RWR)):
        if not ok(c, s, e, w):
            continue
        ua = angle(p[e] - p[s], down)
        la = angle(p[e] - p[s], p[w] - p[e])
        wr = calc = None
        if side in hands:
            fv = p[w] - p[e]                          # forearm: elbow -> wrist
            hv = hands[side][9] - hands[side][0]      # hand: wrist -> middle knuckle
            wr = angle(fv, hv)
            calc = dict(forearm=fv.round(1).tolist(), hand=hv.round(1).tolist(),
                        dot=float(np.dot(fv, hv)), len_f=float(np.linalg.norm(fv)),
                        len_h=float(np.linalg.norm(hv)), tol=config.NEUTRAL_TOL,
                        midline=m["wrist_midline"], twist=m["wrist_twist"])
        upper = p[e] - p[s]
        outward = upper[0] * np.sign(p[s][0] - mid[0])
        abducted = bool(outward > 0 and np.degrees(np.arctan2(outward, upper[1])) > ABDUCT_DEG)
        if abducted:
            notes.append(f"{'Left' if side == 'L' else 'Right'} upper arm out to the side: +1")
        ua_s = rula.upper_arm(ua) + m["shoulder_raised"] + int(abducted) - m["arm_supported"]
        la_s = rula.lower_arm(la)
        # forearm crossing the body midline or going out to the side
        half = now["width"] / 2
        x = p[w][0] - mid[0]
        out = x * (p[s][0] - mid[0]) < 0 or abs(x) > half * 1.8
        la_s += int(out)
        wr_s = (rula.wrist(wr, config.NEUTRAL_TOL) if wr is not None else 1) + m["wrist_midline"]
        a = rula.table_a(max(1, ua_s), la_s, wr_s, m["wrist_twist"])
        arms[side] = dict(ua=ua, la=la, wr=wr, ua_s=max(1, ua_s), la_s=la_s, wr_s=wr_s, a=a, calc=calc)
    if not arms:
        return None
    worst = max(arms, key=lambda k: arms[k]["a"])

    # neck: sideways tilt in the image, or head pitched down (estimate)
    neck_deg, pitch = abs(now["neck"] - base["neck"]), 0.0
    if now["pitch"] is not None and base["pitch"] is not None:
        pitch = float(np.degrees(np.arcsin(np.clip((now["pitch"] - base["pitch"]) / NOSE_DEPTH, -1, 1))))
    if now["pitch"] is None or base["pitch"] is None:
        notes.append("Face hidden: forward neck bend NOT measured")
    if pitch > neck_deg:
        neck_deg = pitch
        notes.append("Neck angle estimated from head pitch")
    nk_s = rula.neck(neck_deg)
    if pitch < -EXTEND_DEG:
        nk_s = 4
        notes.append("Neck in extension (estimate)")
    ear = tilt(p[REAR], p[LEAR]) - base["ear_tilt"] if ok(c, LEAR, REAR) else 0.0

    # trunk: image tilt and torso shortening; shoulder drop if hips are hidden
    if now["trunk"] is not None and base["trunk"] is not None:
        trunk_deg = abs(now["trunk"] - base["trunk"])
        ratio = now["torso"] / base["torso"]
        if ratio < 0.92:
            trunk_deg = max(trunk_deg, float(np.degrees(np.arccos(ratio))))
    else:
        drop = (mid[1] - base["mid"][1]) / base["width"]
        trunk_deg = float(np.degrees(np.arccos(np.clip(1 - drop / 1.4, 0, 1)))) if drop > 0.08 else 0.0
        notes.append("Hips hidden: trunk estimated from shoulder drop")
    tr_s = rula.trunk(trunk_deg, config.NEUTRAL_TOL)

    side_bend = abs(now["sh_tilt"] - base["sh_tilt"])
    bent = side_bend > config.SIDE_BEND_TOL
    # the trained MLP covers what the angles can miss
    if posture == "slouching":
        tr_s, nk_s = max(tr_s, 3), max(nk_s, 2)
        notes.append("MLP detected slouching: trunk at least 3, neck at least 2")
    if posture == "leaning_sideways":
        bent = True
    if m["back_supported"]:
        if posture != "slouching":
            tr_s = 1
            notes.append("Back supported: trunk base score 1")
    nk_s += m["neck_twist"] + int(abs(ear) > config.SIDE_BEND_TOL)
    tr_s += m["trunk_twist"] + int(bent)

    b = rula.table_b(nk_s, tr_s, m["legs"])
    arm_extra = int(static_arm or m["arm_repeated"]) + m["load"]
    body_extra = int(static_body or m["body_repeated"]) + m["load"]
    wa, ntl = arms[worst]["a"] + arm_extra, b + body_extra
    final = rula.table_c(wa, ntl)
    return dict(arms=arms, worst=worst, neck=neck_deg, nk_s=nk_s, trunk=trunk_deg,
                tr_s=tr_s, side=side_bend, b=b, arm_extra=arm_extra, body_extra=body_extra,
                wa=wa, ntl=ntl, final=final, action=rula.action(final), notes=notes)