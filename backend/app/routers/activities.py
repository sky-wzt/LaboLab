from __future__ import annotations

import json
import tempfile
from pathlib import Path
from typing import Any

import numpy as np
import pyarrow.parquet as pq
from fastapi import APIRouter, File, HTTPException, Query, UploadFile
from pydantic import BaseModel

from app.deps import get_db
from app.engine.ingest import ingest_file, toggle_activity_gcj02
from app.engine.metrics import MMP_DURATIONS, compute_np, detect_intervals, lttb_indices

router = APIRouter(prefix="/api/activities", tags=["activities"])


class ActivityPatch(BaseModel):
    title: str | None = None
    activity_type: str | None = None
    gear_bike_id: int | None = None


class GcjToggleRequest(BaseModel):
    coord_corrected: bool | None = None
    coord_mode: str | None = None


def _clean_list(arr: np.ndarray, ndigits: int = 2) -> list[float | None]:
    out: list[float | None] = []
    for v in arr:
        if v is None or (isinstance(v, float) and np.isnan(v)):
            out.append(None)
        else:
            out.append(round(float(v), ndigits))
    return out


def _detect_overlaps(activities: list[dict[str, Any]], window_min: int = 10) -> list[dict[str, Any]]:
    """Detect pairs of active activities starting within ±window_min minutes."""
    overlaps: list[dict[str, Any]] = []
    if len(activities) < 2:
        return overlaps
    from datetime import datetime

    parsed = []
    for a in activities:
        try:
            dt = datetime.fromisoformat(str(a["start_time"]).replace("Z", ""))
            parsed.append((a, dt.timestamp()))
        except ValueError:
            continue
    parsed.sort(key=lambda x: x[1])
    w_sec = window_min * 60
    for i in range(len(parsed) - 1):
        a1, t1 = parsed[i]
        a2, t2 = parsed[i + 1]
        if abs(t2 - t1) <= w_sec and a1["sport_type"] == a2["sport_type"]:
            overlaps.append(
                {
                    "activity_a": {"id": a1["id"], "title": a1["title"], "device": a1["device_name"]},
                    "activity_b": {"id": a2["id"], "title": a2["title"], "device": a2["device_name"]},
                    "diff_sec": int(abs(t2 - t1)),
                }
            )
    return overlaps


@router.post("/upload")
async def upload_activities(
    files: list[UploadFile] = File(...),
    force_gcj02: bool | None = Query(default=None),
):
    db = get_db()
    results: list[dict[str, Any]] = []
    with tempfile.TemporaryDirectory() as tmpdir:
        for uf in files:
            fname = uf.filename or "upload.fit"
            tmp_path = Path(tmpdir) / Path(fname).name
            content = await uf.read()
            tmp_path.write_bytes(content)
            try:
                res = ingest_file(db, tmp_path, original_filename=fname, force_gcj02=force_gcj02)
                res["filename"] = fname
                results.append(res)
            except Exception as exc:
                results.append({"filename": fname, "status": "error", "message": str(exc)})
    return {"results": results}


