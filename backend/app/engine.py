"""Models (shared) and Session (one per browser connection)."""
import collections, csv, os, threading, time, urllib.request
import cv2, joblib, numpy as np
from app import config, features as F, history

CLASSES = ["upright", "leanback", "leaning_sideways", "slouching"]
HAND_URL = ("https://storage.googleapis.com/mediapipe-models/hand_landmarker/"
            "hand_landmarker/float16/latest/hand_landmarker.task")
CALIB_FRAMES = 30
BASES = {}   # (camera, participant) -> (baseline, seat position); survives tab switches
ACTIVE = {}  # camera -> {"person", "settings"} last chosen by an administrator; view-only pages follow it

class OneEuro:
    """Smooths points: steady when still, almost no delay when moving (One Euro filter)."""
    def __init__(self, min_cutoff=1.0, beta=0.03, d_cutoff=1.0):
        self.min_cutoff, self.beta, self.d_cutoff = min_cutoff, beta, d_cutoff
        self.t = self.x = self.dx = self.good = None

    @staticmethod
    def _alpha(cutoff, dt):
        return 1.0 / (1.0 + 1.0 / (2 * np.pi * cutoff * dt))

    def __call__(self, t, x, good):
        if self.t is None:
            self.t, self.x, self.dx, self.good = t, x.copy(), np.zeros_like(x), good.copy()
            return x.copy()
        dt = max(t - self.t, 1e-3)
        a_d = self._alpha(self.d_cutoff, dt)
        self.dx = a_d * (x - self.x) / dt + (1 - a_d) * self.dx
        speed = np.linalg.norm(self.dx, axis=1, keepdims=True)
        a = self._alpha(self.min_cutoff + self.beta * speed, dt)
        new = a * x + (1 - a) * self.x
        raw = ~(good & self.good)          # points that were not seen reliably: no smoothing
        new[raw] = x[raw]
        self.dx[raw] = 0
        self.t, self.x, self.good = t, new, good.copy()
        return new.copy()

class Hold:
    """True once a score has stayed the same for STATIC_MINUTES."""
    def __init__(self):
        self.value, self.since, self.changed = None, time.time(), None
        self.seen = 0.0

    def update(self, value):
        now = time.time()
        if now - self.seen > 5:     # nobody was scored for a while: start again
            self.value = self.changed = None
        self.seen = now
        if value == self.value:
            self.changed = None
        elif self.value is None or (self.changed and now - self.changed > 5):
            self.value, self.since, self.changed = value, now, None
        elif self.changed is None:
            self.changed = now      # ignore changes shorter than 5 seconds
        return now - self.since > config.STATIC_MINUTES * 60

