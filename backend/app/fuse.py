"""Combines two rear cameras. Channel 1 = behind LEFT, channel 2 = behind RIGHT."""
import time
from app import config, rula

FRESH = 2.0   # seconds; older results are ignored
latest = {}   # camera -> (time, participant, result, legs score)

def update(cam, person, result, settings):
    if result:
        latest[cam] = (time.time(), person, result, settings.get("legs", config.MANUAL["legs"]))
    else:
        latest.pop(cam, None)

def combine():
    """Each arm from the camera on its side; the higher neck and trunk score of the two."""
    now = time.time()
    one, two = latest.get(1), latest.get(2)
    if not one or not two or one[1] != two[1] or now - min(one[0], two[0]) > FRESH:
        return None
    a, b = one[2], two[2]
    left = a["arms"].get("L") or b["arms"].get("L")
    right = b["arms"].get("R") or a["arms"].get("R")
    wa = max(x["a"] for x in (left, right) if x) + max(a["arm_extra"], b["arm_extra"])
    table_b = rula.table_b(max(a["nk_s"], b["nk_s"]), max(a["tr_s"], b["tr_s"]), max(one[3], two[3]))
    ntl = table_b + max(a["body_extra"], b["body_extra"])
    final = rula.table_c(wa, ntl)
    return dict(final=final, action=rula.action(final), wa=wa, ntl=ntl)
