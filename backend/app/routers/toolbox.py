"""08 · Toolbox: Real .fit file diagnostic & anomaly inspection (FIT Doctor)."""
from __future__ import annotations

import io
import json
import tempfile
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import fitdecode
import numpy as np
import pandas as pd
from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import Response

from app.deps import get_db
from app.engine.fit_parser import parse_activity_file, parse_fit_file
from app.engine.geo_coords import haversine_m, simplify_polyline
from app.engine.ingest import _extract_geo_summary, _write_parquet, auto_pair_calendar
from app.engine.metrics import summarize_activity

router = APIRouter(prefix="/api/toolbox", tags=["toolbox"])


@router.post("/fit-doctor")
async def inspect_fit_file(file: UploadFile = File(...)):
    """Deeply inspect an uploaded .fit file for sensor coverage, timestamps, GPS spikes, and power/HR anomalies."""
    fname = file.filename or "inspect.fit"
    if not fname.lower().endswith(".fit"):
        raise HTTPException(status_code=400, detail="FIT Doctor 目前仅支持 .fit 格式文件")

    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="上传文件为空")

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_path = Path(tmpdir) / Path(fname).name
        tmp_path.write_bytes(raw)

        # Pass 1: raw frame statistics & message counts
        msg_counts: dict[str, int] = {}
        crc_ok = True
        parse_warnings: list[str] = []
        raw_timestamps: list[int] = []
        raw_sport = ""
        raw_sub_sport = ""
        try:
            with fitdecode.FitReader(str(tmp_path), check_crc=fitdecode.CrcCheck.ENABLED) as fit:
                for frame in fit:
                    if isinstance(frame, fitdecode.FitDataMessage):
                        msg_counts[frame.name] = msg_counts.get(frame.name, 0) + 1
                        if frame.name == "session":
                            raw_sport = str(frame.get_value("sport", fallback="") or raw_sport)
                            raw_sub_sport = str(frame.get_value("sub_sport", fallback="") or raw_sub_sport)
                        elif frame.name == "record":
                            ts = frame.get_value("timestamp", fallback=None)
                            if ts is not None and hasattr(ts, "timestamp"):
                                raw_timestamps.append(int(ts.timestamp()))
        except Exception as exc:
            crc_ok = False
            parse_warnings.append(f"严格 CRC 校验异常（将尝试容错解析）：{exc}")

        # Pass 2: normalized 1Hz DataFrame inspection
        try:
            df, meta = parse_fit_file(tmp_path)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"FIT 文件无法解析：{exc}")

    n = len(df)
    issues: list[dict[str, str]] = []
    if not crc_ok:
        issues.append({"level": "warn", "title": "文件 CRC 校验异常", "detail": "文件尾部可能截断，已启用容错解析。"})

    # Timestamp regressions / big gaps
    ts_regressions = 0
    big_gaps = 0
    if len(raw_timestamps) > 1:
        diffs = np.diff(np.array(raw_timestamps, dtype=np.int64))
        ts_regressions = int(np.sum(diffs < 0))
        big_gaps = int(np.sum(diffs > 30))
        if ts_regressions > 0:
            issues.append(
                {
                    "level": "error",
                    "title": f"检测到 {ts_regressions} 处时间戳倒流",
                    "detail": "码表断电或双录拼接可能导致时间戳乱序，入库时 LABOLAB 会自动重排去重。",
                }
            )
        if big_gaps > 0:
            issues.append(
                {
                    "level": "info",
                    "title": f"检测到 {big_gaps} 处 >30 秒的暂停/断流间隔",
                    "detail": "通常为自动暂停或进隧道丢失信号。",
                }
            )

    def _cov(col: str) -> float:
        if col not in df.columns or n == 0:
            return 0.0
        return round(float(df[col].notna().mean()) * 100.0, 1)

    power_arr = df["power"].to_numpy(dtype=np.float64)
    hr_arr = df["heart_rate"].to_numpy(dtype=np.float64)
    spd_arr = df["speed"].to_numpy(dtype=np.float64)

    power_spikes = int(np.sum(np.nan_to_num(power_arr, nan=0.0) > 2000.0))
    hr_spikes = int(np.sum(np.nan_to_num(hr_arr, nan=0.0) > 225.0))
    speed_spikes = int(np.sum(np.nan_to_num(spd_arr, nan=0.0) * 3.6 > 120.0))

    if power_spikes > 0:
        issues.append(
            {
                "level": "warn",
                "title": f"功率尖峰异常 ({power_spikes} 秒 > 2000W)",
                "detail": "可能是功率计 ANT+/BLE 瞬时干扰尖峰，会影响峰值 1s/5s MMP 曲线。",
            }
        )
    if hr_spikes > 0:
        issues.append(
            {
                "level": "warn",
                "title": f"心率尖峰异常 ({hr_spikes} 秒 > 225 bpm)",
                "detail": "可能是心率带干燥静电干扰导致。",
            }
        )
    if speed_spikes > 0:
        issues.append(
            {
                "level": "warn",
                "title": f"GPS 飞点 / 速度异常 ({speed_spikes} 秒 > 120 km/h)",
                "detail": "高楼或桥洞反射导致定位漂移。",
            }
        )

    if not issues:
        issues.append(
            {
                "level": "ok",
                "title": "文件结构与遥测数据完全健康",
                "detail": "未发现 CRC 损坏、时间戳倒流或异常尖峰，可直接放心归档分析。",
            }
        )

    return {
        "filename": fname,
        "file_size_kb": round(len(raw) / 1024.0, 1),
        "crc_ok": crc_ok,
        "device_name": meta["device_name"],
        "sport_type": meta["sport_type"],
        "activity_type": meta["activity_type"],
        "raw_sport": raw_sport or "unknown",
        "raw_sub_sport": raw_sub_sport or "generic",
        "start_time": meta["start_time"].strftime("%Y-%m-%d %H:%M:%S"),
        "duration_sec": int(df["elapsed_sec"].iloc[-1]) if n > 0 else 0,
        "raw_record_count": msg_counts.get("record", 0),
        "resampled_1hz_count": n,
        "coverage": {
            "gps": _cov("lat"),
            "power": _cov("power"),
            "heart_rate": _cov("heart_rate"),
            "cadence": _cov("cadence"),
            "altitude": _cov("altitude"),
            "temperature": _cov("temperature"),
        },
        "anomalies": {
            "ts_regressions": ts_regressions,
            "big_gaps": big_gaps,
            "power_spikes": power_spikes,
            "hr_spikes": hr_spikes,
            "speed_spikes": speed_spikes,
        },
        "message_counts": msg_counts,
        "issues": issues,
        "warnings": parse_warnings,
    }


