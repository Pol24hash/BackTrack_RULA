"""Talks to the Dahua DVR over its HTTP (CGI) interface using the same login as the RTSP address."""
import os, re, urllib.error, urllib.parse, urllib.request
from app import config

# Settings the page may CHANGE. Anything else is read-only. Telnet/SSH are deliberately not here.
WRITABLE = {"General", "Locales", "NTP", "Encode", "Snap", "VideoWidget", "VideoColor", "Record",
            "RecordMode", "Network", "RTSP", "Onvif", "Holiday", "VideoInSharpness", "VideoInDenoise",
            "VideoInOptions", "VideoImageControl"}
NAME = re.compile(r"^[A-Za-z0-9_]{1,40}$")
KEY = re.compile(r"^[A-Za-z0-9_.\[\]]{1,200}$")

class DvrError(Exception):
    pass

def _target():
    raw = os.getenv("DVR_URL") or (config.CAMERA_URLS[0] if config.CAMERA_URLS else "")
    u = urllib.parse.urlparse(raw)
    if not u.hostname:
        raise DvrError("No DVR address: set CAMERA_URL (or DVR_URL) in .env")
    base = os.getenv("DVR_HTTP_URL") or f"http://{u.hostname}"
    return base.rstrip("/"), urllib.parse.unquote(u.username or ""), urllib.parse.unquote(u.password or "")

def _call(path, **params):
    base, user, pw = _target()
    url = f"{base}{path}?" + urllib.parse.urlencode(params, quote_via=urllib.parse.quote, safe="[].:")
    mgr = urllib.request.HTTPPasswordMgrWithDefaultRealm()
    mgr.add_password(None, base, user, pw)
    opener = urllib.request.build_opener(urllib.request.HTTPDigestAuthHandler(mgr), urllib.request.HTTPBasicAuthHandler(mgr))
    try:
        with opener.open(url, timeout=8) as r:
            return r.read()
    except urllib.error.HTTPError as e:
        raise DvrError("The DVR rejected the login (401)" if e.code == 401 else f"The DVR answered HTTP {e.code}")
    except (urllib.error.URLError, OSError) as e:
        raise DvrError(f"Cannot reach the DVR at {base}: {getattr(e, 'reason', e)}")

def _parse(data):
    out = {}
    for line in data.decode("utf-8", "replace").splitlines():
        if "=" in line:
            k, v = line.split("=", 1)
            out[k.strip().removeprefix("table.")] = v.strip()
    return out

def _need_ok(data):
    text = data.decode("utf-8", "replace").strip()
    if not text.startswith("OK"):
        raise DvrError(f"The DVR refused the change: {text[:200] or 'no answer'}")

def info():
    return {**_parse(_call("/cgi-bin/magicBox.cgi", action="getSystemInfo")),
            **_parse(_call("/cgi-bin/magicBox.cgi", action="getSoftwareVersion"))}

def get_config(name):
    if not NAME.match(name):
        raise DvrError("Bad setting name")
    values = _parse(_call("/cgi-bin/configManager.cgi", action="getConfig", name=name))
    if not values:
        raise DvrError(f"The DVR has no setting called '{name}' (names differ between models)")
    return values

def set_config(name, changes, confirm_network=False):
    if name not in WRITABLE:
        raise DvrError(f"'{name}' can only be viewed here, not changed")
    if name == "Network" and not confirm_network:
        raise DvrError("Network changes need confirmation")
    if not changes:
        raise DvrError("Nothing to change")
    for k, v in changes.items():
        if not KEY.match(k) or not (k.startswith(name + ".") or k.startswith(name + "[")):
            raise DvrError(f"Bad setting key: {k[:60]}")
        if len(str(v)) > 200 or "\n" in str(v):
            raise DvrError(f"Bad value for {k[:60]}")
    _need_ok(_call("/cgi-bin/configManager.cgi", action="setConfig", **{k: str(v) for k, v in changes.items()}))

def get_time():
    return _parse(_call("/cgi-bin/global.cgi", action="getCurrentTime")).get("result", "")

def set_time(text):
    if not re.match(r"^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$", text):
        raise DvrError("Time must look like 2026-12-17 14:30:00")
    _need_ok(_call("/cgi-bin/global.cgi", action="setCurrentTime", time=text))

def snapshot(channel):
    if not 1 <= int(channel) <= 32:
        raise DvrError("Bad channel")
    data = _call("/cgi-bin/snapshot.cgi", channel=int(channel))
    if data[:2] != b"\xff\xd8":
        raise DvrError("The DVR did not return a picture")
    return data
