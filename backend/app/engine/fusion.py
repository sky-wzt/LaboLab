"""Dual-Source Smart Fusion Engine (Data v0.2.0):
- Detects time-overlapping dual-recorded activities (e.g. bike computer + watch)
- Recommends optimal sensor channels (GPS / Power / HR / Cadence / Altitude)
- Aligns 1Hz Parquet streams by Unix timestamp, fills gaps, recomputes all metrics & climbs
- Preserves original records & SHA-256 hashes (100% reversible unmerge, zero re-import duplicates)
"""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import pyarrow.parquet as pq

from app.db.database import Database
from app.engine.fit_parser import CYCLING_SUBTYPES
from app.engine.ingest import _extract_geo_summary, _write_parquet, auto_pair_calendar
from app.engine.metrics import summarize_activity

GENERIC_TITLES = {
    "公路骑行",
    "户外骑行",
    "山地骑行",
    "室内骑行",
    "骑行台训练",
    "骑行",
    "cycling",
    "ride",
    "road cycling",
    "indoor cycling",
    "未命名活动",
}


def _activity_completeness(a: dict[str, Any]) -> tuple[int, int, int, int]:
    has_power = 1 if (a.get("avg_power") or a.get("normalized_power")) else 0
    has_gps = 1 if (a.get("start_lat") is not None and a.get("start_lng") is not None) else 0
    has_hr = 1 if a.get("avg_hr") else 0
    has_cad = 1 if a.get("avg_cadence") else 0
    has_pq = 1 if (a.get("parquet_file_path") and Path(str(a["parquet_file_path"])).exists()) else 0
    score = has_power * 4 + has_gps * 3 + has_hr * 2 + has_cad * 1 + has_pq * 2
    return (score, has_power, has_gps, int(a.get("moving_time_sec") or 0))


def _pick_better_title(a: dict[str, Any], b: dict[str, Any], primary: dict[str, Any]) -> str:
    ta = str(a.get("title") or "").strip()
    tb = str(b.get("title") or "").strip()
    a_generic = ta.lower() in GENERIC_TITLES or len(ta) <= 4
    b_generic = tb.lower() in GENERIC_TITLES or len(tb) <= 4
    if a_generic and not b_generic:
        return tb
    if b_generic and not a_generic:
        return ta
    return str(primary.get("title") or ta or tb or "融合骑行活动")


def _pick_better_activity_type(a: dict[str, Any], b: dict[str, Any], primary: dict[str, Any]) -> str:
    ta = str(a.get("activity_type") or "outdoor_cycling")
    tb = str(b.get("activity_type") or "outdoor_cycling")
    generic = {"outdoor_cycling", "road_cycling", "other", ""}
    if ta not in generic and tb in generic:
        return ta
    if tb not in generic and ta in generic:
        return tb
    return str(primary.get("activity_type") or ta or "road_cycling")


def _brief_activity(a: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": int(a["id"]),
        "title": a["title"],
        "device_name": a.get("device_name") or "Unknown",
        "sport_type": a.get("sport_type") or "cycling",
        "activity_type": a.get("activity_type") or "outdoor_cycling",
        "start_time": a["start_time"],
        "moving_time_sec": int(a.get("moving_time_sec") or 0),
        "distance_m": float(a.get("distance_m") or 0.0),
        "elevation_gain_m": float(a.get("elevation_gain_m") or 0.0),
        "avg_power": a.get("avg_power"),
        "normalized_power": a.get("normalized_power"),
        "avg_hr": a.get("avg_hr"),
        "avg_cadence": a.get("avg_cadence"),
        "tss": a.get("tss"),
        "has_gps": bool(a.get("start_lat") is not None and a.get("start_lng") is not None),
        "has_power": bool(a.get("avg_power") or a.get("normalized_power")),
        "has_hr": bool(a.get("avg_hr")),
        "has_cadence": bool(a.get("avg_cadence")),
        "has_parquet": bool(a.get("parquet_file_path") and Path(str(a["parquet_file_path"])).exists()),
    }


