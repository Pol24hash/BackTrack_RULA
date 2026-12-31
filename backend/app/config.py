import os

MODELS_DIR = os.getenv("MODELS_DIR", "/data/models")
DATA_DIR = os.getenv("DATA_DIR", "/data/dataset")
os.makedirs(MODELS_DIR, exist_ok=True)
os.makedirs(DATA_DIR, exist_ok=True)
YOLO_WEIGHTS = os.path.join(MODELS_DIR, "yolo11n-pose.pt")  # or your own .pt
HAND_MODEL = os.path.join(MODELS_DIR, "hand_landmarker.task")
MLP_MODEL = os.path.join(MODELS_DIR, "posture_mlp.joblib")
DATASET = os.path.join(DATA_DIR, "dataset.csv")
SNAPSHOT_DIR = os.path.join(DATA_DIR, "snapshots")   # pictures of bad posture, shown only to the person sitting there

# CCTV stream addresses: channel 1, 2, 3, 4. Leave CAMERA_URL empty to use the browser webcam.
CAMERA_URLS = [u.strip() for u in (os.getenv("CAMERA_URL", ""), os.getenv("CAMERA_URL_2", ""),
                                   os.getenv("CAMERA_URL_3", ""), os.getenv("CAMERA_URL_4", "")) if u.strip()]

YOLO_IMGSZ = 352       # pose model input size: bigger = more accurate but slower (try 480, 640)
HAND_EVERY = 3         # run the hand model on every Nth analysed picture
STREAM_FPS = 6        # most pictures per second sent to the page

KP_CONF = 0.4          # minimum keypoint confidence
NEUTRAL_TOL = 5        # degrees treated as 0 for wrist and trunk
SIDE_BEND_TOL = 10     # degrees of tilt that adds +1
STATIC_MINUTES = 10    # same posture this long adds +1 muscle use

# Personal dashboard history (see history.py)
POSTURE_DEBOUNCE = 3   # seconds a new posture must last before it counts as a change
SESSION_GAP = 900      # seconds without a reading that end a session in the session log (a break or leaving the seat)
POSTURE_GAP = 15       # seconds without a reading that end the current posture period
LIVE_SECONDS = 10      # a reading newer than this is shown as "right now"
SNAPSHOT_AFTER = 10    # a bad posture that lasts this many seconds gets one saved picture

# Things one camera cannot judge reliably: set them by hand
MANUAL = dict(wrist_twist=1, wrist_midline=0, shoulder_raised=0, abducted=0,
              arm_supported=0, neck_twist=0, trunk_twist=0, legs=1, load=0,
              arm_repeated=0, body_repeated=0, back_supported=0)
# Trunk score used when the hips are hidden (shown as ASSUMED on screen)
ASSUMED_TRUNK = 1
TIMEZONE = os.environ.get("TZ") or "Asia/Manila"   # the clock that schedules and breaks are read in (TZ in docker-compose.yml)

# Cloud copy in Supabase (see supabase/README.md). Leave SUPABASE_URL empty to run without it.
SUPABASE_URL = (os.environ.get("SUPABASE_URL") or "").strip().rstrip("/")
SUPABASE_KEY = (os.environ.get("SUPABASE_SECRET_KEY") or "").strip()   # the secret / service_role key: it stays on this computer
SNAPSHOT_KEEP_DAYS = int(os.environ.get("SNAPSHOT_KEEP_DAYS") or 90)   # pictures older than this are deleted from the cloud
CLOUD_EVERY = 20          # seconds between upload rounds
LOGIN_DOMAIN = "backtrack.local"   # a PWA login is username@backtrack.local, so people log in with their username
