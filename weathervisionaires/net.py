"""Shared HTTP session with timeouts and a small retry policy."""
from __future__ import annotations

import threading

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

from .config import USER_AGENT


def _new_session() -> requests.Session:
    s = requests.Session()
    s.headers["User-Agent"] = USER_AGENT
    retry = Retry(total=3, backoff_factor=1.5, status_forcelist=(429, 500, 503, 504), allowed_methods=("GET",))
    adapter = HTTPAdapter(max_retries=retry, pool_maxsize=8)
    s.mount("https://", adapter)
    s.mount("http://", adapter)
    return s


class ThreadSession:
    """requests.Session is not thread-safe, and every poller task runs in its own thread: sharing one
    connection pool caused broken TLS reads. This gives each thread its own session."""

    def __init__(self):
        self._local = threading.local()

    def get(self, url, **kw) -> requests.Response:
        if not hasattr(self._local, "s"):
            self._local.s = _new_session()
        return self._local.s.get(url, **kw)


def make_session() -> ThreadSession:
    return ThreadSession()


def get(session: requests.Session, url: str, timeout: float = 60, **kw) -> requests.Response:
    r = session.get(url, timeout=timeout, **kw)
    r.raise_for_status()
    return r
