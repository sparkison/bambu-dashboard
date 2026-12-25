#!/usr/bin/env python3
"""Read-only probe of the (unofficial) Bambu Lab cloud API.

Logs in with your Bambu account, then saves the raw JSON from a few
endpoints so we can see what data is available:

  bind.json            printers bound to the account
  tasks.json           recent print history (weights, times, filament mapping)
  filament_v2.json     "My filaments" (the spool inventory in Bambu Studio/Handy)
  filament_config.json filament catalog/config

Nothing is written to your account. Your password is only sent to
api.bambulab.com. Access codes are redacted in the saved files.

Usage:
  pip install requests          # or: pip install curl_cffi (better vs. Cloudflare)
  python3 tools/cloud_probe.py [output_dir]     # default: ./probe-output
"""
import getpass
import json
import os
import sys

API = "https://api.bambulab.com"

try:  # curl_cffi impersonates a browser TLS fingerprint, which Cloudflare likes better
    from curl_cffi import requests as http

    SESSION = http.Session(impersonate="chrome")
except ImportError:
    import requests as http

    SESSION = http.Session()
    SESSION.headers["User-Agent"] = "bambu-dashboard-probe/0.1"


def post(path, body, url=None):
    r = SESSION.post(url or API + path, json=body, timeout=30)
    try:
        return r.status_code, r.json(), r
    except ValueError:
        return r.status_code, {"_raw": r.text[:500]}, r


def login():
    email = input("Bambu account email: ").strip()
    password = getpass.getpass("Bambu password (not echoed): ")
    status, data, _ = post("/v1/user-service/user/login", {"account": email, "password": password})
    if data.get("accessToken"):
        return data["accessToken"]

    login_type = data.get("loginType")
    if login_type == "verifyCode":
        post("/v1/user-service/user/sendemail/code", {"email": email, "type": "codeLogin"})
        code = input("Bambu emailed you a verification code. Enter it: ").strip()
        status, data, _ = post("/v1/user-service/user/login", {"account": email, "code": code})
        if data.get("accessToken"):
            return data["accessToken"]
    elif login_type == "tfa":
        code = input("Enter your 2FA authenticator code: ").strip()
        status, data, r = post(None, {"tfaKey": data.get("tfaKey"), "tfaCode": code},
                               url="https://bambulab.com/api/sign-in/tfa")
        token = r.cookies.get("token")
        if token:
            return token

    sys.exit(f"Login failed (HTTP {status}): {json.dumps(data)[:500]}")


def redact(obj):
    if isinstance(obj, dict):
        return {k: ("<redacted>" if "access_code" in k else redact(v)) for k, v in obj.items()}
    if isinstance(obj, list):
        return [redact(v) for v in obj]
    return obj


def get(path, params=None):
    r = SESSION.get(API + path, params=params, timeout=30)
    try:
        body = r.json()
    except ValueError:
        body = {"_raw": r.text[:2000]}
    return r.status_code, redact(body)


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else "probe-output"
    os.makedirs(out, exist_ok=True)
    token = login()
    SESSION.headers["Authorization"] = f"Bearer {token}"
    print("Logged in.\n")

    endpoints = {
        "bind": ("/v1/iot-service/api/user/bind", None),
        "tasks": ("/v1/user-service/my/tasks", {"limit": 20}),
        "filament_v2": ("/v1/design-user-service/my/filament/v2", None),
        "filament_config": ("/v1/design-user-service/filament/config", None),
    }
    for name, (path, params) in endpoints.items():
        status, body = get(path, params)
        path_out = os.path.join(out, f"{name}.json")
        with open(path_out, "w") as f:
            json.dump({"status": status, "path": path, "body": body}, f, indent=1)
        print(f"{name:16} HTTP {status}  ->  {path_out}  ({len(json.dumps(body))} bytes)")

    print("\nDone. Look the files over (they contain your print history), then share them if you like.")


if __name__ == "__main__":
    main()
