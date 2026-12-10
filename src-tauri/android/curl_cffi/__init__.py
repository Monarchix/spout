"""Stand-in for curl_cffi on Android, where curl-impersonate is not built.

Plain `requests` underneath: no browser TLS fingerprint. The version is below
what yt-dlp accepts, so yt-dlp skips it and uses its own handlers.
"""
__version__ = "0.0.0"
from . import requests  # noqa: E402,F401