def recommend_fusion_plan(a: dict[str, Any], b: dict[str, Any]) -> dict[str, Any]:
    ba = _brief_activity(a)
    bb = _brief_activity(b)
    primary = a if _activity_completeness(a) >= _activity_completeness(b) else b
    primary_id = int(primary["id"])
    secondary_id = int(b["id"]) if primary_id == int(a["id"]) else int(a["id"])

    def _pick(flag: str) -> int:
        p_has = ba[flag] if primary_id == ba["id"] else bb[flag]
        s_has = bb[flag] if primary_id == ba["id"] else ba[flag]
        if p_has:
            return primary_id
        if s_has:
            return secondary_id
        return primary_id

    alt_a = float(a.get("elevation_gain_m") or 0.0) > 0
    alt_b = float(b.get("elevation_gain_m") or 0.0) > 0
    if primary_id == ba["id"]:
        alt_src = primary_id if alt_a or not alt_b else secondary_id
    else:
        alt_src = primary_id if alt_b or not alt_a else secondary_id

    return {
        "primary_id": primary_id,
        "gps_source": _pick("has_gps"),
        "power_source": _pick("has_power"),
        "hr_source": _pick("has_hr"),
        "cadence_source": _pick("has_cadence"),
        "altitude_source": alt_src,
        "title": _pick_better_title(a, b, primary),
        "activity_type": _pick_better_activity_type(a, b, primary),
    }


def detect_overlap_pairs(db: Database, window_min: int | None = None) -> list[dict[str, Any]]:
    """Detect non-conflicting overlapping activity pairs within ±window_min minutes."""
    if window_min is None:
        window_min = int(db.get_setting("merge_window_minutes", "10") or "10")
    w_sec = max(1, window_min) * 60

    with db.connect() as conn:
        rows = conn.execute(
            """
            SELECT * FROM activities
            WHERE record_status = 'active'
            ORDER BY start_time ASC, id ASC
            """
        ).fetchall()

    parsed: list[tuple[dict[str, Any], float]] = []
    for r in rows:
        d = dict(r)
        try:
            dt = datetime.fromisoformat(str(d["start_time"]).replace("Z", ""))
            parsed.append((d, dt.timestamp()))
        except ValueError:
            continue

    pairs: list[dict[str, Any]] = []
    used_ids: set[int] = set()
    for i in range(len(parsed) - 1):
        a1, t1 = parsed[i]
        id1 = int(a1["id"])
        if id1 in used_ids:
            continue
        # Look ahead for closest matching activity within window
        best_j = None
        best_diff = None
        for j in range(i + 1, len(parsed)):
            a2, t2 = parsed[j]
            diff = abs(t2 - t1)
            if diff > w_sec:
                break
            id2 = int(a2["id"])
            if id2 in used_ids:
                continue
            if a1["sport_type"] == a2["sport_type"]:
                best_j = j
                best_diff = int(diff)
                break
        if best_j is not None and best_diff is not None:
            a2, _ = parsed[best_j]
            used_ids.add(id1)
            used_ids.add(int(a2["id"]))
            pairs.append(
                {
                    "pair_key": f"{min(id1, int(a2['id']))}_{max(id1, int(a2['id']))}",
                    "diff_sec": best_diff,
                    "activity_a": _brief_activity(a1),
                    "activity_b": _brief_activity(a2),
                    "recommended": recommend_fusion_plan(a1, a2),
                }
            )
    # Sort newest first for convenient UI review
    pairs.sort(key=lambda p: p["activity_a"]["start_time"], reverse=True)
    return pairs


def _load_parquet_df(row: dict[str, Any]) -> pd.DataFrame | None:
    p = str(row.get("parquet_file_path") or "")
    if not p:
        return None
    fp = Path(p)
    if not fp.exists():
        return None
    try:
        df = pq.read_table(str(fp)).to_pandas()
        if df.empty or "timestamp" not in df.columns:
            return None
        return df.sort_values("timestamp").drop_duplicates(subset=["timestamp"], keep="last")
    except Exception:
        return None


