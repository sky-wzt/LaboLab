from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.deps import get_db

router = APIRouter(prefix="/api/settings", tags=["settings"])


class ProfileCreate(BaseModel):
    effective_date: str
    weight_kg: float
    ftp_w: float
    indoor_ftp_w: float | None = None
    cp_w: float | None = None
    w_prime_j: float = 20000.0
    max_hr: int | None = 190
    lthr: int | None = 172
    rhr: int | None = 52
    power_zones: list[float] | None = None
    hr_zones: list[float] | None = None


class SeasonItem(BaseModel):
    name: str
    start: str
    end: str


class SeasonsSaveRequest(BaseModel):
    seasons: list[SeasonItem]


class SettingsPatch(BaseModel):
    settings: dict[str, Any]


def _dir_size_bytes(path: Path) -> int:
    if not path.exists():
        return 0
    if path.is_file():
        return path.stat().st_size
    return sum(p.stat().st_size for p in path.rglob("*") if p.is_file())


@router.get("/profiles")
def list_profiles():
    db = get_db()
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT * FROM physiological_profiles ORDER BY effective_date DESC"
        ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["power_zones"] = json.loads(d.get("power_zones_json") or "[55,75,90,105,120,150,999]")
        d["hr_zones"] = json.loads(d.get("hr_zones_json") or "[68,83,94,105,999]")
        out.append(d)
    return out


@router.post("/profiles")
def upsert_profile(payload: ProfileCreate):
    db = get_db()
    p_zones = json.dumps(payload.power_zones or [55, 75, 90, 105, 120, 150, 999])
    h_zones = json.dumps(payload.hr_zones or [68, 83, 94, 105, 999])
    cp_w = payload.cp_w if payload.cp_w is not None else payload.ftp_w
    with db.connect() as conn:
        conn.execute(
            """
            INSERT INTO physiological_profiles
            (effective_date, weight_kg, ftp_w, indoor_ftp_w, cp_w, w_prime_j, max_hr, lthr, rhr, power_zones_json, hr_zones_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(effective_date) DO UPDATE SET
                weight_kg = excluded.weight_kg,
                ftp_w = excluded.ftp_w,
                indoor_ftp_w = excluded.indoor_ftp_w,
                cp_w = excluded.cp_w,
                w_prime_j = excluded.w_prime_j,
                max_hr = excluded.max_hr,
                lthr = excluded.lthr,
                rhr = excluded.rhr,
                power_zones_json = excluded.power_zones_json,
                hr_zones_json = excluded.hr_zones_json
            """,
            (
                payload.effective_date[:10],
                payload.weight_kg,
                payload.ftp_w,
                payload.indoor_ftp_w,
                cp_w,
                payload.w_prime_j,
                payload.max_hr,
                payload.lthr,
                payload.rhr,
                p_zones,
                h_zones,
            ),
        )
    return {"status": "ok", "effective_date": payload.effective_date[:10]}


@router.delete("/profiles/{profile_id}")
def delete_profile(profile_id: int):
    db = get_db()
    with db.connect() as conn:
        cnt = conn.execute("SELECT COUNT(*) AS c FROM physiological_profiles").fetchone()["c"]
        if cnt <= 1:
            raise HTTPException(status_code=400, detail="至少保留一条生理基准记录")
        conn.execute("DELETE FROM physiological_profiles WHERE id = ?", (profile_id,))
    return {"status": "deleted"}


@router.get("/system")
def get_system_settings():
    db = get_db()
    with db.connect() as conn:
        rows = conn.execute("SELECT setting_key, setting_value FROM system_settings").fetchall()
    raw = {r["setting_key"]: r["setting_value"] for r in rows}
    return {
        "settings": raw,
        "paths": {
            "data_dir": str(db.paths.base),
            "inbox_dir": str(db.paths.inbox_dir),
            "raw_dir": str(db.paths.raw_dir),
            "db_file": str(db.paths.db_file),
            "parquet_dir": str(db.paths.parquet_dir),
        },
        "storage_bytes": {
            "db": _dir_size_bytes(db.paths.db_file),
            "parquet": _dir_size_bytes(db.paths.parquet_dir),
            "raw": _dir_size_bytes(db.paths.raw_dir),
            "total": _dir_size_bytes(db.paths.base),
        },
    }


@router.patch("/system")
def update_system_settings(payload: SettingsPatch):
    db = get_db()
    with db.connect() as conn:
        for k, v in payload.settings.items():
            val_str = json.dumps(v, ensure_ascii=False) if isinstance(v, (list, dict)) else str(v)
            conn.execute(
                """
                INSERT INTO system_settings (setting_key, setting_value, updated_at)
                VALUES (?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(setting_key) DO UPDATE SET
                    setting_value = excluded.setting_value,
                    updated_at = CURRENT_TIMESTAMP
                """,
                (k, val_str),
            )
    return {"status": "ok"}


@router.get("/bikes")
def list_bikes():
    db = get_db()
    with db.connect() as conn:
        rows = conn.execute("SELECT * FROM bikes ORDER BY is_default DESC, id ASC").fetchall()
    return [dict(r) for r in rows]


@router.get("/seasons")
def get_seasons():
    db = get_db()
    raw = db.get_setting("seasons_json", "[]")
    try:
        seasons = json.loads(raw)
    except Exception:
        seasons = []
    return {"seasons": seasons}


@router.put("/seasons")
def save_seasons(payload: SeasonsSaveRequest):
    db = get_db()
    data = [{"name": s.name.strip(), "start": s.start[:10], "end": s.end[:10]} for s in payload.seasons if s.name.strip()]
    with db.connect() as conn:
        conn.execute(
            """
            INSERT INTO system_settings (setting_key, setting_value, updated_at)
            VALUES ('seasons_json', ?, CURRENT_TIMESTAMP)
            ON CONFLICT(setting_key) DO UPDATE SET
                setting_value = excluded.setting_value,
                updated_at = CURRENT_TIMESTAMP
            """,
            (json.dumps(data, ensure_ascii=False),),
        )
    return {"status": "ok", "seasons": data}
