import os

MODELS_DIR = os.getenv("MODELS_DIR", "/data/models")
DATA_DIR = os.getenv("DATA_DIR", "/data/dataset")
os.makedirs(MODELS_DIR, exist_ok=True)
os.makedirs(DATA_DIR, exist_ok=True)
YOLO_WEIGHTS = os.path.join(MODELS_DIR, "yolo11n-pose.pt")  # or your own .pt
HAND_MODEL = os.path.join(MODELS_DIR, "hand_landmarker.task")
MLP_MODEL = os.path.join(MODELS_DIR, "posture_mlp.joblib")
DATASET = os.path.join(DATA_DIR, "dataset.csv")
# CCTV stream address. Leave empty to use the browser webcam instead.
CAMERA_URL = os.getenv("CAMERA_URL", "")

KP_CONF = 0.5          # minimum keypoint confidence
NEUTRAL_TOL = 5        # degrees treated as 0 for wrist and trunk
SIDE_BEND_TOL = 10     # degrees of tilt that adds +1
STATIC_MINUTES = 10    # same score this long adds +1 muscle use

# Defaults for the on-screen task settings
MANUAL = dict(wrist_twist=1, wrist_midline=0, shoulder_raised=0,
              arm_supported=0, neck_twist=0, trunk_twist=0, legs=1, load=0,
              arm_repeated=0, body_repeated=0, back_supported=0)