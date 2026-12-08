"""Runtime settings. Plain pydantic model, filled from defaults, a `.env` file and WV_* environment variables."""
from __future__ import annotations

import os
from pathlib import Path

from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parent.parent
VERSION = "0.1.0"
USER_AGENT = f"Weathervisionaires/{VERSION} (local 3D weather viewer)"


class Settings(BaseModel):
    host: str = "127.0.0.1"
    port: int = 8777
    data_dir: Path = ROOT / "data"
    web_dir: Path = ROOT / "web"
    open_browser: bool = True

    poll_seconds: int = 120
    retention_hours: float = 24.0
    backfill_hours: float = 6.0
    frames_per_cycle: int = 6
    imagery_max_age_hours: float = 3.0

    # Cloud products from DWD Open Data (cloud-top height from Meteosat IR window channel)
    cloud_products: list[str] = Field(default_factory=lambda: ["mtg"])
    # EUMETView layers fetched pixel-aligned to each cloud frame (used to colour the 3D clouds)
    imagery_layers: list[str] = Field(default_factory=lambda: ["mtg_fd:rgb_geocolour"])

    radar_enabled: bool = True
    lightning_enabled: bool = True
    cells_enabled: bool = True
    wind_enabled: bool = True
    zones_enabled: bool = True      # temperature/event zones (ICON-EU) and DWD warnings
    wind_model: str = "ecmwf_ifs025"
    wind_grid_step: float = 2.0
    wind_refresh_hours: float = 6.0

    eumetsat_key: str = ""
    eumetsat_secret: str = ""
    raw_interval_minutes: int = 0  # 0 = only on demand
    raw_keep_slots: int = 0

    @property
    def raw_enabled(self) -> bool:
        return bool(self.eumetsat_key and self.eumetsat_secret)


def _read_dotenv(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return out
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        out[k.strip()] = v.strip().strip('"').strip("'")
    return out


def load_settings(**overrides) -> Settings:
    env = {**_read_dotenv(ROOT / ".env"), **os.environ}
    kw: dict = {}
    mapping = {
        "WV_HOST": "host", "WV_PORT": "port", "WV_DATA_DIR": "data_dir",
        "WV_RETENTION_HOURS": "retention_hours", "WV_BACKFILL_HOURS": "backfill_hours",
        "WV_POLL_SECONDS": "poll_seconds", "WV_RAW_INTERVAL_MINUTES": "raw_interval_minutes",
        "WV_WIND_MODEL": "wind_model",
        "EUMETSAT_CONSUMER_KEY": "eumetsat_key", "EUMETSAT_CONSUMER_SECRET": "eumetsat_secret",
    }
    for ek, field in mapping.items():
        if env.get(ek):
            kw[field] = env[ek]
    if env.get("WV_NO_BROWSER"):
        kw["open_browser"] = False
    if env.get("WV_CLOUD_PRODUCTS"):   # e.g. "mtg,msg" adds the 15-min Meteosat-10 product
        kw["cloud_products"] = [p.strip() for p in env["WV_CLOUD_PRODUCTS"].split(",") if p.strip() in ("mtg", "msg")]
    kw.update(overrides)
    return Settings(**kw)
