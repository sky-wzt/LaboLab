"""End-to-end activity ingestion pipeline:
- SHA-256 deduplication via `ingested_files`
- Whitelist-based GCJ-02 -> WGS-84 coordinate normalization (and reversible toggle)
- Parquet 1Hz persistence via PyArrow
- SQLite metadata, climbs, and automatic Calendar pairing
"""
from __future__ import annotations

import hashlib
import json
import shutil
from datetime import datetime
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq

from app.db.database import Database
from app.engine.fit_parser import parse_activity_file
from app.engine.geo_coords import (
    convert_arrays_gcj02_to_wgs84,
    convert_arrays_wgs84_to_gcj02,
    simplify_polyline,
)
from app.engine.metrics import summarize_activity


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _matches_gcj02_whitelist(device_name: str, filename: str, db: Database) -> bool:
    raw = db.get_setting("gcj02_whitelist", "[]")
    try:
        items = json.loads(raw)
    except json.JSONDecodeError:
        items = []
    haystack = f"{device_name} {filename}".lower()
    return any(str(kw).strip().lower() in haystack for kw in items if str(kw).strip())


def _write_parquet(df: pd.DataFrame, parquet_path: Path) -> None:
    parquet_path.parent.mkdir(parents=True, exist_ok=True)
    cols = [
        "timestamp",
        "elapsed_sec",
        "lat",
        "lng",
        "altitude",
        "distance",
        "speed",
        "power",
        "heart_rate",
        "cadence",
        "lr_balance",
        "temperature",
        "w_prime_bal",
    ]
    out = pd.DataFrame()
    for c in cols:
        out[c] = df[c] if c in df.columns else np.nan
    table = pa.Table.from_pandas(out, preserve_index=False)
    pq.write_table(table, str(parquet_path), compression="snappy")


def _extract_geo_summary(df: pd.DataFrame) -> dict[str, Any]:
    valid = df.dropna(subset=["lat", "lng"])
    if valid.empty:
        return {
            "start_lat": None,
            "start_lng": None,
            "bbox_min_lat": None,
            "bbox_max_lat": None,
            "bbox_min_lng": None,
            "bbox_max_lng": None,
            "simplified_polyline": None,
        }
    pts = list(zip(valid["lat"].astype(float).tolist(), valid["lng"].astype(float).tolist()))
    return {
        "start_lat": float(pts[0][0]),
        "start_lng": float(pts[0][1]),
        "bbox_min_lat": float(valid["lat"].min()),
        "bbox_max_lat": float(valid["lat"].max()),
        "bbox_min_lng": float(valid["lng"].min()),
        "bbox_max_lng": float(valid["lng"].max()),
        "simplified_polyline": json.dumps(simplify_polyline(pts)),
    }


def _default_title(start_time: datetime, activity_type: str, fallback_stem: str) -> str:
    h = start_time.hour
    period = "晨骑" if 5 <= h < 11 else "午间骑行" if 11 <= h < 14 else "下午骑行" if 14 <= h < 18 else "夜骑"
    if activity_type == "indoor_trainer":
        return f"骑行台训练 {start_time.strftime('%m-%d')}"
    if activity_type == "virtual_ride":
        return f"虚拟骑行 {start_time.strftime('%m-%d')}"
    if activity_type == "mountain_biking":
        return f"山地骑行 {start_time.strftime('%m-%d')}"
    if activity_type == "gravel_cycling":
        return f"砾石骑行 {start_time.strftime('%m-%d')}"
    if activity_type == "tt_triathlon":
        return f"计时赛训练 {start_time.strftime('%m-%d')}"
    if activity_type == "commute_cycling":
        return f"通勤骑行 {start_time.strftime('%m-%d')}"
    if activity_type == "ebike_ride":
        return f"电助力骑行 {start_time.strftime('%m-%d')}"
    if activity_type == "running":
        return f"跑步记录 {start_time.strftime('%m-%d')}"
    return f"{period} {start_time.strftime('%m-%d')}" if fallback_stem.isdigit() else fallback_stem


def auto_pair_calendar(conn, activity_id: int, start_time: datetime, moving_sec: int, sport_type: str) -> None:
    if sport_type != "cycling":
        return
    d_str = start_time.strftime("%Y-%m-%d")
    candidates = conn.execute(
        """
        SELECT id, planned_duration_sec FROM calendar_items
        WHERE target_date = ? AND item_type = 'workout' AND linked_activity_id IS NULL
        """,
        (d_str,),
    ).fetchall()
    if not candidates:
        return
    best = min(candidates, key=lambda r: abs(int(r["planned_duration_sec"] or 0) - moving_sec))
    conn.execute(
        "UPDATE calendar_items SET linked_activity_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        (activity_id, best["id"]),
    )


