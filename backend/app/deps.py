from __future__ import annotations

from app.config import DataPaths
from app.db.database import Database

_db_instance: Database | None = None


def get_db() -> Database:
    global _db_instance
    if _db_instance is None:
        _db_instance = Database(DataPaths())
    return _db_instance


def reset_db_instance() -> None:
    global _db_instance
    _db_instance = None