def _fuse_dataframes(
    df_a: pd.DataFrame,
    df_b: pd.DataFrame,
    id_a: int,
    id_b: int,
    gps_source: int,
    power_source: int,
    hr_source: int,
    cadence_source: int,
    altitude_source: int,
) -> pd.DataFrame:
    t0 = int(min(df_a["timestamp"].min(), df_b["timestamp"].min()))
    t1 = int(max(df_a["timestamp"].max(), df_b["timestamp"].max()))
    if t1 - t0 > 43200:
        t1 = t0 + 43200

    full_ts = np.arange(t0, t1 + 1, dtype=np.int64)
    ra = df_a.set_index("timestamp").reindex(full_ts)
    rb = df_b.set_index("timestamp").reindex(full_ts)

    def _pick_col(col: str, preferred_id: int) -> pd.Series:
        sa = ra[col] if col in ra.columns else pd.Series(np.nan, index=full_ts)
        sb = rb[col] if col in rb.columns else pd.Series(np.nan, index=full_ts)
        if preferred_id == id_b:
            return sb.combine_first(sa)
        return sa.combine_first(sb)

    out = pd.DataFrame({"timestamp": full_ts})
    out["elapsed_sec"] = (full_ts - t0).astype(np.int32)
    for col in ("lat", "lng", "speed", "distance"):
        out[col] = _pick_col(col, gps_source).to_numpy(dtype=np.float64)
    out["altitude"] = _pick_col("altitude", altitude_source).to_numpy(dtype=np.float64)
    for col in ("power", "lr_balance"):
        out[col] = _pick_col(col, power_source).to_numpy(dtype=np.float64)
    out["heart_rate"] = _pick_col("heart_rate", hr_source).to_numpy(dtype=np.float64)
    for col in ("cadence", "temperature"):
        out[col] = _pick_col(col, cadence_source).to_numpy(dtype=np.float64)
    out["distance"] = out["distance"].ffill().fillna(0.0)
    return out


