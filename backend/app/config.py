"""Labolab configuration and path management."""
from __future__ import annotations

import os
import sys
from pathlib import Path

APP_VERSION = "0.1.14"
DEFAULT_HOST = os.environ.get("LABOLAB_HOST", "127.0.0.1")
DEFAULT_PORT = int(os.environ.get("LABOLAB_PORT", "8765"))


def is_frozen() -> bool:
    return getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS")


def get_project_root() -> Path:
    if is_frozen():
        return Path(sys._MEIPASS)  # type: ignore[attr-defined]
    return Path(__file__).resolve().parents[2]


def get_data_dir() -> Path:
    env_dir = os.environ.get("LABOLAB_DATA_DIR")
    if env_dir:
        base = Path(env_dir)
    elif is_frozen():
        local_app = os.environ.get("LOCALAPPDATA") or str(Path.home())
        base = Path(local_app) / "Labolab" / "labolab_data"
    else:
        base = get_project_root() / "labolab_data"
    base.mkdir(parents=True, exist_ok=True)
    return base


def get_frontend_dist_dir() -> Path | None:
    if is_frozen():
        p = Path(sys._MEIPASS) / "frontend_dist"  # type: ignore[attr-defined]
        return p if p.exists() else None
    p = get_project_root() / "frontend" / "dist"
    return p if p.exists() else None


class DataPaths:
    def __init__(self, base_dir: Path | None = None) -> None:
        self.base = base_dir or get_data_dir()
        self.db_dir = self.base / "db"
        self.db_file = self.db_dir / "labolab.db"
        self.parquet_dir = self.base / "parquet"
        self.raw_dir = self.base / "raw"
        self.inbox_dir = self.base / "inbox"
        self.tiles_dir = self.base / "tiles"

    def ensure_all(self) -> None:
        for d in (self.base, self.db_dir, self.parquet_dir, self.raw_dir, self.inbox_dir, self.tiles_dir):
            d.mkdir(parents=True, exist_ok=True)
