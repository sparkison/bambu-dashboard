"""Client for Bambu Lab's (unofficial, reverse-engineered) cloud HTTP API.

All calls are blocking; callers run them in a worker thread.
"""
import logging
import time
from typing import Any

from curl_cffi import requests as http

log = logging.getLogger(__name__)


class CloudError(Exception):
    pass


class AuthExpired(CloudError):
    pass


class BambuCloud:
    def __init__(self, api_url: str, token: str | None = None):
        self.api_url = api_url
        self.token = token

    def _session(self) -> http.Session:
        # Browser TLS fingerprint: Cloudflare in front of the API rejects some clients.
        s = http.Session(impersonate="chrome")
        if self.token:
            s.headers["Authorization"] = f"Bearer {self.token}"
        return s

    def _post(self, path: str, body: dict, url: str | None = None) -> tuple[int, dict, Any]:
        with self._session() as s:
            r = s.post(url or self.api_url + path, json=body, timeout=30)
            try:
                data = r.json()
            except ValueError:
                data = {"message": r.text[:300]}
            return r.status_code, data, r

    def get(self, path: str, params: dict | None = None) -> Any:
        if not self.token:
            raise AuthExpired("Not logged in")
        with self._session() as s:
            r = s.get(self.api_url + path, params=params, timeout=30)
        if r.status_code in (401, 403):
            raise AuthExpired(f"Bambu rejected the login token (HTTP {r.status_code})")
        if r.status_code >= 400:
            raise CloudError(f"GET {path} failed: HTTP {r.status_code} {r.text[:200]}")
        return r.json()

    # --- login -----------------------------------------------------------------------
    @staticmethod
    def _token_result(data: dict) -> dict:
        expires_in = int(data.get("expiresIn") or 7776000)
        return {"status": "ok", "token": data["accessToken"], "expires_at": int(time.time()) + expires_in}

    def login(self, email: str, password: str) -> dict:
        """Returns {"status": "ok", token, expires_at} | {"status": "verify_code"} | {"status": "tfa", tfa_key}."""
        status, data, _ = self._post("/v1/user-service/user/login", {"account": email, "password": password})
        if data.get("accessToken"):
            return self._token_result(data)
        login_type = data.get("loginType")
        if login_type == "verifyCode":
            self._post("/v1/user-service/user/sendemail/code", {"email": email, "type": "codeLogin"})
            return {"status": "verify_code"}
        if login_type == "tfa":
            return {"status": "tfa", "tfa_key": data.get("tfaKey")}
        raise CloudError(data.get("message") or data.get("error") or f"Login failed (HTTP {status})")

    def login_with_code(self, email: str, code: str) -> dict:
        status, data, _ = self._post("/v1/user-service/user/login", {"account": email, "code": code})
        if data.get("accessToken"):
            return self._token_result(data)
        raise CloudError(data.get("message") or data.get("error") or f"Verification failed (HTTP {status})")

    def login_with_tfa(self, tfa_key: str, code: str) -> dict:
        status, data, r = self._post(
            "", {"tfaKey": tfa_key, "tfaCode": code}, url="https://bambulab.com/api/sign-in/tfa"
        )
        token = r.cookies.get("token")
        if token:
            return {"status": "ok", "token": token, "expires_at": int(time.time()) + 7776000}
        raise CloudError(data.get("message") or f"Two-factor login failed (HTTP {status})")

    # --- data ------------------------------------------------------------------------
    def devices(self) -> list[dict]:
        return self.get("/v1/iot-service/api/user/bind").get("devices") or []

    def filaments(self) -> list[dict]:
        return self.get("/v1/design-user-service/my/filament/v2").get("hits") or []

    def filament_config(self) -> dict:
        return self.get("/v1/design-user-service/filament/config")

    def tasks(self, limit: int = 100, after: str | None = None) -> tuple[int, list[dict]]:
        params: dict[str, Any] = {"limit": limit}
        if after:
            params["after"] = after
        data = self.get("/v1/user-service/my/tasks", params)
        return int(data.get("total") or 0), data.get("hits") or []