def ingest_file(
    db: Database,
    source_path: Path,
    original_filename: str | None = None,
    force_gcj02: bool | None = None,
    calendar_item_id: int | None = None,
    coord_mode: str | None = None,
) -> dict[str, Any]:
    fname = original_filename or source_path.name
    file_hash = sha256_file(source_path)

    with db.connect() as conn:
        existing = conn.execute(
            "SELECT activity_id, ingest_status FROM ingested_files WHERE file_hash = ?",
            (file_hash,),
        ).fetchone()
        if existing:
            return {
                "status": "duplicate",
                "activity_id": existing["activity_id"],
                "message": f"文件已存在（去重状态: {existing['ingest_status']}）",
            }

    df, meta = parse_activity_file(source_path)
    start_time: datetime = meta["start_time"]
    device_name: str = meta["device_name"]
    sport_type: str = meta["sport_type"]
    activity_type: str = meta["activity_type"]

    if coord_mode in ("wgs84", "gcj02_to_wgs84", "wgs84_to_gcj02"):
        resolved_mode = coord_mode
    else:
        should_correct = (
            force_gcj02
            if force_gcj02 is not None
            else _matches_gcj02_whitelist(device_name, fname, db)
        )
        resolved_mode = "gcj02_to_wgs84" if should_correct else "wgs84"

    if not df["lat"].isna().all():
        if resolved_mode == "gcj02_to_wgs84":
            new_lat, new_lng = convert_arrays_gcj02_to_wgs84(
                df["lat"].to_numpy(dtype=np.float64), df["lng"].to_numpy(dtype=np.float64)
            )
            df["lat"] = new_lat
            df["lng"] = new_lng
        elif resolved_mode == "wgs84_to_gcj02":
            new_lat, new_lng = convert_arrays_wgs84_to_gcj02(
                df["lat"].to_numpy(dtype=np.float64), df["lng"].to_numpy(dtype=np.float64)
            )
            df["lat"] = new_lat
            df["lng"] = new_lng

    profile = db.get_effective_profile(start_time.date())
    summary = summarize_activity(df, profile, sport_type=sport_type)
    geo = _extract_geo_summary(df)

    # Archive immutable raw file
    raw_subdir = db.paths.raw_dir / start_time.strftime("%Y") / start_time.strftime("%m")
    raw_subdir.mkdir(parents=True, exist_ok=True)
    raw_dest = raw_subdir / f"{file_hash[:12]}_{Path(fname).name}"
    shutil.copy2(source_path, raw_dest)

    title = meta.get("title") or _default_title(start_time, activity_type, Path(fname).stem)

    with db.connect() as conn:
        # Pick default bike for cycling
        bike_id = None
        if sport_type == "cycling":
            bike_row = conn.execute(
                "SELECT id FROM bikes WHERE is_retired = 0 ORDER BY is_default DESC, id ASC LIMIT 1"
            ).fetchone()
            if bike_row:
                bike_id = bike_row["id"]

        cur = conn.execute(
            """
            INSERT INTO activities (
                file_hash, raw_file_path, parquet_file_path, title,
                sport_type, activity_type, record_status, device_name, coord_corrected, coord_mode,
                start_time, elapsed_time_sec, moving_time_sec, distance_m,
                elevation_gain_m, elevation_loss_m, avg_speed_mps, max_speed_mps,
                avg_power, normalized_power, max_power, intensity_factor, tss, tss_source,
                variability_index, efficiency_factor, aerobic_decoupling_pct,
                avg_hr, max_hr, avg_cadence, calories_kj, ftp_snapshot, weight_snapshot,
                gear_bike_id, start_lat, start_lng, bbox_min_lat, bbox_max_lat,
                bbox_min_lng, bbox_max_lng, simplified_polyline, mmp_json, zones_json
            ) VALUES (
                ?, ?, ?, ?,
                ?, ?, 'active', ?, ?, ?,
                ?, ?, ?, ?,
                ?, ?, ?, ?,
                ?, ?, ?, ?, ?, ?,
                ?, ?, ?,
                ?, ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?
            )
            """,
            (
                file_hash,
                str(raw_dest),
                "",
                title,
                sport_type,
                activity_type,
                device_name,
                1 if resolved_mode != "wgs84" else 0,
                resolved_mode,
                start_time.strftime("%Y-%m-%d %H:%M:%S"),
                summary["elapsed_time_sec"],
                summary["moving_time_sec"],
                summary["distance_m"],
                summary["elevation_gain_m"],
                summary["elevation_loss_m"],
                summary["avg_speed_mps"],
                summary["max_speed_mps"],
                summary["avg_power"],
                summary["normalized_power"],
                summary["max_power"],
                summary["intensity_factor"],
                summary["tss"],
                summary["tss_source"],
                summary["variability_index"],
                summary["efficiency_factor"],
                summary["aerobic_decoupling_pct"],
                summary["avg_hr"],
                summary["max_hr"],
                summary["avg_cadence"],
                summary["calories_kj"],
                summary["ftp_snapshot"],
                summary["weight_snapshot"],
                bike_id,
                geo["start_lat"],
                geo["start_lng"],
                geo["bbox_min_lat"],
                geo["bbox_max_lat"],
                geo["bbox_min_lng"],
                geo["bbox_max_lng"],
                geo["simplified_polyline"],
                json.dumps(summary["mmp"]),
                json.dumps(summary["zones"]),
            ),
        )
        act_id = int(cur.lastrowid)
        parquet_path = db.paths.parquet_dir / start_time.strftime("%Y") / f"act_{act_id}.parquet"
        _write_parquet(df, parquet_path)

        conn.execute(
            "UPDATE activities SET parquet_file_path = ? WHERE id = ?",
            (str(parquet_path), act_id),
        )
        conn.execute(
            """
            INSERT INTO ingested_files (file_hash, original_filename, raw_file_path, activity_id, ingest_status)
            VALUES (?, ?, ?, ?, 'active')
            """,
            (file_hash, fname, str(raw_dest), act_id),
        )

        for c in summary["climbs"]:
            conn.execute(
                """
                INSERT INTO climbs (
                    activity_id, start_sec, end_sec, distance_m, elevation_gain_m,
                    avg_grade_pct, max_grade_pct, avg_power, w_per_kg, vam, avg_hr,
                    start_lat, start_lng, end_lat, end_lng
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    act_id,
                    c["start_sec"],
                    c["end_sec"],
                    c["distance_m"],
                    c["elevation_gain_m"],
                    c["avg_grade_pct"],
                    c["max_grade_pct"],
                    c["avg_power"],
                    c["w_per_kg"],
                    c["vam"],
                    c["avg_hr"],
                    c["start_lat"],
                    c["start_lng"],
                    c["end_lat"],
                    c["end_lng"],
                ),
            )

        if calendar_item_id:
            conn.execute(
                "UPDATE calendar_items SET linked_activity_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                (act_id, calendar_item_id),
            )
        else:
            auto_pair_calendar(conn, act_id, start_time, summary["moving_time_sec"], sport_type)

    return {"status": "ingested", "activity_id": act_id, "title": title}


def toggle_activity_gcj02(
    db: Database,
    activity_id: int,
    enable_gcj02: bool | None = None,
    coord_mode: str | None = None,
) -> dict[str, Any]:
    """Reversibly re-parse raw file and apply 3-mode GPS rectification:
    - 'wgs84': raw standard WGS-84
    - 'gcj02_to_wgs84': Chinese GCJ-02 -> WGS-84
    - 'wgs84_to_gcj02': iGPSPORT reverse offset (WGS-84 -> GCJ-02)
    """
    mode = coord_mode or ("gcj02_to_wgs84" if enable_gcj02 else "wgs84")
    if mode not in ("wgs84", "gcj02_to_wgs84", "wgs84_to_gcj02"):
        mode = "wgs84"

    with db.connect() as conn:
        row = conn.execute("SELECT * FROM activities WHERE id = ?", (activity_id,)).fetchone()
        if not row:
            raise KeyError("Activity not found")
        raw_path = Path(row["raw_file_path"])
        parquet_path = Path(row["parquet_file_path"])
        if not raw_path.exists():
            raise FileNotFoundError("原始归档文件不存在，无法执行可逆纠偏")

    df, meta = parse_activity_file(raw_path)
    if not df["lat"].isna().all():
        if mode == "gcj02_to_wgs84":
            new_lat, new_lng = convert_arrays_gcj02_to_wgs84(
                df["lat"].to_numpy(dtype=np.float64), df["lng"].to_numpy(dtype=np.float64)
            )
            df["lat"], df["lng"] = new_lat, new_lng
        elif mode == "wgs84_to_gcj02":
            new_lat, new_lng = convert_arrays_wgs84_to_gcj02(
                df["lat"].to_numpy(dtype=np.float64), df["lng"].to_numpy(dtype=np.float64)
            )
            df["lat"], df["lng"] = new_lat, new_lng

    profile = db.get_effective_profile(meta["start_time"].date())
    summarize_activity(df, profile, sport_type=row["sport_type"])
    geo = _extract_geo_summary(df)
    _write_parquet(df, parquet_path)

    is_corrected = 1 if mode != "wgs84" else 0
    with db.connect() as conn:
        conn.execute(
            """
            UPDATE activities SET
                coord_corrected = ?,
                coord_mode = ?,
                start_lat = ?, start_lng = ?,
                bbox_min_lat = ?, bbox_max_lat = ?,
                bbox_min_lng = ?, bbox_max_lng = ?,
                simplified_polyline = ?
            WHERE id = ?
            """,
            (
                is_corrected,
                mode,
                geo["start_lat"],
                geo["start_lng"],
                geo["bbox_min_lat"],
                geo["bbox_max_lat"],
                geo["bbox_min_lng"],
                geo["bbox_max_lng"],
                geo["simplified_polyline"],
                activity_id,
            ),
        )
    return {"activity_id": activity_id, "coord_corrected": bool(is_corrected), "coord_mode": mode}
