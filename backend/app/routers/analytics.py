"""Intervals.icu-style Totals, Period Compare, and Multi-Activity Overlay Compare APIs."""
from __future__ import annotations

import json
import math
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path
from typing import Any

import numpy as np
import pyarrow.parquet as pq
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from app.deps import get_db
from app.engine.metrics import MMP_DURATIONS, classify_tid, estimate_eftp_morton, lttb_indices

router = APIRouter(prefix="/api/analytics", tags=["analytics"])


class CompareActivitiesRequest(BaseModel):
    activity_ids: list[int]
    axis: str = "time"  # time | distance
    max_points: int = 800


def _mean_sd(vals: list[float]) -> tuple[float | None, float | None]:
    if not vals:
        return None, None
    arr = np.array(vals, dtype=np.float64)
    return round(float(np.mean(arr)), 2), round(float(np.std(arr)), 2)


@router.get("/totals")
def get_analytics_totals(
    start: str | None = Query(default=None),
    end: str | None = Query(default=None),
    scope: str = Query(default="all", pattern="^(all|indoor|outdoor)$"),
    sport_scope: str = Query(default="cycling", pattern="^(cycling|all)$"),
):
    """Intervals.icu-style Totals: aggregate KPIs, TID classification, zone times, monthly table with mean ± SD."""
    db = get_db()
    today = date.today()
    s_date = start[:10] if start else f"{today.year}-01-01"
    e_date = end[:10] if end else today.isoformat()

    clauses = ["record_status = 'active'", "DATE(start_time) BETWEEN ? AND ?"]
    params: list[Any] = [s_date, e_date]
    if sport_scope == "cycling":
        clauses.append("sport_type = 'cycling'")
    if scope == "indoor":
        clauses.append("activity_type IN ('indoor_trainer', 'virtual_ride')")
    elif scope == "outdoor":
        clauses.append("activity_type NOT IN ('indoor_trainer', 'virtual_ride')")

    with db.connect() as conn:
        rows = conn.execute(
            f"""
            SELECT id, title, sport_type, activity_type, DATE(start_time) AS d,
                   moving_time_sec, elapsed_time_sec, distance_m, elevation_gain_m,
                   avg_speed_mps, avg_power, normalized_power, avg_hr, max_hr,
                   tss, calories_kj, efficiency_factor, zones_json, mmp_json
            FROM activities
            WHERE {' AND '.join(clauses)}
            ORDER BY start_time ASC
            """,
            params,
        ).fetchall()

    acts = [dict(r) for r in rows]
    total_days = max(1, (date.fromisoformat(e_date) - date.fromisoformat(s_date)).days + 1)
    active_days = len({a["d"] for a in acts})
    total_dist_km = round(sum(float(a["distance_m"] or 0) for a in acts) / 1000.0, 1)
    total_dur_sec = sum(int(a["moving_time_sec"] or 0) for a in acts)
    total_elev_m = round(sum(float(a["elevation_gain_m"] or 0) for a in acts), 0)
    total_tss = round(sum(float(a["tss"] or 0) for a in acts), 1)
    total_kj = round(sum(float(a["calories_kj"] or 0) for a in acts), 0)

    p_zones = [0] * 7
    h_zones = [0] * 5
    by_month: dict[str, list[dict[str, Any]]] = defaultdict(list)
    by_type: dict[str, dict[str, Any]] = defaultdict(lambda: {"count": 0, "distance_km": 0.0, "duration_sec": 0, "tss": 0.0})

    for a in acts:
        ym = a["d"][:7]
        by_month[ym].append(a)
        bt = by_type[a["activity_type"]]
        bt["count"] += 1
        bt["distance_km"] = round(bt["distance_km"] + float(a["distance_m"] or 0) / 1000.0, 1)
        bt["duration_sec"] += int(a["moving_time_sec"] or 0)
        bt["tss"] = round(bt["tss"] + float(a["tss"] or 0), 1)
        if a.get("zones_json"):
            try:
                zj = json.loads(a["zones_json"])
                for i, v in enumerate((zj.get("power") or [])[:7]):
                    p_zones[i] += int(v or 0)
                for i, v in enumerate((zj.get("hr") or [])[:5]):
                    h_zones[i] += int(v or 0)
            except Exception:
                pass

    monthly_rows: list[dict[str, Any]] = []
    for ym in sorted(by_month.keys()):
        mlist = by_month[ym]
        dist_km = round(sum(float(x["distance_m"] or 0) for x in mlist) / 1000.0, 1)
        dur_sec = sum(int(x["moving_time_sec"] or 0) for x in mlist)
        elev_m = round(sum(float(x["elevation_gain_m"] or 0) for x in mlist), 0)
        tss_sum = round(sum(float(x["tss"] or 0) for x in mlist), 1)
        kj_sum = round(sum(float(x["calories_kj"] or 0) for x in mlist), 0)
        p_vals = [float(x["normalized_power"] or x["avg_power"]) for x in mlist if (x["normalized_power"] or x["avg_power"])]
        hr_vals = [float(x["avg_hr"]) for x in mlist if x["avg_hr"]]
        ef_vals = [float(x["efficiency_factor"]) for x in mlist if x["efficiency_factor"]]
        spd_kph = round((dist_km / (dur_sec / 3600.0)), 1) if dur_sec > 0 else 0.0

        # Estimate monthly eFTP from month best MMP
        m_best: dict[str, float] = {}
        for x in mlist:
            if x.get("mmp_json"):
                try:
                    for k, v in json.loads(x["mmp_json"]).items():
                        fv = float(v)
                        if fv > m_best.get(k, 0.0):
                            m_best[k] = fv
                except Exception:
                    pass
        m_eftp = estimate_eftp_morton(m_best, min_duration_sec=180)["eftp"] if m_best else None

        monthly_rows.append(
            {
                "month": ym,
                "count": len(mlist),
                "distance_km": dist_km,
                "duration_sec": dur_sec,
                "elevation_m": elev_m,
                "tss": tss_sum,
                "kj": kj_sum,
                "avg_speed_kph": spd_kph,
                "avg_power": round(float(np.mean(p_vals)), 1) if p_vals else None,
                "avg_hr": int(round(float(np.mean(hr_vals)))) if hr_vals else None,
                "avg_ef": round(float(np.mean(ef_vals)), 3) if ef_vals else None,
                "eftp": m_eftp,
            }
        )

    # Monthly Mean ± SD summary row
    stats_summary = {}
    for field in ("distance_km", "duration_sec", "elevation_m", "tss", "avg_power", "avg_hr", "avg_ef", "eftp"):
        vals = [float(m[field]) for m in monthly_rows if m.get(field) is not None]
        mean_v, sd_v = _mean_sd(vals)
        stats_summary[field] = {"mean": mean_v, "sd": sd_v}

    return {
        "start": s_date,
        "end": e_date,
        "scope": scope,
        "summary": {
            "activity_count": len(acts),
            "total_days": total_days,
            "weeks": round(total_days / 7.0, 1),
            "active_days": active_days,
            "distance_km": total_dist_km,
            "duration_sec": total_dur_sec,
            "elevation_m": total_elev_m,
            "tss": total_tss,
            "kj": total_kj,
        },
        "power_zones_sec": p_zones,
        "hr_zones_sec": h_zones,
        "tid": classify_tid(p_zones),
        "by_type": [{"type": k, **v} for k, v in sorted(by_type.items(), key=lambda x: x[1]["duration_sec"], reverse=True)],
        "monthly": monthly_rows,
        "monthly_stats": stats_summary,
    }


