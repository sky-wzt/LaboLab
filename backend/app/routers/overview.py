from __future__ import annotations

import json
import math
from datetime import date, timedelta
from typing import Any

from fastapi import APIRouter, Query

from app.config import APP_VERSION
from app.deps import get_db

router = APIRouter(prefix="/api/overview", tags=["overview"])


def _compute_current_pmc(conn, sport_scope: str = "cycling") -> dict[str, Any]:
    sport_filter = "AND sport_type = 'cycling'" if sport_scope == "cycling" else ""
    rows = conn.execute(
        f"""
        SELECT DATE(start_time) AS d, SUM(COALESCE(tss, 0)) AS total_tss
        FROM activities
        WHERE record_status = 'active' {sport_filter}
        GROUP BY DATE(start_time)
        """
    ).fetchall()
    by_day = {r["d"]: float(r["total_tss"] or 0.0) for r in rows}
    today = date.today()
    if not by_day:
        return {"ctl": 0.0, "atl": 0.0, "tsb": 0.0, "series": []}

    start_d = min(date.fromisoformat(d) for d in by_day)
    ctl = 0.0
    atl = 0.0
    k_ctl = 1.0 - math.exp(-1.0 / 42.0)
    k_atl = 1.0 - math.exp(-1.0 / 7.0)
    history = []
    cur = start_d
    while cur <= today:
        ds = cur.isoformat()
        tss = by_day.get(ds, 0.0)
        tsb = ctl - atl
        ctl = ctl + (tss - ctl) * k_ctl
        atl = atl + (tss - atl) * k_atl
        if cur >= today - timedelta(days=45):
            history.append({"date": ds, "ctl": round(ctl, 1), "atl": round(atl, 1), "tsb": round(tsb, 1)})
        cur += timedelta(days=1)

    latest = history[-1] if history else {"ctl": 0.0, "atl": 0.0, "tsb": 0.0}
    return {"ctl": latest["ctl"], "atl": latest["atl"], "tsb": latest["tsb"], "series": history}


@router.get("/summary")
def get_overview_summary(
    period: str = Query(default="week", pattern="^(week|month|year|all)$"),
    sport_scope: str = Query(default="cycling", pattern="^(cycling|all)$"),
):
    db = get_db()
    today = date.today()
    if period == "week":
        start_d = today - timedelta(days=today.weekday())
    elif period == "month":
        start_d = today.replace(day=1)
    elif period == "year":
        start_d = today.replace(month=1, day=1)
    else:
        start_d = date(2000, 1, 1)

    sport_filter = "AND sport_type = 'cycling'" if sport_scope == "cycling" else ""
    with db.connect() as conn:
        kpi = conn.execute(
            f"""
            SELECT
                COUNT(*) AS ride_count,
                COALESCE(SUM(distance_m), 0) AS total_distance_m,
                COALESCE(SUM(elevation_gain_m), 0) AS total_elevation_m,
                COALESCE(SUM(moving_time_sec), 0) AS total_moving_sec,
                COALESCE(SUM(tss), 0) AS total_tss
            FROM activities
            WHERE record_status = 'active' AND DATE(start_time) >= ? {sport_filter}
            """,
            (start_d.isoformat(),),
        ).fetchone()

        recent = conn.execute(
            """
            SELECT id, title, sport_type, activity_type, start_time, moving_time_sec,
                   distance_m, elevation_gain_m, avg_power, normalized_power,
                   tss, tss_source, avg_hr, simplified_polyline
            FROM activities
            WHERE record_status = 'active'
            ORDER BY start_time DESC
            LIMIT 6
            """
        ).fetchall()

        upcoming = conn.execute(
            """
            SELECT id, target_date, title, planned_duration_sec, planned_tss, planned_if,
                   steps_json, linked_activity_id
            FROM calendar_items
            WHERE item_type = 'workout' AND target_date >= ?
            ORDER BY target_date ASC, id ASC
            LIMIT 5
            """,
            (today.isoformat(),),
        ).fetchall()

        races = conn.execute(
            """
            SELECT id, target_date, title, race_priority
            FROM calendar_items
            WHERE item_type = 'race' AND target_date >= ?
            ORDER BY target_date ASC
            LIMIT 3
            """,
            (today.isoformat(),),
        ).fetchall()

        # Weekly compliance (Mon..Sun)
        ws = today - timedelta(days=today.weekday())
        we = ws + timedelta(days=6)
        wk_plan = conn.execute(
            """
            SELECT COALESCE(SUM(planned_tss), 0) AS tss, COALESCE(SUM(planned_duration_sec), 0) AS dur
            FROM calendar_items
            WHERE item_type = 'workout' AND target_date BETWEEN ? AND ?
            """,
            (ws.isoformat(), we.isoformat()),
        ).fetchone()
        wk_act = conn.execute(
            f"""
            SELECT COALESCE(SUM(tss), 0) AS tss, COALESCE(SUM(moving_time_sec), 0) AS dur
            FROM activities
            WHERE record_status = 'active' AND DATE(start_time) BETWEEN ? AND ? {sport_filter}
            """,
            (ws.isoformat(), we.isoformat()),
        ).fetchone()

        pmc = _compute_current_pmc(conn, sport_scope=sport_scope)

        wellness_rows = conn.execute(
            "SELECT * FROM daily_wellness ORDER BY date DESC LIMIT 14"
        ).fetchall()
        wellness = [dict(w) for w in reversed(wellness_rows)]

    profile = db.get_effective_profile()
    recent_out = []
    for r in recent:
        d = dict(r)
        d["simplified_polyline"] = json.loads(d["simplified_polyline"]) if d.get("simplified_polyline") else []
        recent_out.append(d)

    upcoming_out = []
    for u in upcoming:
        d = dict(u)
        d["steps"] = json.loads(d["steps_json"]) if d.get("steps_json") else None
        d.pop("steps_json", None)
        upcoming_out.append(d)

    races_out = []
    for r in races:
        rd = date.fromisoformat(r["target_date"])
        races_out.append({**dict(r), "days_remaining": (rd - today).days})

    return {
        "version": APP_VERSION,
        "profile": {
            "ftp_w": profile.get("ftp_w"),
            "weight_kg": profile.get("weight_kg"),
            "w_per_kg": round(float(profile.get("ftp_w") or 0) / float(profile.get("weight_kg") or 1), 2),
            "lthr": profile.get("lthr"),
        },
        "kpi": {
            "period": period,
            "ride_count": int(kpi["ride_count"]),
            "distance_km": round(float(kpi["total_distance_m"]) / 1000.0, 1),
            "elevation_m": round(float(kpi["total_elevation_m"]), 0),
            "moving_sec": int(kpi["total_moving_sec"]),
            "total_tss": round(float(kpi["total_tss"]), 1),
        },
        "weekly_compliance": {
            "planned_tss": round(float(wk_plan["tss"]), 1),
            "actual_tss": round(float(wk_act["tss"]), 1),
            "planned_duration_sec": int(wk_plan["dur"]),
            "actual_duration_sec": int(wk_act["dur"]),
        },
        "pmc": pmc,
        "wellness": wellness,
        "recent_rides": recent_out,
        "upcoming_workouts": upcoming_out,
        "upcoming_races": races_out,
    }
