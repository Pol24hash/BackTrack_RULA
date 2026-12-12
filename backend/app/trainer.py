import csv, os
import joblib, numpy as np
from sklearn.metrics import classification_report
from sklearn.model_selection import LeaveOneGroupOut, cross_val_predict
from sklearn.neural_network import MLPClassifier
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from app import config
from app.engine import CLASSES

def train():
    if not os.path.exists(config.DATASET):
        raise ValueError("No data yet. Record all 4 postures first.")
    with open(config.DATASET) as fh:
        rows = list(csv.reader(fh))[1:]
    groups = np.array([r[0] for r in rows])
    y = np.array([r[1] for r in rows])
    X = np.array([r[2:] for r in rows], dtype=float)
    missing = [k for k in CLASSES if k not in y]
    if missing:
        raise ValueError("Still need data for: " + ", ".join(missing))
    model = make_pipeline(StandardScaler(),
                          MLPClassifier((32, 16), alpha=1e-3, max_iter=1000, random_state=42))
    if len(set(groups)) >= 2:
        pred = cross_val_predict(model, X, y, groups=groups, cv=LeaveOneGroupOut())
        report = "Tested on people left out of training:\n" + classification_report(y, pred, zero_division=0)
    else:
        report = "Only one participant, so no accuracy is reported."
    model.fit(X, y)
    joblib.dump(model, config.MLP_MODEL)
    return f"Trained on {len(rows)} frames.\n{report}"