def _build_strava_gpx(df: pd.DataFrame, title: str) -> bytes:
    """Export combined 1Hz DataFrame as a Strava-compatible GPX 1.1 with HR/Cadence/Power extensions."""
    gpx = ET.Element(
        "gpx",
        {
            "version": "1.1",
            "creator": "LABOLAB Route Combiner",
            "xmlns": "http://www.topografix.com/GPX/1/1",
            "xmlns:gpxtpx": "http://www.garmin.com/xmlschemas/TrackPointExtension/v1",
        },
    )
    meta = ET.SubElement(gpx, "metadata")
    ET.SubElement(meta, "name").text = title
    if not df.empty:
        t0 = datetime.fromtimestamp(int(df["timestamp"].iloc[0]), tz=timezone.utc)
        ET.SubElement(meta, "time").text = t0.strftime("%Y-%m-%dT%H:%M:%SZ")

    trk = ET.SubElement(gpx, "trk")
    ET.SubElement(trk, "name").text = title
    ET.SubElement(trk, "type").text = "cycling"
    trkseg = ET.SubElement(trk, "trkseg")

    valid_geo = df.dropna(subset=["lat", "lng"])
    for _, row in valid_geo.iterrows():
        pt = ET.SubElement(
            trkseg,
            "trkpt",
            {"lat": f"{float(row['lat']):.7f}", "lon": f"{float(row['lng']):.7f}"},
        )
        alt = row.get("altitude")
        if alt is not None and not np.isnan(alt):
            ET.SubElement(pt, "ele").text = f"{float(alt):.1f}"
        ts = datetime.fromtimestamp(int(row["timestamp"]), tz=timezone.utc)
        ET.SubElement(pt, "time").text = ts.strftime("%Y-%m-%dT%H:%M:%SZ")

        pwr = row.get("power")
        hr = row.get("heart_rate")
        cad = row.get("cadence")
        has_p = pwr is not None and not np.isnan(pwr)
        has_hr = hr is not None and not np.isnan(hr)
        has_cad = cad is not None and not np.isnan(cad)
        if has_p or has_hr or has_cad:
            ext = ET.SubElement(pt, "extensions")
            if has_p:
                ET.SubElement(ext, "power").text = str(int(round(float(pwr))))
            if has_hr or has_cad:
                tpx = ET.SubElement(ext, "gpxtpx:TrackPointExtension")
                if has_hr:
                    ET.SubElement(tpx, "gpxtpx:hr").text = str(int(round(float(hr))))
                if has_cad:
                    ET.SubElement(tpx, "gpxtpx:cad").text = str(int(round(float(cad))))

    buf = io.BytesIO()
    ET.ElementTree(gpx).write(buf, encoding="utf-8", xml_declaration=True)
    return buf.getvalue()


