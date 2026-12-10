import inspect

import requests as _rq

from . import exceptions  # noqa: F401

Response = _rq.Response
BrowserTypeLiteral = str
_KNOWN = set(inspect.signature(_rq.Session.request).parameters) - {"self"}
# curl_cffi honours `session.timeout`; requests ignores it, so a stalled
# connection would hang the download for good.
_DEFAULT_TIMEOUT = 30


class Session(_rq.Session):
    def __init__(self, *args, impersonate=None, timeout=None, **kwargs):
        super().__init__()
        self.impersonate = impersonate
        self.timeout = timeout
        if kwargs.get("cookies") is not None:
            self.cookies.update(kwargs["cookies"])

    def request(self, method, url, *args, **kwargs):
        # curl_cffi-only options (impersonate, ...) mean nothing to requests.
        kwargs = {k: v for k, v in kwargs.items() if k in _KNOWN}
        if kwargs.get("timeout") is None:
            kwargs["timeout"] = self.timeout or _DEFAULT_TIMEOUT
        return super().request(method, url, *args, **kwargs)


def request(method, url, **kwargs):
    with Session() as s:
        return s.request(method, url, **kwargs)


def get(url, **kwargs):
    return request("GET", url, **kwargs)


def post(url, **kwargs):
    return request("POST", url, **kwargs)
