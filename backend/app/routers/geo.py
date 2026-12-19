from __future__ import annotations

import json
from collections import defaultdict
from typing import Any

from fastapi import APIRouter, Query

from app.deps import get_db

router = APIRouter(prefix="/api/geo", tags=["geo"])


@router.get("/routes")
def get_geo_routes(year: str = Query(default="all")):
    db = get_db()
    clauses = [
        "record_status = 'active'",
        "simplified_polyline IS NOT NULL",
        "simplified_polyline != '[]'",
    ]
    params: list[Any] = []
    if year and year != "all":
        clauses.append("strftime('%Y', start_time) = ?")
        params.append(year)

    with db.connect() as conn:
        rows = conn.execute(
            f"""
            SELECT id, title, sport_type, activity_type, start_time, distance_m,
                   elevation_gain_m, moving_time_sec, avg_power, normalized_power,
                   tss, coord_corrected, coord_mode,
                   start_lat, start_lng, bbox_min_lat, bbox_max_lat, bbox_min_lng, bbox_max_lng,
                   simplified_polyline
            FROM activities
            WHERE {' AND '.join(clauses)}
            ORDER BY start_time ASC
            """,
            params,
        ).fetchall()

        year_rows = conn.execute(
            """
            SELECT DISTINCT strftime('%Y', start_time) AS y
            FROM activities
            WHERE record_status = 'active' AND simplified_polyline IS NOT NULL
            ORDER BY y DESC
            """
        ).fetchall()

    routes = []
    for r in rows:
        d = dict(r)
        try:
            pts = json.loads(d["simplified_polyline"])
        except Exception:
            pts = []
        if len(pts) < 2:
            continue
        d["polyline"] = pts
        d.pop("simplified_polyline", None)
        routes.append(d)

    return {
        "years": [r["y"] for r in year_rows if r["y"]],
        "count": len(routes),
        "routes": routes,
    }


@router.get("/climbs")
def get_geo_climbs(
    sort_by: str = Query(default="vam", pattern="^(vam|elevation_gain_m|avg_grade_pct|max_grade_pct|w_per_kg)$"),
    limit: int = Query(default=100, ge=10, le=500),
):
    db = get_db()
    with db.connect() as conn:
        rows = conn.execute(
            f"""
            SELECT c.*, a.title AS activity_title, a.start_time AS activity_date
            FROM climbs c
            JOIN activities a ON a.id = c.activity_id
            WHERE a.record_status = 'active'
            ORDER BY c.{sort_by} DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
    return {"climbs": [dict(r) for r in rows]}


@router.get("/annual-report")
def get_annual_report(year: int = Query(default=2026)):
    db = get_db()
    y_str = str(year)
    with db.connect() as conn:
        rows = conn.execute(
            """
            SELECT id, title, sport_type, activity_type, start_time, distance_m,
                   elevation_gain_m, moving_time_sec, avg_power, normalized_power,
                   max_power, tss, avg_hr, start_lat, start_lng, simplified_polyline
            FROM activities
            WHERE record_status = 'active' AND strftime('%Y', start_time) = ?
            ORDER BY start_time ASC
            """,
            (y_str,),
        ).fetchall()

        avail_years = [
            int(r["y"])
            for r in conn.execute(
                "SELECT DISTINCT strftime('%Y', start_time) AS y FROM activities WHERE record_status = 'active' ORDER BY y DESC"
            ).fetchall()
            if r["y"]
        ]

    acts = [dict(r) for r in rows]
    monthly = [
        {"month": f"{m:02d}月", "distance_km": 0.0, "elevation_m": 0.0, "tss": 0.0, "rides": 0}
        for m in range(1, 13)
    ]

    total_dist = 0.0
    total_elev = 0.0
    total_sec = 0
    total_tss = 0.0
    routes = []

    for a in acts:
        d_m = float(a["distance_m"] or 0.0)
        e_m = float(a["elevation_gain_m"] or 0.0)
        sec = int(a["moving_time_sec"] or 0)
        tss = float(a["tss"] or 0.0)
        total_dist += d_m
        total_elev += e_m
        total_sec += sec
        total_tss += tss

        try:
            m_idx = int(str(a["start_time"])[5:7]) - 1
            if 0 <= m_idx < 12:
                monthly[m_idx]["distance_km"] = round(monthly[m_idx]["distance_km"] + d_m / 1000.0, 1)
                monthly[m_idx]["elevation_m"] = round(monthly[m_idx]["elevation_m"] + e_m, 0)
                monthly[m_idx]["tss"] = round(monthly[m_idx]["tss"] + tss, 1)
                monthly[m_idx]["rides"] += 1
        except Exception:
            pass

        if a.get("simplified_polyline"):
            try:
                pts = json.loads(a["simplified_polyline"])
                if len(pts) >= 2:
                    routes.append(
                        {
                            "id": a["id"],
                            "title": a["title"],
                            "date": str(a["start_time"])[:10],
                            "distance_km": round(d_m / 1000.0, 1),
                            "elevation_m": round(e_m, 0),
                            "tss": round(tss, 0),
                            "start_lat": a["start_lat"],
                            "start_lng": a["start_lng"],
                            "polyline": pts,
                        }
                    )
            except Exception:
                pass

    def _pick_max(key: str):
        valid = [a for a in acts if a.get(key) is not None and float(a[key]) > 0]
        if not valid:
            return None
        best = max(valid, key=lambda x: float(x[key]))
        return {
            "id": best["id"],
            "title": best["title"],
            "date": str(best["start_time"])[:10],
            "value": round(float(best[key]), 1),
        }

    # Group routes by coarse geographic cluster (~0.35 deg ~ 35km) for Multi-City Collage
    city_buckets: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for rt in routes:
        if rt["start_lat"] is not None and rt["start_lng"] is not None:
            key = f"{round(rt['start_lat'] * 3) / 3:.2f},{round(rt['start_lng'] * 3) / 3:.2f}"
            city_buckets[key].append(rt)

    return {
        "year": year,
        "available_years": avail_years or [year],
        "summary": {
            "ride_count": len(acts),
            "outdoor_route_count": len(routes),
            "city_cluster_count": len(city_buckets),
            "distance_km": round(total_dist / 1000.0, 1),
            "elevation_m": round(total_elev, 0),
            "moving_sec": total_sec,
            "total_tss": round(total_tss, 1),
        },
        "monthly": monthly,
        "records": {
            "longest_ride": _pick_max("distance_m"),
            "biggest_climb": _pick_max("elevation_gain_m"),
            "highest_np": _pick_max("normalized_power"),
            "highest_tss": _pick_max("tss"),
        },
        "routes": routes,
    }