@router.get("")
def list_activities(
    sport_type: str | None = None,
    activity_type: str | None = None,
    year: str | None = None,
    device: str | None = None,
    search: str | None = None,
    limit: int = Query(default=1000, le=5000),
):
    db = get_db()
    clauses = ["a.record_status = 'active'"]
    params: list[Any] = []
    if sport_type and sport_type != "all":
        clauses.append("a.sport_type = ?")
        params.append(sport_type)
    if activity_type and activity_type != "all":
        clauses.append("a.activity_type = ?")
        params.append(activity_type)
    if year and year != "all":
        clauses.append("substr(a.start_time, 1, 4) = ?")
        params.append(year)
    if device and device != "all":
        clauses.append("COALESCE(NULLIF(TRIM(a.device_name), ''), 'Unknown') = ?")
        params.append(device)
    if search:
        clauses.append("(a.title LIKE ? OR a.device_name LIKE ?)")
        params.extend([f"%{search}%", f"%{search}%"])

    sql = f"""
        SELECT a.*, b.name AS bike_name,
               c.id AS linked_calendar_id, c.planned_tss AS linked_planned_tss
        FROM activities a
        LEFT JOIN bikes b ON a.gear_bike_id = b.id
        LEFT JOIN calendar_items c ON c.linked_activity_id = a.id
        WHERE {' AND '.join(clauses)}
        ORDER BY a.start_time DESC
        LIMIT ?
    """
    params.append(limit)
    with db.connect() as conn:
        rows = conn.execute(sql, params).fetchall()
        year_rows = conn.execute(
            """
            SELECT substr(start_time, 1, 4) AS y, COUNT(*) AS cnt
            FROM activities
            WHERE record_status = 'active' AND start_time IS NOT NULL AND length(start_time) >= 4
            GROUP BY y
            ORDER BY y DESC
            """
        ).fetchall()
        device_rows = conn.execute(
            """
            SELECT COALESCE(NULLIF(TRIM(device_name), ''), 'Unknown') AS dev, COUNT(*) AS cnt
            FROM activities
            WHERE record_status = 'active'
            GROUP BY dev
            ORDER BY cnt DESC, dev ASC
            """
        ).fetchall()
        sport_rows = conn.execute(
            """
            SELECT COALESCE(NULLIF(TRIM(sport_type), ''), 'other') AS st, COUNT(*) AS cnt
            FROM activities
            WHERE record_status = 'active'
            GROUP BY st
            ORDER BY cnt DESC, st ASC
            """
        ).fetchall()

    items = []
    for r in rows:
        d = dict(r)
        d.pop("simplified_polyline", None)
        d.pop("mmp_json", None)
        d.pop("zones_json", None)
        items.append(d)

    win = int(db.get_setting("merge_window_minutes", "10") or "10")
    return {
        "activities": items,
        "overlap_alerts": _detect_overlaps(items, win),
        "facets": {
            "years": [{"value": r["y"], "count": r["cnt"]} for r in year_rows if r["y"]],
            "devices": [{"value": r["dev"], "count": r["cnt"]} for r in device_rows],
            "sport_types": [{"value": r["st"], "count": r["cnt"]} for r in sport_rows],
        },
    }


