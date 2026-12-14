"""Models (shared) and Session (one per browser connection)."""
import collections, csv, os, threading, time, urllib.request
import cv2, joblib, numpy as np
from app import config, features as F

CLASSES = ["upright", "leanback", "leaning_sideways", "slouching"]
HAND_URL = ("https://storage.googleapis.com/mediapipe-models/hand_landmarker/"
            "hand_landmarker/float16/latest/hand_landmarker.task")
CALIB_FRAMES = 30

class Hold:
    """True once a score has stayed the same for STATIC_MINUTES."""
    def __init__(self):
        self.value, self.since, self.changed = None, time.time(), None

    def update(self, value):
        now = time.time()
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

    def pose(self, frame):
        """Keypoints of the largest person, or (None, None)."""
        r = self.yolo(frame, verbose=False, imgsz=480)[0]
        if r.keypoints is None or r.keypoints.conf is None or not len(r.boxes):
            return None, None
        b = r.boxes.xywh.cpu().numpy()
        i = int(np.argmax(b[:, 2] * b[:, 3]))
        return (r.keypoints.xy[i].cpu().numpy().astype(float),
                r.keypoints.conf[i].cpu().numpy())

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
    def __init__(self, models):
        self.models = models
        self.person = "p1"
        self.base = self.calib = self.record = self.smooth = None
        self.saved = 0
        self.count, self.hand_cache = 0, []
        self.votes = collections.deque(maxlen=7)
        self.settings = {}
        self.arm_hold, self.body_hold = Hold(), Hold()
        self.static = (False, False)

    def command(self, msg):
        cmd = msg.get("cmd")
        if cmd == "settings":
            values = msg.get("values", {})
            self.settings = {k: int(v) for k, v in values.items() if k in config.MANUAL}
        elif cmd == "calibrate":
            self.calib, self.base, self.record = [], None, None
            self.votes.clear()
        elif cmd == "record":
            label = msg.get("label")
            self.record = label if label in CLASSES else None
            self.saved = 0
        elif cmd == "person":
            self.person = str(msg.get("id", ""))[:20] or "p1"
            self.base = self.calib = self.record = None  # new person, new baseline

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
        with self.models.lock:
            p, c = self.models.pose(frame)
            self.count += 1
            if p is not None and self.count % 2 == 1:   # hand model every 2nd frame
                self.hand_cache = self.models.find_hands(frame)
        hands = match_hands(self.hand_cache, p, c) if p is not None else {}

        label, confidence, result, points = "no person", None, None, []
        if p is not None:
            if self.smooth is not None:
                keep = (self.smooth[1] >= config.KP_CONF) & (c >= config.KP_CONF)
                # adaptive: steady when still, quick to follow when moving
                move = np.linalg.norm(p - self.smooth[0], axis=1, keepdims=True)
                alpha = np.clip(move / 30, 0.3, 1.0)
                p[keep] = (alpha * p + (1 - alpha) * self.smooth[0])[keep]
            self.smooth = (p.copy(), c.copy())
            points = [p[i].round(1).tolist() if F.ok(c, i) else None for i in range(13)]
            if self.calib is not None:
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

        return dict(size=[frame.shape[1], frame.shape[0]], points=points,
                    hands={k: v.round(1).tolist() for k, v in hands.items()},
                    posture=label, confidence=confidence, rula=result,
                    calibrating=len(self.calib) / CALIB_FRAMES if self.calib is not None else None,
                    calibrated=self.base is not None, recording=self.record, saved=self.saved)