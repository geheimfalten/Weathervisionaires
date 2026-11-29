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
    configure_logging(settings.data_dir)
    log = logging.getLogger("weathervisionaires")
    app = create_app(settings, start_poller=not args.no_poller)
    url = f"http://{settings.host}:{settings.port}/"
    print(f"Weathervisionaires running at {url}  (log: {settings.data_dir / 'server.log'})")
    log.info("starting on %s, products=%s", url, settings.cloud_products)
    if settings.open_browser:
        threading.Timer(1.5, lambda: webbrowser.open(url)).start()
    try:
        uvicorn.run(app, host=settings.host, port=settings.port, log_level="warning")
    except SystemExit as e:  # uvicorn exits like this e.g. when the port is already in use
        log.error("server stopped (exit code %s) - is port %s already in use?", e.code, settings.port)
        raise
    except BaseException:
        log.exception("server crashed")
        raise
    finally:
        log.info("server stopped")


def configure_logging(data_dir) -> None:
    """Console + rotating file log in data/server.log (1 MB x 3), so unexpected exits leave a trace."""
    from logging.handlers import RotatingFileHandler
    fmt = logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s")
    root = logging.getLogger()
    root.setLevel(logging.INFO)
    console = logging.StreamHandler()
    console.setFormatter(fmt)
    root.addHandler(console)
    try:
        data_dir.mkdir(parents=True, exist_ok=True)
        fh = RotatingFileHandler(data_dir / "server.log", maxBytes=1_000_000, backupCount=3, encoding="utf-8")
        fh.setFormatter(fmt)
        root.addHandler(fh)
    except OSError as e:
        root.warning("no log file: %s", e)


if __name__ == "__main__":
    main()
