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
from app.engine.fit_parser import CYCLING_SUBTYPES, classify_activity_type, extract_fit_sport_meta
from app.engine.fusion import (
    batch_merge_overlaps,
    detect_overlap_pairs,
    merge_activity_pair,
    unmerge_activity,
)
from app.engine.ingest import _write_parquet, auto_pair_calendar, ingest_file, toggle_activity_gcj02
from app.engine.metrics import (
    MMP_DURATIONS,
    clean_activity_streams,
    compute_best_interval_chips,
    compute_cumulative_hr,
    compute_decoupling_detail,
    compute_extended_metrics,
    compute_hr_histogram,
    compute_np,
    compute_power_histogram,
    compute_quadrant_analysis,
    compute_skyline,
    detect_intervals,
    lttb_indices,
    summarize_activity,
)

router = APIRouter(prefix="/api/activities", tags=["activities"])


class ActivityPatch(BaseModel):
    title: str | None = None
    activity_type: str | None = None
    gear_bike_id: int | None = None


class GcjToggleRequest(BaseModel):
    coord_corrected: bool | None = None
    coord_mode: str | None = None


class MergeActivityRequest(BaseModel):
    activity_a_id: int
    activity_b_id: int
    primary_id: int | None = None
    gps_source: int | None = None
    power_source: int | None = None
    hr_source: int | None = None
    cadence_source: int | None = None
    altitude_source: int | None = None
    title: str | None = None
    activity_type: str | None = None


class BatchMergeRequest(BaseModel):
    pairs: list[list[int]] | None = None
    window_min: int | None = None


class TrainerSample(BaseModel):
    elapsed_sec: int
    power: float | None = None
    heart_rate: float | None = None
    cadence: float | None = None
    speed_mps: float | None = None
    distance_m: float | None = None


class TrainerRecordRequest(BaseModel):
    title: str | None = None
    device_name: str | None = None
    activity_type: str = "indoor_trainer"
    start_time: str | None = None
    samples: list[TrainerSample]


class IntervalEditItem(BaseModel):
    index: int | None = None
    type: str = "WORK"
    label: str
    start_sec: int
    end_sec: int


class IntervalsSaveRequest(BaseModel):
    intervals: list[IntervalEditItem] | None = None
    reset: bool = False


class CleanActivityRequest(BaseModel):
    fix_power_spikes: bool = False
    max_power_w: float | None = None
    fix_hr_spikes: bool = False
    max_hr_bpm: int | None = None
    ignore_parts: list[dict[str, Any]] | None = None
    crop_start_sec: int | None = None
    crop_end_sec: int | None = None


class ExtractWorkoutRequest(BaseModel):
    title: str | None = None
    category: str = "threshold"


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


class BatchActivityRequest(BaseModel):
    ids: list[int]
    action: str  # delete | set_type
    activity_type: str | None = None


@router.post("/batch")
def batch_activities(payload: BatchActivityRequest):
    """Bulk actions for Intervals.icu-style multi-select activity table."""
    if not payload.ids:
        return {"status": "ok", "affected": 0}
    db = get_db()
    placeholders = ",".join("?" for _ in payload.ids)
    with db.connect() as conn:
        if payload.action == "delete":
            cur = conn.execute(
                f"UPDATE activities SET record_status = 'deleted' WHERE id IN ({placeholders})",
                payload.ids,
            )
            return {"status": "ok", "action": "delete", "affected": cur.rowcount}
        if payload.action == "set_type" and payload.activity_type:
            sport = "cycling" if payload.activity_type in CYCLING_SUBTYPES else payload.activity_type
            cur = conn.execute(
                f"UPDATE activities SET sport_type = ?, activity_type = ? WHERE id IN ({placeholders})",
                [sport, payload.activity_type, *payload.ids],
            )
            return {"status": "ok", "action": "set_type", "affected": cur.rowcount}
    raise HTTPException(status_code=400, detail="不支持的批量操作或缺少参数")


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
        activity_type_rows = conn.execute(
            """
            SELECT COALESCE(NULLIF(TRIM(activity_type), ''), 'outdoor_cycling') AS at, COUNT(*) AS cnt
            FROM activities
            WHERE record_status = 'active'
            GROUP BY at
            ORDER BY cnt DESC, at ASC
            """
        ).fetchall()

    items = []
    for r in rows:
        d = dict(r)
        sky: list[dict[str, Any]] = []
        if d.get("skyline_json"):
            try:
                sky = json.loads(d["skyline_json"])
            except Exception:
                sky = []
        d["skyline"] = sky
        d.pop("skyline_json", None)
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
            "activity_types": [{"value": r["at"], "count": r["cnt"]} for r in activity_type_rows],
        },
    }