@router.post("/route-combine")
async def combine_routes(
    files: list[UploadFile] = File(...),
    title: str = Form(default="整合路线"),
    mode: str = Form(default="stitch_continuous"),  # stitch_continuous | preserve_time
    action: str = Form(default="preview"),  # preview | export_gpx | ingest
):
    """GOTOES / gpx.studio inspired multi-file .fit/.gpx route & activity stitcher."""
    if len(files) < 2:
        raise HTTPException(status_code=400, detail="请至少上传 2 个 .fit 或 .gpx 文件进行路线整合")
    if len(files) > 20:
        raise HTTPException(status_code=400, detail="单次最多支持整合 20 个轨迹文件")

    segments_meta: list[dict[str, Any]] = []
    parsed_dfs: list[pd.DataFrame] = []
    devices: list[str] = []

    with tempfile.TemporaryDirectory() as tmpdir:
        for idx, uf in enumerate(files):
            fname = uf.filename or f"seg_{idx + 1}.gpx"
            tmp_path = Path(tmpdir) / f"{idx:02d}_{Path(fname).name}"
            tmp_path.write_bytes(await uf.read())
            try:
                df, meta = parse_activity_file(tmp_path)
            except Exception as exc:
                raise HTTPException(status_code=400, detail=f"文件「{fname}」解析失败：{exc}")
            if df.empty:
                continue
            parsed_dfs.append(df)
            if meta.get("device_name") and meta["device_name"] not in devices:
                devices.append(str(meta["device_name"]))

            valid_geo = df.dropna(subset=["lat", "lng"])
            pts = (
                list(zip(valid_geo["lat"].astype(float).tolist(), valid_geo["lng"].astype(float).tolist()))
                if not valid_geo.empty
                else []
            )
            seg_dist = float(df["distance"].max() - df["distance"].min()) if len(df) > 1 else 0.0
            segments_meta.append(
                {
                    "index": idx,
                    "filename": fname,
                    "start_time": meta["start_time"].strftime("%Y-%m-%d %H:%M:%S"),
                    "duration_sec": int(df["elapsed_sec"].iloc[-1]),
                    "distance_km": round(seg_dist / 1000.0, 2),
                    "points_count": len(df),
                    "has_gps": len(pts) >= 2,
                    "polyline": simplify_polyline(pts, max_points=260) if len(pts) >= 2 else [],
                }
            )

    if len(parsed_dfs) < 2:
        raise HTTPException(status_code=400, detail="有效轨迹文件不足 2 个，无法整合")

    # Combine DataFrames according to mode
    if mode == "preserve_time":
        combined = pd.concat(parsed_dfs, ignore_index=True)
        combined = combined.sort_values("timestamp").drop_duplicates(subset=["timestamp"], keep="last").reset_index(drop=True)
    else:
        # stitch_continuous: shift each subsequent segment's timestamps seamlessly to follow previous segment + 1s
        stitched: list[pd.DataFrame] = []
        cursor_ts = int(parsed_dfs[0]["timestamp"].iloc[0])
        for seg_df in parsed_dfs:
            s = seg_df.copy()
            seg_t0 = int(s["timestamp"].iloc[0])
            shift = cursor_ts - seg_t0
            s["timestamp"] = s["timestamp"] + shift
            cursor_ts = int(s["timestamp"].iloc[-1]) + 1
            stitched.append(s)
        combined = pd.concat(stitched, ignore_index=True)

    t0 = int(combined["timestamp"].iloc[0])
    combined["elapsed_sec"] = (combined["timestamp"] - t0).astype(np.int32)

    # Recompute cumulative distance smoothly across stitched segments
    lats = combined["lat"].to_numpy(dtype=np.float64)
    lngs = combined["lng"].to_numpy(dtype=np.float64)
    dists = np.zeros(len(combined), dtype=np.float64)
    for i in range(1, len(combined)):
        if not (np.isnan(lats[i - 1]) or np.isnan(lats[i]) or np.isnan(lngs[i - 1]) or np.isnan(lngs[i])):
            d = haversine_m(lats[i - 1], lngs[i - 1], lats[i], lngs[i])
            # Ignore unrealistic teleport jumps > 500m between stitched files
            dists[i] = dists[i - 1] + (d if d < 500.0 else 0.0)
        else:
            dists[i] = dists[i - 1]
    combined["distance"] = dists

    clean_title = title.strip() or "整合路线"

    if action == "export_gpx":
        gpx_bytes = _build_strava_gpx(combined, clean_title)
        safe_fname = f"{clean_title}.gpx"
        from urllib.parse import quote
        return Response(
            content=gpx_bytes,
            media_type="application/gpx+xml",
            headers={
                "Content-Disposition": f"attachment; filename=\"combined_route.gpx\"; filename*=UTF-8''{quote(safe_fname)}"
            },
        )

    db = get_db()
    start_dt = datetime.fromtimestamp(t0, tz=timezone.utc).replace(tzinfo=None)
    profile = db.get_effective_profile(start_dt.date())
    summary = summarize_activity(combined, profile, sport_type="cycling")
    geo = _extract_geo_summary(combined)

    if action == "ingest":
        import hashlib
        file_hash = hashlib.sha256(
            f"stitched:{start_dt.isoformat()}:{len(combined)}:{summary['distance_m']}:{clean_title}".encode("utf-8")
        ).hexdigest()
        dev_name = " + ".join(devices[:2]) if devices else "LABOLAB Route Stitcher"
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
                    gear_bike_id, start_lat, start_lng, bbox_min_lat, bbox_max_lat,
                    bbox_min_lng, bbox_max_lng, simplified_polyline, mmp_json, zones_json
                ) VALUES (
                    ?, '', '', ?,
                    'cycling', 'road_cycling', 'active', ?, 0, 'wgs84',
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
                    clean_title,
                    dev_name,
                    start_dt.strftime("%Y-%m-%d %H:%M:%S"),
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
            parquet_path = db.paths.parquet_dir / start_dt.strftime("%Y") / f"act_{act_id}.parquet"
            _write_parquet(combined, parquet_path)
            conn.execute("UPDATE activities SET parquet_file_path = ? WHERE id = ?", (str(parquet_path), act_id))
            auto_pair_calendar(conn, act_id, start_dt, summary["moving_time_sec"], "cycling")
        return {
            "status": "ingested",
            "activity_id": act_id,
            "title": clean_title,
            "distance_km": round(summary["distance_m"] / 1000.0, 2),
            "elevation_gain_m": round(summary["elevation_gain_m"]),
        }

    return {
        "status": "preview",
        "title": clean_title,
        "mode": mode,
        "segment_count": len(segments_meta),
        "segments": segments_meta,
        "summary": {
            "start_time": start_dt.strftime("%Y-%m-%d %H:%M:%S"),
            "duration_sec": summary["elapsed_time_sec"],
            "moving_time_sec": summary["moving_time_sec"],
            "distance_km": round(summary["distance_m"] / 1000.0, 2),
            "elevation_gain_m": round(summary["elevation_gain_m"]),
            "avg_power": summary["avg_power"],
            "avg_hr": summary["avg_hr"],
            "tss": summary["tss"],
        },
        "merged_polyline": json.loads(geo["simplified_polyline"]) if geo["simplified_polyline"] else [],
    }