@router.get("/{activity_id}")
def get_activity(activity_id: int):
    db = get_db()
    with db.connect() as conn:
        row = conn.execute(
            """
            SELECT a.*, b.name AS bike_name,
                   c.id AS linked_calendar_id, c.title AS linked_workout_title,
                   c.planned_tss AS linked_planned_tss, c.steps_json AS linked_steps_json
            FROM activities a
            LEFT JOIN bikes b ON a.gear_bike_id = b.id
            LEFT JOIN calendar_items c ON c.linked_activity_id = a.id
            WHERE a.id = ?
            """,
            (activity_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="未找到该活动记录")
        climbs = conn.execute(
            "SELECT * FROM climbs WHERE activity_id = ? ORDER BY start_sec ASC", (activity_id,)
        ).fetchall()

    d = dict(row)
    d["simplified_polyline"] = json.loads(d["simplified_polyline"]) if d.get("simplified_polyline") else []
    d["mmp"] = json.loads(d["mmp_json"]) if d.get("mmp_json") else {}
    d["zones"] = json.loads(d["zones_json"]) if d.get("zones_json") else {"power": [], "hr": []}
    d["linked_steps"] = json.loads(d["linked_steps_json"]) if d.get("linked_steps_json") else None
    d["climbs"] = [dict(c) for c in climbs]
    return d


@router.get("/{activity_id}/streams")
def get_activity_streams(
    activity_id: int,
    max_points: int = Query(default=1500, ge=100, le=5000),
    power_smooth: int = Query(default=3, ge=1, le=30),
):
    db = get_db()
    with db.connect() as conn:
        row = conn.execute("SELECT parquet_file_path FROM activities WHERE id = ?", (activity_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="活动不存在")
    p_path = Path(row["parquet_file_path"])
    if not p_path.exists():
        raise HTTPException(status_code=404, detail="Parquet 时序文件缺失")

    df = pq.read_table(str(p_path)).to_pandas()
    if df.empty:
        return {"count": 0, "streams": {}}

    power_raw = df["power"].to_numpy(dtype=np.float64)
    if power_smooth > 1 and not np.all(np.isnan(power_raw)):
        p_series = df["power"].rolling(window=power_smooth, min_periods=1).mean().to_numpy(dtype=np.float64)
    else:
        p_series = power_raw

    x = df["elapsed_sec"].to_numpy(dtype=np.float64)
    guide_y = p_series if not np.all(np.isnan(p_series)) else df["heart_rate"].to_numpy(dtype=np.float64)
    if np.all(np.isnan(guide_y)):
        guide_y = df["altitude"].to_numpy(dtype=np.float64)

    idx = lttb_indices(x, guide_y, threshold=max_points)
    sub = df.iloc[idx]

    return {
        "count": int(len(idx)),
        "total_1hz_points": int(len(df)),
        "streams": {
            "elapsed_sec": sub["elapsed_sec"].astype(int).tolist(),
            "distance_km": _clean_list(sub["distance"].to_numpy(dtype=np.float64) / 1000.0, 3),
            "power": _clean_list(p_series[idx], 1),
            "heart_rate": _clean_list(sub["heart_rate"].to_numpy(dtype=np.float64), 0),
            "altitude": _clean_list(sub["altitude"].to_numpy(dtype=np.float64), 1),
            "speed_kph": _clean_list(sub["speed"].to_numpy(dtype=np.float64) * 3.6, 1),
            "cadence": _clean_list(sub["cadence"].to_numpy(dtype=np.float64), 0),
            "w_prime_bal": _clean_list(sub["w_prime_bal"].to_numpy(dtype=np.float64), 0),
            "lat": _clean_list(sub["lat"].to_numpy(dtype=np.float64), 6),
            "lng": _clean_list(sub["lng"].to_numpy(dtype=np.float64), 6),
        },
    }


@router.get("/{activity_id}/analysis")
def get_activity_analysis(activity_id: int):
    """Intervals.icu-style single-ride analysis package:
    - Auto-detected WORK/RECOVERY intervals
    - Activity MMP vs 90-day & All-time best MMP (with PR flags)
    """
    from datetime import date, timedelta

    db = get_db()
    with db.connect() as conn:
        row = conn.execute(
            """
            SELECT id, parquet_file_path, ftp_snapshot, weight_snapshot, mmp_json, start_time
            FROM activities WHERE id = ?
            """,
            (activity_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="活动不存在")

        act_mmp = json.loads(row["mmp_json"]) if row["mmp_json"] else {}
        cutoff_90 = (date.today() - timedelta(days=90)).isoformat()
        all_rows = conn.execute(
            """
            SELECT id, DATE(start_time) AS d, mmp_json
            FROM activities
            WHERE record_status = 'active' AND sport_type = 'cycling' AND mmp_json IS NOT NULL
            """
        ).fetchall()

    best_90d: dict[str, float] = {}
    best_all: dict[str, float] = {}
    best_other_all: dict[str, float] = {}
    for r in all_rows:
        try:
            m = json.loads(r["mmp_json"])
        except Exception:
            continue
        for k, v in m.items():
            fv = float(v)
            if fv > best_all.get(k, 0.0):
                best_all[k] = fv
            if r["id"] != activity_id and fv > best_other_all.get(k, 0.0):
                best_other_all[k] = fv
            if r["d"] >= cutoff_90 and fv > best_90d.get(k, 0.0):
                best_90d[k] = fv

    pr_durations = [
        str(d)
        for d in MMP_DURATIONS
        if str(d) in act_mmp and float(act_mmp[str(d)]) > 0 and float(act_mmp[str(d)]) >= best_other_all.get(str(d), 0.0)
    ]

    intervals = []
    p_path = Path(row["parquet_file_path"])
    if p_path.exists():
        df = pq.read_table(str(p_path)).to_pandas()
        ftp_w = float(row["ftp_snapshot"] or 250.0)
        weight_kg = float(row["weight_snapshot"] or 68.0)
        intervals = detect_intervals(df, ftp_w, weight_kg)

    return {
        "intervals": intervals,
        "power_curve": {
            "durations": MMP_DURATIONS,
            "activity_mmp": act_mmp,
            "best_90d_mmp": best_90d,
            "best_all_mmp": best_all,
            "pr_durations": pr_durations,
        },
    }


@router.get("/{activity_id}/slice")
def get_activity_slice(
    activity_id: int,
    start_sec: int = Query(ge=0),
    end_sec: int = Query(ge=1),
):
    """High-precision 1Hz interval aggregation for chart brush selection."""
    if end_sec <= start_sec:
        raise HTTPException(status_code=400, detail="end_sec 必须大于 start_sec")
    db = get_db()
    with db.connect() as conn:
        row = conn.execute(
            "SELECT parquet_file_path, weight_snapshot, ftp_snapshot FROM activities WHERE id = ?",
            (activity_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="活动不存在")

    p_path = Path(row["parquet_file_path"])
    if not p_path.exists():
        raise HTTPException(status_code=404, detail="Parquet 文件不存在")

    df = pq.read_table(str(p_path)).to_pandas()
    seg = df[(df["elapsed_sec"] >= start_sec) & (df["elapsed_sec"] <= end_sec)]
    if seg.empty:
        raise HTTPException(status_code=400, detail="选定区间内无有效数据点")

    dur = int(seg["elapsed_sec"].iloc[-1] - seg["elapsed_sec"].iloc[0] + 1)
    dist_m = float(seg["distance"].dropna().iloc[-1] - seg["distance"].dropna().iloc[0]) if len(seg["distance"].dropna()) >= 2 else 0.0
    alt_valid = seg["altitude"].dropna()
    elev_delta = float(alt_valid.iloc[-1] - alt_valid.iloc[0]) if len(alt_valid) >= 2 else 0.0
    grade_pct = round((elev_delta / dist_m) * 100.0, 2) if dist_m >= 20 else 0.0
    vam = round((max(0.0, elev_delta) / dur) * 3600.0, 1) if dur > 0 else 0.0

    p_arr = seg["power"].to_numpy(dtype=np.float64)
    has_p = not np.all(np.isnan(p_arr))
    avg_p = round(float(np.nanmean(p_arr)), 1) if has_p else None
    np_p = compute_np(p_arr) if has_p else None
    weight = float(row["weight_snapshot"] or 68.0)
    w_per_kg = round(avg_p / weight, 2) if (avg_p is not None and weight > 0) else None

    hr_arr = seg["heart_rate"].to_numpy(dtype=np.float64)
    avg_hr = int(round(float(np.nanmean(hr_arr)))) if not np.all(np.isnan(hr_arr)) else None
    cad_arr = seg["cadence"].to_numpy(dtype=np.float64)
    valid_cad = cad_arr[(~np.isnan(cad_arr)) & (cad_arr > 0)]
    avg_cad = int(round(float(np.mean(valid_cad)))) if len(valid_cad) > 0 else None
    avg_spd_kph = round((dist_m / dur) * 3.6, 1) if dur > 0 else 0.0

    return {
        "start_sec": start_sec,
        "end_sec": end_sec,
        "duration_sec": dur,
        "distance_m": round(dist_m, 1),
        "elevation_delta_m": round(elev_delta, 1),
        "avg_grade_pct": grade_pct,
        "vam": vam,
        "avg_power": avg_p,
        "normalized_power": np_p,
        "w_per_kg": w_per_kg,
        "avg_hr": avg_hr,
        "avg_cadence": avg_cad,
        "avg_speed_kph": avg_spd_kph,
    }


@router.post("/{activity_id}/gcj02")
def toggle_gcj02(activity_id: int, payload: GcjToggleRequest):
    db = get_db()
    try:
        return toggle_activity_gcj02(
            db,
            activity_id,
            enable_gcj02=payload.coord_corrected,
            coord_mode=payload.coord_mode,
        )
    except KeyError:
        raise HTTPException(status_code=404, detail="活动不存在")
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.patch("/{activity_id}")
def patch_activity(activity_id: int, payload: ActivityPatch):
    db = get_db()
    updates: list[str] = []
    params: list[Any] = []
    if payload.title is not None:
        updates.append("title = ?")
        params.append(payload.title.strip() or "未命名活动")
    if payload.activity_type is not None:
        updates.append("activity_type = ?")
        params.append(payload.activity_type)
    if payload.gear_bike_id is not None:
        updates.append("gear_bike_id = ?")
        params.append(payload.gear_bike_id)
    if not updates:
        return {"status": "noop"}
    params.append(activity_id)
    with db.connect() as conn:
        conn.execute(f"UPDATE activities SET {', '.join(updates)} WHERE id = ?", params)
    return {"status": "ok"}


@router.delete("/{activity_id}")
def delete_activity(activity_id: int):
    """Soft-delete activity while preserving SHA-256 in ingested_files."""
    db = get_db()
    with db.connect() as conn:
        conn.execute("UPDATE activities SET record_status = 'deleted' WHERE id = ?", (activity_id,))
        conn.execute(
            "UPDATE ingested_files SET ingest_status = 'deleted' WHERE activity_id = ?",
            (activity_id,),
        )
        conn.execute(
            "UPDATE calendar_items SET linked_activity_id = NULL WHERE linked_activity_id = ?",
            (activity_id,),
        )
    return {"status": "deleted"}
