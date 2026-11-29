"""FastAPI application factory."""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles

from .api import build_router
from .config import Settings, load_settings
from .net import make_session
from .poller import Poller
from .store import Store

log = logging.getLogger(__name__)


def create_app(settings: Settings | None = None, session=None, start_poller: bool = True) -> FastAPI:
    settings = settings or load_settings()
    state = SimpleNamespace(settings=settings, store=Store(settings.data_dir), poller=None, raw=None)
    http = session or make_session()
    state.poller = Poller(settings, state.store, http)
    if settings.raw_enabled:
        try:
            from .raw.jobs import RawPipeline
            state.raw = RawPipeline(settings, state.store, http)
        except ImportError as e:
            log.warning("raw L1C pipeline unavailable (pip install -r requirements-raw.txt): %s", e)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if start_poller:
            state.poller.start()
            if state.raw:
                state.raw.start()
        yield
        state.poller.stop()
        if state.raw:
            state.raw.stop()

    app = FastAPI(title="Weathervisionaires", lifespan=lifespan)
    app.state.wv = state
    app.add_middleware(GZipMiddleware, minimum_size=2000)
    @app.middleware("http")
    async def revalidate_static(request, call_next):
        response = await call_next(request)
        if not request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-cache"  # revalidate (ETag) so updated JS is picked up
        return response

    app.include_router(build_router(state))
    app.mount("/", StaticFiles(directory=settings.web_dir, html=True), name="web")
    return app
