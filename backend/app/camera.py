"""Reads the DVR's RTSP stream in a background thread and keeps only the newest frame."""
import os, threading, time
os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp")
import cv2

class Camera:
    def __init__(self, url):
        self.url = url
        self.frame, self.seq, self.ts = None, 0, 0.0
        self.status = "Connecting to the camera..."
        self.cond = threading.Condition()
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self):
        while True:
            cap = cv2.VideoCapture(self.url, cv2.CAP_FFMPEG,
                                   [cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, 5000,
                                    cv2.CAP_PROP_READ_TIMEOUT_MSEC, 5000])
            if not cap.isOpened():
                self.status = "Cannot open the camera. Check the address, user, password and cable."
                cap.release()
                time.sleep(3)
                continue
            self.status = "ok"
            fails = 0
            while fails < 5:
                got, frame = cap.read()
                if not got:
                    fails += 1
                    time.sleep(0.05)
                    continue
                fails = 0
                with self.cond:
                    self.frame, self.seq, self.ts = frame, self.seq + 1, time.time()
                    self.cond.notify_all()
            cap.release()
            self.status = "Lost the camera stream. Reconnecting..."
            time.sleep(2)

    def wait_new(self, last, timeout=1.0):
        """Wait for a frame newer than `last`. Returns (seq, frame), or (last, None)."""
        with self.cond:
            self.cond.wait_for(lambda: self.seq != last, timeout)
            if self.seq != last:
                return self.seq, self.frame
            return last, None