@router.post("/reclassify")
def reclassify_activities():
    """Re-inspect archived FIT headers, titles, devices, and GPS presence to classify cycling subtypes."""
    db = get_db()
    updated = 0
    breakdown: dict[str, int] = {}
    with db.connect() as conn:
        rows = conn.execute(
            """
            SELECT id, title, sport_type, activity_type, device_name, raw_file_path, start_lat, start_lng
            FROM activities
            WHERE record_status = 'active'
            """
        ).fetchall()
        for r in rows:
            raw_sport = r["sport_type"] or ""
            sub_sport = ""
            sport_name = ""
            dev = r["device_name"] or ""
            raw_path_str = r["raw_file_path"] or ""
            if raw_path_str and raw_path_str.lower().endswith(".fit"):
                fp = Path(raw_path_str)
                if fp.exists():
                    try:
                        meta = extract_fit_sport_meta(fp)
                        if meta["raw_sport"]:
                            raw_sport = meta["raw_sport"]
                        sub_sport = meta["sub_sport"]
                        sport_name = meta["sport_name"]
                        if not dev and meta["device_name"]:
                            dev = meta["device_name"]
                    except Exception:
                        pass
            has_gps = r["start_lat"] is not None and r["start_lng"] is not None
            is_trainer = (r["activity_type"] or "") in ("indoor_trainer", "indoor_cycling")
            new_sport, new_act = classify_activity_type(
                raw_sport=raw_sport,
                sub_sport=sub_sport,
                sport_name=sport_name,
                title=r["title"] or "",
                device_name=dev,
                has_gps=has_gps,
                is_trainer=is_trainer,
            )
            breakdown[new_act] = breakdown.get(new_act, 0) + 1
            if new_sport != r["sport_type"] or new_act != r["activity_type"]:
                conn.execute(
                    "UPDATE activities SET sport_type = ?, activity_type = ? WHERE id = ?",
                    (new_sport, new_act, r["id"]),
                )
                updated += 1

    return {
        "status": "ok",
        "total": len(rows),
        "updated": updated,
        "breakdown": breakdown,
    }


@router.get("/overlaps")
def get_overlap_pairs(window_min: int | None = Query(default=None, ge=1, le=60)):
    """Return all detected dual-recorded overlapping activity pairs with smart fusion recommendations."""
    db = get_db()
    pairs = detect_overlap_pairs(db, window_min=window_min)
    return {
        "count": len(pairs),
        "window_min": window_min or int(db.get_setting("merge_window_minutes", "10") or "10"),
        "pairs": pairs,
    }


