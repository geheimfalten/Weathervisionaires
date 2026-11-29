"""python -m weathervisionaires  ->  starts the local server and opens the browser."""
from __future__ import annotations

import argparse
import logging
import threading
import webbrowser

import uvicorn

from .app import create_app
from .config import load_settings


def main() -> None:
    ap = argparse.ArgumentParser(prog="weathervisionaires", description="3D satellite weather for Europe")
    ap.add_argument("--port", type=int)
    ap.add_argument("--host")
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--no-poller", action="store_true", help="serve cached data only")
    args = ap.parse_args()
    overrides = {k: v for k, v in (("port", args.port), ("host", args.host)) if v}
    if args.no_browser:
        overrides["open_browser"] = False
    settings = load_settings(**overrides)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    app = create_app(settings, start_poller=not args.no_poller)
    url = f"http://{settings.host}:{settings.port}/"
    print(f"Weathervisionaires running at {url}")
    if settings.open_browser:
        threading.Timer(1.5, lambda: webbrowser.open(url)).start()
    uvicorn.run(app, host=settings.host, port=settings.port, log_level="warning")


if __name__ == "__main__":
    main()