def merge_activity_pair(
    db: Database,
    activity_a_id: int,
    activity_b_id: int,
    primary_id: int | None = None,
    gps_source: int | None = None,
    power_source: int | None = None,
    hr_source: int | None = None,
    cadence_source: int | None = None,
    altitude_source: int | None = None,
    title: str | None = None,
    activity_type: str | None = None,
) -> dict[str, Any]:
    """Fuse two overlapping activities into one new active activity, archiving both originals reversibly."""
    if activity_a_id == activity_b_id:
        raise ValueError("不能将同一条活动与自身合并")

    with db.connect() as conn:
        ra = conn.execute(
            "SELECT * FROM activities WHERE id = ? AND record_status = 'active'", (activity_a_id,)
        ).fetchone()
        rb = conn.execute(
            "SELECT * FROM activities WHERE id = ? AND record_status = 'active'", (activity_b_id,)
        ).fetchone()
    if not ra or not rb:
        raise KeyError("待合并的活动不存在或已被合并/删除")

    a = dict(ra)
    b = dict(rb)
    rec = recommend_fusion_plan(a, b)

    prim_id = primary_id if primary_id in (activity_a_id, activity_b_id) else rec["primary_id"]
    primary = a if prim_id == activity_a_id else b
    secondary = b if prim_id == activity_a_id else a

    gps_src = gps_source if gps_source in (activity_a_id, activity_b_id) else rec["gps_source"]
    pwr_src = power_source if power_source in (activity_a_id, activity_b_id) else rec["power_source"]
    hr_src = hr_source if hr_source in (activity_a_id, activity_b_id) else rec["hr_source"]
    cad_src = cadence_source if cadence_source in (activity_a_id, activity_b_id) else rec["cadence_source"]
    alt_src = altitude_source if altitude_source in (activity_a_id, activity_b_id) else rec["altitude_source"]

    final_title = (title or "").strip() or rec["title"]
    final_act_type = (activity_type or "").strip() or rec["activity_type"]
    if final_act_type == "indoor_cycling":
        final_act_type = "indoor_trainer"
    final_sport_type = (
        "cycling"
        if final_act_type in CYCLING_SUBTYPES
        else (final_act_type if final_act_type in ("running", "swimming", "walking", "hiking", "strength") else primary["sport_type"])
    )

    df_a = _load_parquet_df(a)
    df_b = _load_parquet_df(b)

    fused_df: pd.DataFrame | None = None
    if df_a is not None and df_b is not None:
        fused_df = _fuse_dataframes(
            df_a, df_b, activity_a_id, activity_b_id, gps_src, pwr_src, hr_src, cad_src, alt_src
        )
    elif df_a is not None:
        fused_df = df_a.copy()
    elif df_b is not None:
        fused_df = df_b.copy()

    # Compose combined device label
    dev_a = str(a.get("device_name") or "").strip()
    dev_b = str(b.get("device_name") or "").strip()
    if dev_a and dev_b and dev_a.lower() != dev_b.lower():
        fused_device = f"{dev_a} + {dev_b}"
    else:
        fused_device = dev_a or dev_b or "Dual-Source Fused"

    fused_hash = hashlib.sha256(
        f"fused:{min(activity_a_id, activity_b_id)}:{max(activity_a_id, activity_b_id)}:{datetime.now(timezone.utc).timestamp()}".encode("utf-8")
    ).hexdigest()

    merged_meta = {
        "source_ids": [activity_a_id, activity_b_id],
        "primary_id": prim_id,
        "channels": {
            "gps": gps_src,
            "power": pwr_src,
            "hr": hr_src,
            "cadence": cad_src,
            "altitude": alt_src,
        },
        "sources": [
            {"id": activity_a_id, "title": a["title"], "device": dev_a},
            {"id": activity_b_id, "title": b["title"], "device": dev_b},
        ],
        "merged_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S"),
    }

    gps_row = a if gps_src == activity_a_id else b
    coord_mode = gps_row.get("coord_mode") or ("gcj02_to_wgs84" if gps_row.get("coord_corrected") else "wgs84")
    coord_corrected = 1 if coord_mode != "wgs84" else 0

    if fused_df is not None:
        start_dt = datetime.fromtimestamp(int(fused_df["timestamp"].iloc[0]), tz=timezone.utc).replace(tzinfo=None)
        profile = db.get_effective_profile(start_dt.date())
        summary = summarize_activity(fused_df, profile, sport_type=final_sport_type)
        geo = _extract_geo_summary(fused_df)
        start_time_str = start_dt.strftime("%Y-%m-%d %H:%M:%S")
        mmp_json = json.dumps(summary["mmp"])
        zones_json = json.dumps(summary["zones"])
        climbs_list = summary["climbs"]
    else:
        start_time_str = str(primary["start_time"])
        start_dt = datetime.fromisoformat(start_time_str.replace("Z", ""))
        summary = {
            "elapsed_time_sec": max(int(a.get("elapsed_time_sec") or 0), int(b.get("elapsed_time_sec") or 0)),
            "moving_time_sec": max(int(a.get("moving_time_sec") or 0), int(b.get("moving_time_sec") or 0)),
            "distance_m": float(gps_row.get("distance_m") or primary.get("distance_m") or 0.0),
            "elevation_gain_m": float((a if alt_src == activity_a_id else b).get("elevation_gain_m") or 0.0),
            "elevation_loss_m": float((a if alt_src == activity_a_id else b).get("elevation_loss_m") or 0.0),
            "avg_speed_mps": float(gps_row.get("avg_speed_mps") or primary.get("avg_speed_mps") or 0.0),
            "max_speed_mps": float(gps_row.get("max_speed_mps") or primary.get("max_speed_mps") or 0.0),
            "avg_power": (a if pwr_src == activity_a_id else b).get("avg_power"),
            "normalized_power": (a if pwr_src == activity_a_id else b).get("normalized_power"),
            "max_power": (a if pwr_src == activity_a_id else b).get("max_power"),
            "intensity_factor": primary.get("intensity_factor") or secondary.get("intensity_factor"),
            "tss": primary.get("tss") if primary.get("tss") is not None else secondary.get("tss"),
            "tss_source": primary.get("tss_source") or secondary.get("tss_source") or "none",
            "variability_index": primary.get("variability_index") or secondary.get("variability_index"),
            "efficiency_factor": primary.get("efficiency_factor") or secondary.get("efficiency_factor"),
            "aerobic_decoupling_pct": primary.get("aerobic_decoupling_pct") or secondary.get("aerobic_decoupling_pct"),
            "avg_hr": (a if hr_src == activity_a_id else b).get("avg_hr"),
            "max_hr": (a if hr_src == activity_a_id else b).get("max_hr"),
            "avg_cadence": (a if cad_src == activity_a_id else b).get("avg_cadence"),
            "calories_kj": primary.get("calories_kj") or secondary.get("calories_kj"),
            "ftp_snapshot": primary.get("ftp_snapshot") or secondary.get("ftp_snapshot"),
            "weight_snapshot": primary.get("weight_snapshot") or secondary.get("weight_snapshot"),
        }
        geo = {
            "start_lat": gps_row.get("start_lat"),
            "start_lng": gps_row.get("start_lng"),
            "bbox_min_lat": gps_row.get("bbox_min_lat"),
            "bbox_max_lat": gps_row.get("bbox_max_lat"),
            "bbox_min_lng": gps_row.get("bbox_min_lng"),
            "bbox_max_lng": gps_row.get("bbox_max_lng"),
            "simplified_polyline": gps_row.get("simplified_polyline"),
        }
        mmp_json = primary.get("mmp_json") or secondary.get("mmp_json")
        zones_json = primary.get("zones_json") or secondary.get("zones_json")
        climbs_list = []

    gear_bike_id = primary.get("gear_bike_id") or secondary.get("gear_bike_id")
    raw_file_path = str(gps_row.get("raw_file_path") or primary.get("raw_file_path") or "")

    # Preserve external cloud IDs on the fused activity so future syncs don't re-import
    ext_icu = primary.get("external_icu_id") or secondary.get("external_icu_id")
    ext_garmin = primary.get("external_garmin_id") or secondary.get("external_garmin_id")
    ext_igp = primary.get("external_igp_id") or secondary.get("external_igp_id")
    ext_magene = primary.get("external_magene_id") or secondary.get("external_magene_id")

    with db.connect() as conn:
        cur = conn.execute(
            """
            INSERT INTO activities (
                file_hash, raw_file_path, parquet_file_path, title,
                sport_type, activity_type, record_status, device_name, coord_corrected, coord_mode,
                merged_from_json, start_time, elapsed_time_sec, moving_time_sec, distance_m,
                elevation_gain_m, elevation_loss_m, avg_speed_mps, max_speed_mps,
                avg_power, normalized_power, max_power, intensity_factor, tss, tss_source,
                variability_index, efficiency_factor, aerobic_decoupling_pct,
                avg_hr, max_hr, avg_cadence, calories_kj, ftp_snapshot, weight_snapshot,
                gear_bike_id, start_lat, start_lng, bbox_min_lat, bbox_max_lat,
                bbox_min_lng, bbox_max_lng, simplified_polyline, mmp_json, zones_json,
                external_icu_id, external_garmin_id, external_igp_id, external_magene_id
            ) VALUES (
                ?, ?, '', ?,
                ?, ?, 'active', ?, ?, ?,
                ?, ?, ?, ?, ?,
                ?, ?, ?, ?,
                ?, ?, ?, ?, ?, ?,
                ?, ?, ?,
                ?, ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?,
                ?, ?, ?, ?
            )
            """,
            (
                fused_hash,
                raw_file_path,
                final_title,
                final_sport_type,
                final_act_type,
                fused_device,
                coord_corrected,
                coord_mode,
                json.dumps(merged_meta, ensure_ascii=False),
                start_time_str,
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
                gear_bike_id,
                geo["start_lat"],
                geo["start_lng"],
                geo["bbox_min_lat"],
                geo["bbox_max_lat"],
                geo["bbox_min_lng"],
                geo["bbox_max_lng"],
                geo["simplified_polyline"],
                mmp_json,
                zones_json,
                ext_icu,
                ext_garmin,
                ext_igp,
                ext_magene,
            ),
        )
        fused_id = int(cur.lastrowid)

        if fused_df is not None:
            parquet_path = db.paths.parquet_dir / start_dt.strftime("%Y") / f"act_{fused_id}.parquet"
            _write_parquet(fused_df, parquet_path)
            conn.execute("UPDATE activities SET parquet_file_path = ? WHERE id = ?", (str(parquet_path), fused_id))

        for c in climbs_list:
            conn.execute(
                """
                INSERT INTO climbs (
                    activity_id, start_sec, end_sec, distance_m, elevation_gain_m,
                    avg_grade_pct, max_grade_pct, avg_power, w_per_kg, vam, avg_hr,
                    start_lat, start_lng, end_lat, end_lng
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    fused_id,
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

        # Archive both original activities & preserve SHA-256 dedup in ingested_files
        conn.execute(
            "UPDATE activities SET record_status = 'merged' WHERE id IN (?, ?)",
            (activity_a_id, activity_b_id),
        )
        conn.execute(
            "UPDATE ingested_files SET ingest_status = 'merged' WHERE activity_id IN (?, ?)",
            (activity_a_id, activity_b_id),
        )

        # Re-point any linked calendar items to the new fused activity
        linked = conn.execute(
            "SELECT id FROM calendar_items WHERE linked_activity_id IN (?, ?) LIMIT 1",
            (activity_a_id, activity_b_id),
        ).fetchone()
        if linked:
            conn.execute(
                "UPDATE calendar_items SET linked_activity_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                (fused_id, linked["id"]),
            )
            conn.execute(
                "UPDATE calendar_items SET linked_activity_id = NULL WHERE linked_activity_id IN (?, ?) AND id != ?",
                (activity_a_id, activity_b_id, linked["id"]),
            )
        else:
            auto_pair_calendar(conn, fused_id, start_dt, summary["moving_time_sec"], final_sport_type)

    return {
        "status": "merged",
        "activity_id": fused_id,
        "title": final_title,
        "source_ids": [activity_a_id, activity_b_id],
        "device_name": fused_device,
    }


def batch_merge_overlaps(
    db: Database,
    pairs: list[tuple[int, int]] | None = None,
    window_min: int | None = None,
) -> dict[str, Any]:
    """Smartly merge all (or selected) non-overlapping pairs in one batch."""
    if pairs is None:
        detected = detect_overlap_pairs(db, window_min=window_min)
        target_pairs = [(p["activity_a"]["id"], p["activity_b"]["id"]) for p in detected]
    else:
        target_pairs = pairs

    merged_ids: list[int] = []
    skipped = 0
    errors: list[str] = []
    consumed: set[int] = set()

    for id_a, id_b in target_pairs:
        if id_a in consumed or id_b in consumed:
            skipped += 1
            continue
        try:
            res = merge_activity_pair(db, id_a, id_b)
            merged_ids.append(int(res["activity_id"]))
            consumed.add(id_a)
            consumed.add(id_b)
        except Exception as exc:
            errors.append(f"{id_a}+{id_b}: {exc}")

    return {
        "status": "ok",
        "merged_count": len(merged_ids),
        "skipped_count": skipped,
        "merged_activity_ids": merged_ids,
        "errors": errors[:15],
    }


def unmerge_activity(db: Database, fused_activity_id: int) -> dict[str, Any]:
    """Reversibly split a fused activity back into its original source activities."""
    with db.connect() as conn:
        row = conn.execute(
            "SELECT id, merged_from_json FROM activities WHERE id = ? AND record_status = 'active'",
            (fused_activity_id,),
        ).fetchone()
        if not row:
            raise KeyError("未找到该融合活动")
        raw_meta = row["merged_from_json"]
        if not raw_meta:
            raise ValueError("该活动不是双源融合记录，无法撤销")
        try:
            meta = json.loads(raw_meta)
            source_ids = [int(x) for x in meta.get("source_ids", [])]
        except Exception as exc:
            raise ValueError(f"融合元数据损坏: {exc}")
        if not source_ids:
            raise ValueError("缺少原始活动 ID，无法撤销")

        placeholders = ",".join("?" for _ in source_ids)
        conn.execute(
            f"UPDATE activities SET record_status = 'active' WHERE id IN ({placeholders})",
            source_ids,
        )
        conn.execute(
            f"UPDATE ingested_files SET ingest_status = 'active' WHERE activity_id IN ({placeholders})",
            source_ids,
        )
        conn.execute(
            "UPDATE activities SET record_status = 'deleted' WHERE id = ?",
            (fused_activity_id,),
        )
        conn.execute(
            "UPDATE calendar_items SET linked_activity_id = NULL WHERE linked_activity_id = ?",
            (fused_activity_id,),
        )

    return {
        "status": "unmerged",
        "restored_ids": source_ids,
    }