def _period_series(conn, start_s: str, end_s: str) -> dict[str, Any]:
    s_d = date.fromisoformat(start_s)
    e_d = date.fromisoformat(end_s)
    rows = conn.execute(
        """
        SELECT DATE(start_time) AS d, moving_time_sec, distance_m, elevation_gain_m,
               tss, normalized_power, avg_power, avg_hr, efficiency_factor, mmp_json
        FROM activities
        WHERE record_status = 'active' AND sport_type = 'cycling'
          AND DATE(start_time) BETWEEN ? AND ?
        ORDER BY start_time ASC
        """,
        (start_s, end_s),
    ).fetchall()

    by_day: dict[str, list[dict[str, Any]]] = defaultdict(list)
    best_mmp: dict[str, float] = {}
    hr_power_bins: dict[int, list[float]] = defaultdict(list)
    ef_vals: list[float] = []

    for r in rows:
        rd = dict(r)
        by_day[rd["d"]].append(rd)
        if rd.get("efficiency_factor"):
            ef_vals.append(float(rd["efficiency_factor"]))
        if rd.get("avg_hr") and (rd.get("normalized_power") or rd.get("avg_power")):
            hr_bucket = int(round(float(rd["avg_hr"]) / 5.0) * 5)
            hr_power_bins[hr_bucket].append(float(rd["normalized_power"] or rd["avg_power"]))
        if rd.get("mmp_json"):
            try:
                for k, v in json.loads(rd["mmp_json"]).items():
                    fv = float(v)
                    if fv > best_mmp.get(k, 0.0):
                        best_mmp[k] = round(fv, 1)
            except Exception:
                pass

    n_days = max(1, (e_d - s_d).days + 1)
    cum_dist = []
    cum_tss = []
    cum_hours = []
    cum_elev = []
    d_acc = t_acc = h_acc = e_acc = 0.0
    for i in range(n_days):
        ds = (s_d + timedelta(days=i)).isoformat()
        for a in by_day.get(ds, []):
            d_acc += float(a["distance_m"] or 0.0) / 1000.0
            t_acc += float(a["tss"] or 0.0)
            h_acc += float(a["moving_time_sec"] or 0.0) / 3600.0
            e_acc += float(a["elevation_gain_m"] or 0.0)
        cum_dist.append(round(d_acc, 1))
        cum_tss.append(round(t_acc, 1))
        cum_hours.append(round(h_acc, 2))
        cum_elev.append(round(e_acc, 0))

    power_vs_hr = [
        {"hr": hr_b, "power": round(float(np.mean(ps)), 1), "samples": len(ps)}
        for hr_b, ps in sorted(hr_power_bins.items())
        if 100 <= hr_b <= 200
    ]

    return {
        "start": start_s,
        "end": end_s,
        "days": n_days,
        "activity_count": len(rows),
        "total_distance_km": round(d_acc, 1),
        "total_tss": round(t_acc, 1),
        "total_hours": round(h_acc, 1),
        "total_elevation_m": round(e_acc, 0),
        "avg_ef": round(float(np.mean(ef_vals)), 3) if ef_vals else None,
        "cum_distance_km": cum_dist,
        "cum_tss": cum_tss,
        "cum_hours": cum_hours,
        "cum_elevation_m": cum_elev,
        "power_vs_hr": power_vs_hr,
        "mmp": best_mmp,
    }