@router.post("/merge")
def merge_activities_endpoint(payload: MergeActivityRequest):
    """Fuse a pair of overlapping activities into one 1Hz merged activity."""
    db = get_db()
    try:
        return merge_activity_pair(
            db,
            activity_a_id=payload.activity_a_id,
            activity_b_id=payload.activity_b_id,
            primary_id=payload.primary_id,
            gps_source=payload.gps_source,
            power_source=payload.power_source,
            hr_source=payload.hr_source,
            cadence_source=payload.cadence_source,
            altitude_source=payload.altitude_source,
            title=payload.title,
            activity_type=payload.activity_type,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/merge-batch")
def batch_merge_activities_endpoint(payload: BatchMergeRequest | None = None):
    """One-click batch smart merge for all (or selected) overlapping pairs."""
    db = get_db()
    pair_tuples: list[tuple[int, int]] | None = None
    win: int | None = None
    if payload is not None:
        win = payload.window_min
        if payload.pairs is not None:
            pair_tuples = [(int(p[0]), int(p[1])) for p in payload.pairs if len(p) == 2]
    return batch_merge_overlaps(db, pairs=pair_tuples, window_min=win)


@router.post("/record-trainer")
def record_trainer_session(payload: TrainerRecordRequest):
    """Save a live Web Bluetooth indoor trainer recording directly into Labolab as a 1Hz Parquet activity."""
    import hashlib
    from datetime import datetime, timezone
    import pandas as pd

    if not payload.samples or len(payload.samples) < 5:
        raise HTTPException(status_code=400, detail="训练记录时间过短（至少需要 5 秒有效采样）")

    db = get_db()
    if payload.start_time:
        try:
            start_dt = datetime.fromisoformat(payload.start_time.replace("Z", "+00:00"))
            if start_dt.tzinfo is not None:
                start_dt = start_dt.astimezone(timezone.utc).replace(tzinfo=None)
        except ValueError:
            start_dt = datetime.now()
    else:
        start_dt = datetime.now()

    t0 = int(start_dt.replace(tzinfo=timezone.utc).timestamp())
    rows = []
    cum_dist = 0.0
    for s in payload.samples:
        spd = float(s.speed_mps) if s.speed_mps is not None else np.nan
        if s.distance_m is not None:
            cum_dist = float(s.distance_m)
        elif not np.isnan(spd) and spd > 0:
            cum_dist += spd
        rows.append(
            {
                "timestamp": t0 + int(s.elapsed_sec),
                "elapsed_sec": int(s.elapsed_sec),
                "lat": np.nan,
                "lng": np.nan,
                "altitude": np.nan,
                "distance": cum_dist,
                "speed": spd,
                "power": float(s.power) if s.power is not None else np.nan,
                "heart_rate": float(s.heart_rate) if s.heart_rate is not None else np.nan,
                "cadence": float(s.cadence) if s.cadence is not None else np.nan,
                "lr_balance": np.nan,
                "temperature": np.nan,
            }
        )

    df = pd.DataFrame(rows).sort_values("elapsed_sec").drop_duplicates(subset=["elapsed_sec"], keep="last").reset_index(drop=True)
    profile = db.get_effective_profile(start_dt.date())
    summary = summarize_activity(df, profile, sport_type="cycling")

    title = (payload.title or "").strip() or f"骑行台训练 {start_dt.strftime('%m-%d %H:%M')}"
    device_name = (payload.device_name or "").strip() or "LABOLAB BLE Trainer"
    act_type = payload.activity_type if payload.activity_type in CYCLING_SUBTYPES else "indoor_trainer"
    file_hash = hashlib.sha256(
        f"trainer:{start_dt.isoformat()}:{len(df)}:{summary['moving_time_sec']}:{summary['avg_power']}".encode("utf-8")
    ).hexdigest()

    with db.connect() as conn:
        bike_row = conn.execute(
            "SELECT id FROM bikes WHERE is_retired = 0 ORDER BY is_default DESC, id ASC LIMIT 1"
        ).fetchone()
        bike_id = bike_row["id"] if bike_row else None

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
                gear_bike_id, mmp_json, zones_json
            ) VALUES (
                ?, '', '', ?,
                'cycling', ?, 'active', ?, 0, 'wgs84',
                ?, ?, ?, ?,
                0, 0, ?, ?,
                ?, ?, ?, ?, ?, ?,
                ?, ?, ?,
                ?, ?, ?, ?, ?, ?,
                ?, ?, ?
            )
            """,
            (
                file_hash,
                title,
                act_type,
                device_name,
                start_dt.strftime("%Y-%m-%d %H:%M:%S"),
                summary["elapsed_time_sec"],
                summary["moving_time_sec"],
                summary["distance_m"],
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
                json.dumps(summary["mmp"]),
                json.dumps(summary["zones"]),
            ),
        )
        act_id = int(cur.lastrowid)
        parquet_path = db.paths.parquet_dir / start_dt.strftime("%Y") / f"act_{act_id}.parquet"
        _write_parquet(df, parquet_path)
        conn.execute("UPDATE activities SET parquet_file_path = ? WHERE id = ?", (str(parquet_path), act_id))
        auto_pair_calendar(conn, act_id, start_dt, summary["moving_time_sec"], "cycling")

    return {
        "status": "saved",
        "activity_id": act_id,
        "title": title,
        "tss": summary["tss"],
        "normalized_power": summary["normalized_power"],
        "avg_hr": summary["avg_hr"],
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
    d["merged_from"] = json.loads(d["merged_from_json"]) if d.get("merged_from_json") else None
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
def get_activity_analysis(
    activity_id: int,
    exclude_warmup_pct: float = Query(default=0.0, ge=0.0, le=0.25),
):
    """Intervals.icu-style comprehensive single-ride analysis package."""
    from datetime import date, timedelta

    db = get_db()
    with db.connect() as conn:
        row = conn.execute(
            """
            SELECT id, parquet_file_path, ftp_snapshot, weight_snapshot, mmp_json,
                   zones_json, start_time, custom_intervals_json, ignore_parts_json
            FROM activities WHERE id = ?
            """,
            (activity_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="活动不存在")

        profile = db.get_effective_profile(str(row["start_time"])[:10])
        act_mmp = json.loads(row["mmp_json"]) if row["mmp_json"] else {}
        act_zones = json.loads(row["zones_json"]) if row["zones_json"] else {"power": [], "hr": []}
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

    intervals: list[dict[str, Any]] = []
    is_custom_intervals = False
    extended_metrics: dict[str, Any] = {}
    power_histogram: list[dict[str, Any]] = []
    hr_histogram: list[dict[str, Any]] = []
    cumulative_hr: list[dict[str, Any]] = []
    decoupling_detail: dict[str, Any] = {"available": False}
    quadrant: dict[str, Any] = {"available": False}

    ftp_w = float(row["ftp_snapshot"] or profile.get("ftp_w") or 250.0)
    weight_kg = float(row["weight_snapshot"] or profile.get("weight_kg") or 68.0)
    lthr = profile.get("lthr")

    p_path = Path(row["parquet_file_path"])
    if p_path.exists():
        df = pq.read_table(str(p_path)).to_pandas()
        if row["custom_intervals_json"]:
            try:
                intervals = json.loads(row["custom_intervals_json"])
                is_custom_intervals = True
            except Exception:
                intervals = detect_intervals(df, ftp_w, weight_kg)
        else:
            intervals = detect_intervals(df, ftp_w, weight_kg)

        p_arr = df["power"].to_numpy(dtype=np.float64) if "power" in df.columns else np.array([])
        h_arr = df["heart_rate"].to_numpy(dtype=np.float64) if "heart_rate" in df.columns else np.array([])
        c_arr = df["cadence"].to_numpy(dtype=np.float64) if "cadence" in df.columns else np.array([])

        extended_metrics = compute_extended_metrics(df, ftp_w, lthr, act_zones)
        power_histogram = compute_power_histogram(p_arr, ftp_w, bin_size=10)
        hr_histogram = compute_hr_histogram(h_arr, lthr, bin_size=5)
        cumulative_hr = compute_cumulative_hr(h_arr)
        decoupling_detail = compute_decoupling_detail(p_arr, h_arr, exclude_warmup_pct=exclude_warmup_pct)
        quadrant = compute_quadrant_analysis(p_arr, c_arr, ftp_w)

    return {
        "intervals": intervals,
        "is_custom_intervals": is_custom_intervals,
        "best_interval_chips": compute_best_interval_chips(intervals),
        "extended_metrics": extended_metrics,
        "power_histogram": power_histogram,
        "hr_histogram": hr_histogram,
        "cumulative_hr": cumulative_hr,
        "decoupling_detail": decoupling_detail,
        "quadrant": quadrant,
        "ignore_parts": json.loads(row["ignore_parts_json"]) if row["ignore_parts_json"] else [],
        "power_curve": {
            "durations": MMP_DURATIONS,
            "activity_mmp": act_mmp,
            "best_90d_mmp": best_90d,
            "best_all_mmp": best_all,
            "pr_durations": pr_durations,
        },
    }


def _recompute_interval_stats(df, items: list[IntervalEditItem], ftp_w: float, weight_kg: float) -> list[dict[str, Any]]:
    elapsed = df["elapsed_sec"].to_numpy(dtype=np.int64)
    p_raw = df["power"].fillna(0.0).to_numpy(dtype=np.float64) if "power" in df.columns else np.zeros(len(df))
    hr_raw = df["heart_rate"].to_numpy(dtype=np.float64) if "heart_rate" in df.columns else np.full(len(df), np.nan)
    cad_raw = df["cadence"].to_numpy(dtype=np.float64) if "cadence" in df.columns else np.full(len(df), np.nan)
    dist = df["distance"].ffill().fillna(0.0).to_numpy(dtype=np.float64) if "distance" in df.columns else np.zeros(len(df))
    alt = df["altitude"].interpolate(limit_direction="both").to_numpy(dtype=np.float64) if "altitude" in df.columns else np.full(len(df), np.nan)

    out: list[dict[str, Any]] = []
    sorted_items = sorted(items, key=lambda x: (x.start_sec, x.end_sec))
    for idx, it in enumerate(sorted_items, start=1):
        mask = (elapsed >= it.start_sec) & (elapsed <= it.end_sec)
        pos = np.where(mask)[0]
        if len(pos) < 2:
            continue
        s, e = int(pos[0]), int(pos[-1])
        dur = max(1, int(elapsed[e] - elapsed[s] + 1))
        p_seg = p_raw[s : e + 1]
        h_seg = hr_raw[s : e + 1]
        c_seg = cad_raw[s : e + 1]
        avg_p = round(float(np.mean(p_seg)), 1)
        np_p = compute_np(p_seg) or avg_p
        pct_ftp = round((avg_p / ftp_w) * 100.0, 1) if ftp_w > 0 else 0.0
        wkg = round(avg_p / weight_kg, 2) if weight_kg > 0 else None
        avg_hr = int(round(float(np.nanmean(h_seg)))) if not np.all(np.isnan(h_seg)) else None
        max_hr = int(round(float(np.nanmax(h_seg)))) if not np.all(np.isnan(h_seg)) else None
        valid_c = c_seg[(~np.isnan(c_seg)) & (c_seg > 0)]
        avg_cad = int(round(float(np.mean(valid_c)))) if len(valid_c) > 0 else None
        d_m = round(float(dist[e] - dist[s]), 1)
        elev_d = round(float(alt[e] - alt[s]), 1) if not (np.isnan(alt[e]) or np.isnan(alt[s])) else 0.0
        out.append(
            {
                "index": idx,
                "type": it.type.upper() if it.type.upper() in ("WORK", "RECOVERY") else "WORK",
                "label": it.label.strip() or f"分段 #{idx}",
                "start_sec": int(elapsed[s]),
                "end_sec": int(elapsed[e]),
                "duration_sec": dur,
                "distance_m": d_m,
                "elevation_delta_m": elev_d,
                "avg_power": avg_p,
                "normalized_power": round(np_p, 1),
                "pct_ftp": pct_ftp,
                "w_per_kg": wkg,
                "avg_hr": avg_hr,
                "max_hr": max_hr,
                "avg_cadence": avg_cad,
                "decoupling_pct": None,
            }
        )
    return out


@router.put("/{activity_id}/intervals")
def save_activity_intervals(activity_id: int, payload: IntervalsSaveRequest):
    db = get_db()
    with db.connect() as conn:
        row = conn.execute(
            "SELECT parquet_file_path, ftp_snapshot, weight_snapshot FROM activities WHERE id = ?",
            (activity_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="活动不存在")
        if payload.reset:
            conn.execute("UPDATE activities SET custom_intervals_json = NULL WHERE id = ?", (activity_id,))
            return {"status": "reset"}
        if not payload.intervals:
            raise HTTPException(status_code=400, detail="请提供至少一个分段")

    p_path = Path(row["parquet_file_path"])
    if not p_path.exists():
        raise HTTPException(status_code=404, detail="Parquet 文件不存在")
    df = pq.read_table(str(p_path)).to_pandas()
    rebuilt = _recompute_interval_stats(
        df,
        payload.intervals,
        float(row["ftp_snapshot"] or 250.0),
        float(row["weight_snapshot"] or 68.0),
    )
    with db.connect() as conn:
        conn.execute(
            "UPDATE activities SET custom_intervals_json = ? WHERE id = ?",
            (json.dumps(rebuilt, ensure_ascii=False), activity_id),
        )
    return {"status": "ok", "count": len(rebuilt), "intervals": rebuilt}


@router.post("/{activity_id}/clean")
def clean_activity_endpoint(activity_id: int, payload: CleanActivityRequest):
    """Fix power/HR spikes, ignore faulty sensor parts, or crop activity and recompute metrics."""
    db = get_db()
    with db.connect() as conn:
        row = conn.execute(
            "SELECT * FROM activities WHERE id = ?",
            (activity_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="活动不存在")
        act = dict(row)

    p_path = Path(act["parquet_file_path"])
    if not p_path.exists():
        raise HTTPException(status_code=404, detail="Parquet 文件不存在")

    df = pq.read_table(str(p_path)).to_pandas()
    crop_range = (
        (payload.crop_start_sec, payload.crop_end_sec)
        if (payload.crop_start_sec is not None and payload.crop_end_sec is not None and payload.crop_end_sec > payload.crop_start_sec)
        else None
    )
    cleaned_df, stats = clean_activity_streams(
        df,
        fix_power_spikes=payload.fix_power_spikes,
        max_power_w=payload.max_power_w,
        fix_hr_spikes=payload.fix_hr_spikes,
        max_hr_bpm=payload.max_hr_bpm,
        ignore_parts=payload.ignore_parts,
        crop_range=crop_range,
    )
    if cleaned_df.empty:
        raise HTTPException(status_code=400, detail="清洗后数据为空，已中止")

    profile = db.get_effective_profile(str(act["start_time"])[:10])
    # Respect indoor FTP when cleaning indoor activities
    if act.get("activity_type") in ("indoor_trainer", "virtual_ride") and profile.get("indoor_ftp_w"):
        profile = dict(profile)
        profile["ftp_w"] = float(profile["indoor_ftp_w"])

    summary = summarize_activity(cleaned_df, profile, sport_type=act.get("sport_type") or "cycling")
    _write_parquet(cleaned_df, p_path)
    skyline = compute_skyline(cleaned_df["power"].to_numpy(dtype=np.float64), float(summary["ftp_snapshot"] or 250.0))

    existing_ignores = json.loads(act["ignore_parts_json"]) if act.get("ignore_parts_json") else []
    if payload.ignore_parts:
        existing_ignores.extend(payload.ignore_parts)

    with db.connect() as conn:
        conn.execute(
            """
            UPDATE activities SET
                elapsed_time_sec = ?, moving_time_sec = ?, distance_m = ?,
                elevation_gain_m = ?, elevation_loss_m = ?, avg_speed_mps = ?, max_speed_mps = ?,
                avg_power = ?, normalized_power = ?, max_power = ?,
                intensity_factor = ?, tss = ?, tss_source = ?,
                variability_index = ?, efficiency_factor = ?, aerobic_decoupling_pct = ?,
                avg_hr = ?, max_hr = ?, avg_cadence = ?, calories_kj = ?,
                mmp_json = ?, zones_json = ?, skyline_json = ?,
                ignore_parts_json = ?, custom_intervals_json = NULL
            WHERE id = ?
            """,
            (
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
                json.dumps(summary["mmp"]),
                json.dumps(summary["zones"]),
                json.dumps(skyline),
                json.dumps(existing_ignores, ensure_ascii=False),
                activity_id,
            ),
        )
    return {"status": "ok", "stats": stats, "summary": {"avg_power": summary["avg_power"], "max_power": summary["max_power"], "tss": summary["tss"]}}


@router.post("/{activity_id}/extract-workout")
def extract_workout_from_activity(activity_id: int, payload: ExtractWorkoutRequest):
    """Reverse-extract an activity's intervals into a reusable structured workout in workouts_library."""
    from app.engine.workout_dsl import estimate_workout_load, parse_dsl

    db = get_db()
    with db.connect() as conn:
        row = conn.execute(
            "SELECT title, parquet_file_path, ftp_snapshot, weight_snapshot, custom_intervals_json, start_time FROM activities WHERE id = ?",
            (activity_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="活动不存在")

    ftp_w = float(row["ftp_snapshot"] or 250.0)
    weight_kg = float(row["weight_snapshot"] or 68.0)
    if row["custom_intervals_json"]:
        intervals = json.loads(row["custom_intervals_json"])
    else:
        p_path = Path(row["parquet_file_path"])
        if not p_path.exists():
            raise HTTPException(status_code=404, detail="Parquet 文件不存在")
        df = pq.read_table(str(p_path)).to_pandas()
        intervals = detect_intervals(df, ftp_w, weight_kg)

    if not intervals:
        raise HTTPException(status_code=400, detail="该活动缺少功率分段，无法提取课表")

    dsl_lines: list[str] = []
    for iv in intervals[:24]:
        dur = max(15, int(round(iv["duration_sec"] / 5.0) * 5))
        pct = max(40, min(180, int(round(iv.get("pct_ftp") or 65))))
        m, s = divmod(dur, 60)
        t_str = f"{m}m" if s == 0 else (f"{dur}s" if m == 0 else f"{m}m{s}s")
        cad = f" {iv['avg_cadence']}rpm" if iv.get("avg_cadence") else ""
        dsl_lines.append(f"- {iv.get('label', 'Step')} {t_str} {pct}%{cad}")

    dsl_text = "\n".join(dsl_lines)
    profile = db.get_effective_profile(str(row["start_time"])[:10])
    p_zones = json.loads(profile.get("power_zones_json") or "[55,75,90,105,120,150,999]")
    steps_doc, _ = parse_dsl(dsl_text, p_zones)
    est = estimate_workout_load(steps_doc, ftp_w)
    title = (payload.title or f"提取自: {row['title']}").strip()

    with db.connect() as conn:
        cur = conn.execute(
            """
            INSERT INTO workouts_library (title, category, is_builtin, dsl_text, steps_json, duration_sec, estimated_np, estimated_if, estimated_tss)
            VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?)
            """,
            (
                title,
                payload.category,
                dsl_text,
                json.dumps(steps_doc, ensure_ascii=False),
                est["duration_sec"],
                est["estimated_np"],
                est["estimated_if"],
                est["estimated_tss"],
            ),
        )
        new_id = int(cur.lastrowid)
    return {"id": new_id, "title": title, "dsl_text": dsl_text, "estimated_tss": est["estimated_tss"]}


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
        at = payload.activity_type.strip()
        if at == "indoor_cycling":
            at = "indoor_trainer"
        updates.append("activity_type = ?")
        params.append(at)
        if at in CYCLING_SUBTYPES:
            inferred_sport = "cycling"
        elif at in ("running", "swimming", "walking", "hiking", "strength"):
            inferred_sport = at
        else:
            inferred_sport = "other"
        updates.append("sport_type = ?")
        params.append(inferred_sport)
    if payload.gear_bike_id is not None:
        updates.append("gear_bike_id = ?")
        params.append(payload.gear_bike_id)
    if not updates:
        return {"status": "noop"}
    params.append(activity_id)
    with db.connect() as conn:
        conn.execute(f"UPDATE activities SET {', '.join(updates)} WHERE id = ?", params)
    return {"status": "ok"}


@router.post("/{activity_id}/unmerge")
def unmerge_activity_endpoint(activity_id: int):
    """Reversibly split a fused activity back into its original source activities."""
    db = get_db()
    try:
        return unmerge_activity(db, activity_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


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