class Models:
    def __init__(self):
        from ultralytics import YOLO
        import mediapipe as mp
        from mediapipe.tasks import python as mpp
        from mediapipe.tasks.python import vision
        self.mp = mp
        self.yolo = YOLO(config.YOLO_WEIGHTS)
        if not os.path.exists(config.HAND_MODEL):
            tmp = config.HAND_MODEL + ".part"
            urllib.request.urlretrieve(HAND_URL, tmp)
            os.replace(tmp, config.HAND_MODEL)
        self.hands = vision.HandLandmarker.create_from_options(vision.HandLandmarkerOptions(
            base_options=mpp.BaseOptions(model_asset_path=config.HAND_MODEL),
            num_hands=6, min_hand_detection_confidence=0.4))
        self.lock = threading.Lock()
        self.mlp = None
        self.load_mlp()

    def load_mlp(self):
        if os.path.exists(config.MLP_MODEL):
            self.mlp = joblib.load(config.MLP_MODEL)

    def pose(self, frame, seat=None):
        """(keypoints, confidence, box) of the person in the calibrated seat,
        or of the largest person before calibration. Nones if not found."""
        r = self.yolo(frame, verbose=False, imgsz=config.YOLO_IMGSZ)[0]
        if r.keypoints is None or r.keypoints.conf is None or not len(r.boxes):
            return None, None, None
        b = r.boxes.xywh.cpu().numpy()
        if seat is None:
            i = int(np.argmax(b[:, 2] * b[:, 3]))
        else:
            d = np.linalg.norm(b[:, :2] - seat[:2], axis=1)
            i = int(np.argmin(d))
            if d[i] > 0.75 * seat[2]:   # only other people are visible
                return None, None, None
        return (r.keypoints.xy[i].cpu().numpy().astype(float),
                r.keypoints.conf[i].cpu().numpy(), b[i])

    def find_hands(self, frame):
        img = self.mp.Image(image_format=self.mp.ImageFormat.SRGB,
                            data=cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
        h, w = frame.shape[:2]
        return [np.array([(l.x * w, l.y * h) for l in hand])
                for hand in self.hands.detect(img).hand_landmarks]

def match_hands(found, p, c):
    """Give each of the user's wrists its nearest hand (ignores other people)."""
    out, used = {}, set()
    for side, e, w in (("L", F.LEL, F.LWR), ("R", F.REL, F.RWR)):
        if not F.ok(c, e, w):
            continue
        limit = 0.5 * np.linalg.norm(p[w] - p[e])
        near = sorted((np.linalg.norm(h[0] - p[w]), i) for i, h in enumerate(found) if i not in used)
        if near and near[0][0] < limit:
            out[side] = found[near[0][1]]
            used.add(near[0][1])
    return out

class Session:
    def __init__(self, models, cam=1, viewer=False):
        self.models, self.cam, self.viewer = models, cam, viewer   # a viewer only watches: it cannot calibrate, record or change settings
        self.seat, self.boxes = None, []
        self.person = "p1"
        self.base = self.calib = self.record = self.filt = None
        self.saved = 0
        self.count, self.hand_cache = 0, []
        self.votes = collections.deque(maxlen=7)
        self.settings = {}
        self.arm_hold, self.body_hold = Hold(), Hold()
        self.static = (False, False)

    def _follow(self):
        """View-only sessions use the calibration, participant and task settings the administrator set."""
        a = ACTIVE.get(self.cam, {})
        person = a.get("person", self.person)
        if person != self.person:
            self.person = person
            self.arm_hold, self.body_hold, self.static = Hold(), Hold(), (False, False)
            self.votes.clear()
        self.settings = a.get("settings", self.settings)
        entry = BASES.get((self.cam, self.person))
        if entry is None:
            self.base = self.seat = None
        elif entry[0] is not self.base:
            self.base, self.seat = entry

    def command(self, msg):
        if self.viewer:
            return
        cmd = msg.get("cmd")
        if cmd == "settings":
            values = msg.get("values", {})
            self.settings = {k: int(v) for k, v in values.items() if k in config.MANUAL}
            ACTIVE.setdefault(self.cam, {})["settings"] = self.settings
        elif cmd == "calibrate":
            self.calib, self.base, self.record = [], None, None
            self.seat, self.boxes = None, []
            BASES.pop((self.cam, self.person), None)
            self.votes.clear()
        elif cmd == "record":
            label = msg.get("label")
            self.record = label if label in CLASSES else None
            self.saved = 0
        elif cmd == "person":
            self.person = str(msg.get("id", ""))[:20] or "p1"
            ACTIVE.setdefault(self.cam, {})["person"] = self.person
            self.calib = self.record = None
            self.base, self.seat = BASES.get((self.cam, self.person), (None, None))
            self.arm_hold, self.body_hold, self.static = Hold(), Hold(), (False, False)
            self.votes.clear()

    def _calibrate(self, p, c):
        s = F.snapshot(p, c)
        if s:
            self.calib.append(s)
        if len(self.calib) >= CALIB_FRAMES:
            self.base = {}
            for k in self.calib[0]:
                vals = [s[k] for s in self.calib if s[k] is not None]
                self.base[k] = np.median(vals, axis=0) if vals else None
            self.calib = None
            self.seat = np.median(self.boxes, axis=0)
            BASES[(self.cam, self.person)] = (self.base, self.seat)

    def _save(self, feat):
        new = not os.path.exists(config.DATASET)
        with open(config.DATASET, "a", newline="") as fh:
            w = csv.writer(fh)
            if new:
                w.writerow(["person", "label"] + [f"f{i}" for i in range(len(feat))])
            w.writerow([self.person, self.record] + feat.round(5).tolist())
        self.saved += 1

    def process(self, jpeg):
        frame = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
        if frame is None:
            return {"error": "bad frame"}
        return self.process_frame(frame)

    def process_frame(self, frame):
        if self.viewer:
            self._follow()
        with self.models.lock:
            p, c, box = self.models.pose(frame, self.seat)
            self.count += 1
            if p is not None and (self.count - 1) % config.HAND_EVERY == 0:   # hand model every Nth picture
                self.hand_cache = self.models.find_hands(frame)
        if p is None:
            self.filt = None
        hands = match_hands(self.hand_cache, p, c) if p is not None else {}

        label, confidence, result, points = "no person", None, None, []
        if p is not None:
            if self.filt is None:
                self.filt = OneEuro()
            p = self.filt(time.time(), p, c >= config.KP_CONF)   # steady when still, no delay when moving
            points = [p[i].round(1).tolist() if F.ok(c, i) else None for i in range(13)]
            if self.calib is not None:
                self.boxes.append(box)
                self._calibrate(p, c)
            feat = F.mlp_features(p, c, self.base)
            label = "not calibrated" if self.base is None else "uncertain"
            if feat is not None:
                if self.record:
                    self._save(feat)
                mlp = self.models.mlp
                if mlp is None:
                    label = "MLP not trained"
                else:
                    prob = mlp.predict_proba([feat])[0]
                    confidence = float(prob.max())
                    self.votes.append(str(mlp.classes_[prob.argmax()]) if confidence >= 0.6 else "uncertain")
                    label = collections.Counter(self.votes).most_common(1)[0][0]
            result = F.assess(p, c, hands, self.base, self.settings, label, *self.static)
            if result:
                self.static = (self.arm_hold.update(result["arms"][result["worst"]]["a"]),
                               self.body_hold.update(result["b"]))

        if self.viewer:   # view-only pages feed the personal dashboards; admin pages (calibrating, recording) never do
            history.record(self.cam, label, frame, points, result["final"] if result else None)
        return dict(size=[frame.shape[1], frame.shape[0]], points=points,
                    hands={k: v.round(1).tolist() for k, v in hands.items()},
                    posture=label, confidence=confidence, rula=result,
                    calibrating=len(self.calib) / CALIB_FRAMES if self.calib is not None else None,
                    calibrated=self.base is not None, recording=self.record, saved=self.saved,
                    monitoring=history.monitoring(self.cam) if self.viewer else None)