@router.get("/compare-periods")
def compare_periods(
    start_a: str = Query(...),
    end_a: str = Query(...),
    start_b: str = Query(...),
    end_b: str = Query(...),
    label_a: str = Query(default="周期 A"),
    label_b: str = Query(default="周期 B"),
):
    """Compare two date ranges/seasons side-by-side (cumulative load/distance/time + Power vs HR + MMP)."""
    db = get_db()
    with db.connect() as conn:
        pa = _period_series(conn, start_a[:10], end_a[:10])
        pb = _period_series(conn, start_b[:10], end_b[:10])
    pa["label"] = label_a
    pb["label"] = label_b
    return {"durations": MMP_DURATIONS, "period_a": pa, "period_b": pb}


@router.post("/compare-activities")
def compare_activities(payload: CompareActivitiesRequest):
    """Overlay 2-4 activities' 1Hz streams on aligned time or distance axis."""
    ids = [int(x) for x in dict.fromkeys(payload.activity_ids)][:4]
    if len(ids) < 2:
        raise HTTPException(status_code=400, detail="请至少选择 2 条活动进行叠图对比")

    db = get_db()
    placeholders = ",".join(["?"] * len(ids))
    with db.connect() as conn:
        rows = conn.execute(
            f"""
            SELECT id, title, start_time, moving_time_sec, distance_m, elevation_gain_m,
                   avg_power, normalized_power, avg_hr, tss, efficiency_factor,
                   parquet_file_path, simplified_polyline
            FROM activities
            WHERE id IN ({placeholders}) AND record_status = 'active'
            """,
            ids,
        ).fetchall()

    row_map = {r["id"]: dict(r) for r in rows}
    ordered = [row_map[i] for i in ids if i in row_map]
    if len(ordered) < 2:
        raise HTTPException(status_code=404, detail="找不到足够的有效活动")

    def _clean(arr: np.ndarray, nd: int = 1) -> list[float | None]:
        return [None if (v is None or (isinstance(v, float) and math.isnan(v))) else round(float(v), nd) for v in arr]

    series_out: list[dict[str, Any]] = []
    for a in ordered:
        pp = Path(a["parquet_file_path"] or "")
        streams = {"x": [], "power": [], "heart_rate": [], "speed_kph": [], "altitude": [], "cadence": []}
        if pp.exists():
            df = pq.read_table(str(pp)).to_pandas()
            if not df.empty:
                x_arr = (
                    (df["distance"].ffill().fillna(0.0).to_numpy(dtype=np.float64) / 1000.0)
                    if payload.axis == "distance"
                    else (df["elapsed_sec"].to_numpy(dtype=np.float64) / 60.0)
                )
                p_smooth = df["power"].rolling(window=5, min_periods=1).mean().to_numpy(dtype=np.float64)
                guide = p_smooth if not np.all(np.isnan(p_smooth)) else df["heart_rate"].to_numpy(dtype=np.float64)
                if np.all(np.isnan(guide)):
                    guide = df["altitude"].to_numpy(dtype=np.float64)
                idx = lttb_indices(x_arr, guide, threshold=max(200, min(1200, payload.max_points)))
                sub = df.iloc[idx]
                streams = {
                    "x": _clean(x_arr[idx], 2),
                    "power": _clean(p_smooth[idx], 1),
                    "heart_rate": _clean(sub["heart_rate"].to_numpy(dtype=np.float64), 0),
                    "speed_kph": _clean(sub["speed"].to_numpy(dtype=np.float64) * 3.6, 1),
                    "altitude": _clean(sub["altitude"].to_numpy(dtype=np.float64), 1),
                    "cadence": _clean(sub["cadence"].to_numpy(dtype=np.float64), 0),
                }

        poly = []
        if a.get("simplified_polyline"):
            try:
                poly = json.loads(a["simplified_polyline"])
            except Exception:
                poly = []

        series_out.append(
            {
                "id": a["id"],
                "title": a["title"],
                "date": str(a["start_time"])[:10],
                "moving_time_sec": a["moving_time_sec"],
                "distance_km": round(float(a["distance_m"] or 0) / 1000.0, 1),
                "elevation_gain_m": round(float(a["elevation_gain_m"] or 0), 0),
                "avg_power": a["avg_power"],
                "normalized_power": a["normalized_power"],
                "avg_hr": a["avg_hr"],
                "tss": a["tss"],
                "ef": a["efficiency_factor"],
                "polyline": poly,
                "streams": streams,
            }
        )

    return {"axis": payload.axis, "activities": series_out}
