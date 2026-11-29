"""Regular lat/lon grids. Internally every array is north-up: row 0 is the northernmost row."""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True)
class Grid:
    west: float   # cell edges in degrees
    south: float
    east: float
    north: float
    nx: int
    ny: int

    @classmethod
    def from_centers(cls, lons: np.ndarray, lats: np.ndarray) -> "Grid":
        lons = np.asarray(lons, dtype=np.float64)
        lats = np.asarray(lats, dtype=np.float64)
        dlon = (lons[-1] - lons[0]) / (len(lons) - 1)
        dlat = abs(lats[-1] - lats[0]) / (len(lats) - 1)
        lo, hi = min(lats[0], lats[-1]), max(lats[0], lats[-1])
        return cls(
            west=round(float(lons[0] - dlon / 2), 6), south=round(float(lo - dlat / 2), 6),
            east=round(float(lons[-1] + dlon / 2), 6), north=round(float(hi + dlat / 2), 6),
            nx=len(lons), ny=len(lats),
        )

    @property
    def dlon(self) -> float:
        return (self.east - self.west) / self.nx

    @property
    def dlat(self) -> float:
        return (self.north - self.south) / self.ny

    def lon_centers(self) -> np.ndarray:
        return self.west + (np.arange(self.nx) + 0.5) * self.dlon

    def lat_centers(self) -> np.ndarray:
        """North-up: first value is the northernmost cell centre."""
        return self.north - (np.arange(self.ny) + 0.5) * self.dlat

    def mesh(self) -> tuple[np.ndarray, np.ndarray]:
        lon, lat = np.meshgrid(self.lon_centers(), self.lat_centers())
        return lat, lon

    def index(self, lat: float, lon: float) -> tuple[int, int] | None:
        col = int(np.floor((lon - self.west) / self.dlon))
        row = int(np.floor((self.north - lat) / self.dlat))
        if 0 <= row < self.ny and 0 <= col < self.nx:
            return row, col
        return None

    def wms_bbox_130(self) -> str:
        """BBOX for WMS 1.3.0 with CRS=EPSG:4326 (axis order lat,lon), built from cell edges."""
        return f"{self.south:.6f},{self.west:.6f},{self.north:.6f},{self.east:.6f}"

    def to_json(self) -> dict:
        return {
            "width": self.nx, "height": self.ny, "png_row0": "north",
            "dlon": round(self.dlon, 8), "dlat": round(self.dlat, 8),
            "edges": {"west": self.west, "south": self.south, "east": self.east, "north": self.north},
        }

    @classmethod
    def from_json(cls, d: dict) -> "Grid":
        e = d["edges"]
        return cls(e["west"], e["south"], e["east"], e["north"], d["width"], d["height"])


# Wider Europe domain for raw L1C products and wind (0.03 deg like the DWD product)
EUROPE_WIDE = Grid(west=-30.0, south=30.0, east=45.0, north=72.0, nx=2500, ny=1400)
