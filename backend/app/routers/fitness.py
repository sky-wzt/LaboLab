from __future__ import annotations

import json
import math
from datetime import date, timedelta
from typing import Any

from fastapi import APIRouter, Query

from app.deps import get_db
from app.engine.metrics import MMP_DURATIONS, estimate_eftp_morton

router = APIRouter(prefix="/api/fitness", tags=["fitness"])


def _aggregate_mmp(rows: list[dict[str, Any]], cutoff: str | None = None) -> dict[str, float]:
    best: dict[str, float] = {}
    for r in rows:
        if cutoff and r["d"] < cutoff:
            continue
        try:
            m = json.loads(r["mmp_json"])
        except Exception:
            continue
        for k, v in m.items():
            fv = float(v)
            if fv > best.get(k, 0.0):
                best[k] = round(fv, 1)
    return best


def _classify_phenotype(w5s: float, w1m: float, w5m: float, w20m: float) -> dict[str, Any]:
    # Reference amateur ceilings (W/kg) for 0..100 radar normalization
    scores = {
        "sprint_5s": min(100, round((w5s / 20.0) * 100, 1)),
        "anaerobic_1m": min(100, round((w1m / 9.5) * 100, 1)),
        "vo2max_5m": min(100, round((w5m / 6.0) * 100, 1)),
        "threshold_20m": min(100, round((w20m / 5.0) * 100, 1)),
    }
    top = max(scores, key=lambda k: scores[k])
    low = min(scores, key=lambda k: scores[k])
    spread = scores[top] - scores[low]
    if spread < 10:
        archetype = "全能型 All-Rounder"
    elif top == "sprint_5s":
        archetype = "冲刺手 Sprinter"
    elif top == "anaerobic_1m":
        archetype = "突围/古典赛手 Puncheur"
    elif top == "vo2max_5m":
        archetype = "爬坡手 Climber"
    else:
        archetype = "计时赛/巡航手 TT Specialist"

    weak_map = {
        "sprint_5s": "5秒冲刺爆发",
        "anaerobic_1m": "1分钟无氧耐受",
        "vo2max_5m": "5分钟最大摄氧 (VO2Max)",
        "threshold_20m": "20分钟乳酸阈值耐力",
    }
    return {
        "archetype": archetype,
        "weakness": weak_map[low],
        "scores": scores,
        "w_per_kg": {
            "5s": round(w5s, 2),
            "1m": round(w1m, 2),
            "5m": round(w5m, 2),
            "20m": round(w20m, 2),
        },
    }


@router.get("/summary")
def get_fitness_summary(
    days: int = Query(default=90, ge=30, le=730),
    future_days: int = Query(default=30, ge=7, le=60),
    sport_scope: str = Query(default="cycling", pattern="^(cycling|all)$"),
    tau_ctl: int = Query(default=42, ge=14, le=90),
    tau_atl: int = Query(default=7, ge=3, le=21),
    eftp_min_duration: int | None = Query(default=None, ge=60, le=3600),
):
    db = get_db()
    today = date.today()
    sport_filter = "AND sport_type = 'cycling'" if sport_scope == "cycling" else ""

    with db.connect() as conn:
        act_rows = conn.execute(
            f"""
            SELECT DATE(start_time) AS d, SUM(COALESCE(tss, 0)) AS total_tss
            FROM activities
            WHERE record_status = 'active' {sport_filter}
            GROUP BY DATE(start_time)
            """
        ).fetchall()

        plan_rows = conn.execute(
            """
            SELECT target_date AS d, SUM(COALESCE(planned_tss, 0)) AS total_tss
            FROM calendar_items
            WHERE item_type = 'workout' AND linked_activity_id IS NULL AND target_date >= ?
            GROUP BY target_date
            """,
            (today.isoformat(),),
        ).fetchall()

        event_rows = conn.execute(
            """
            SELECT target_date AS d, item_type, title, race_priority, note_tag
            FROM calendar_items
            WHERE item_type IN ('race', 'note')
              AND target_date BETWEEN ? AND ?
            ORDER BY target_date ASC
            """,
            ((today - timedelta(days=days)).isoformat(), (today + timedelta(days=future_days)).isoformat()),
        ).fetchall()

        zone_rows = conn.execute(
            f"""
            SELECT DATE(start_time) AS d, zones_json
            FROM activities
            WHERE record_status = 'active' {sport_filter}
              AND DATE(start_time) >= ? AND zones_json IS NOT NULL
            ORDER BY start_time ASC
            """,
            ((today - timedelta(days=min(days, 120))).isoformat(),),
        ).fetchall()

        mmp_rows = conn.execute(
            """
            SELECT DATE(start_time) AS d, mmp_json
            FROM activities
            WHERE record_status = 'active' AND sport_type = 'cycling' AND mmp_json IS NOT NULL
            """
        ).fetchall()

        min_dur_row = conn.execute(
            "SELECT setting_value FROM system_settings WHERE setting_key = 'eftp_min_duration_sec'"
        ).fetchone()

    actual_by_day = {r["d"]: float(r["total_tss"] or 0.0) for r in act_rows}
    planned_by_day = {r["d"]: float(r["total_tss"] or 0.0) for r in plan_rows}

    # Build continuous PMC series (history + future projection)
    all_dates = list(actual_by_day.keys()) + [today.isoformat()]
    sim_start = min(date.fromisoformat(d) for d in all_dates)
    view_start = today - timedelta(days=days)
    view_end = today + timedelta(days=future_days)

    ctl = 0.0
    atl = 0.0
    k_ctl = 1.0 - math.exp(-1.0 / float(tau_ctl))
    k_atl = 1.0 - math.exp(-1.0 / float(tau_atl))

    pmc_series: list[dict[str, Any]] = []
    cur = sim_start
    while cur <= view_end:
        ds = cur.isoformat()
        is_future = cur > today
        tss = planned_by_day.get(ds, 0.0) if is_future else (
            actual_by_day.get(ds, 0.0) + (planned_by_day.get(ds, 0.0) if cur == today else 0.0)
        )
        tsb = ctl - atl
        ctl = ctl + (tss - ctl) * k_ctl
        atl = atl + (tss - atl) * k_atl
        if cur >= view_start:
            pmc_series.append(
                {
                    "date": ds,
                    "is_future": is_future,
                    "tss": round(tss, 1),
                    "ctl": round(ctl, 1),
                    "atl": round(atl, 1),
                    "tsb": round(tsb, 1),
                }
            )
        cur += timedelta(days=1)

    # Weekly power 7-zone distribution (Monday-based)
    wk_map: dict[str, list[int]] = {}
    for r in zone_rows:
        try:
            z = json.loads(r["zones_json"])
            pz = z.get("power") or []
            if len(pz) < 7:
                continue
        except Exception:
            continue
        d_obj = date.fromisoformat(r["d"])
        ws = (d_obj - timedelta(days=d_obj.weekday())).isoformat()
        if ws not in wk_map:
            wk_map[ws] = [0] * 7
        for i in range(7):
            wk_map[ws][i] += int(pz[i] or 0)

    weekly_zones = []
    for ws in sorted(wk_map.keys())[-12:]:
        secs = wk_map[ws]
        total = max(1, sum(secs))
        weekly_zones.append(
            {
                "week_start": ws,
                "minutes": [round(s / 60.0, 1) for s in secs],
                "pcts": [round((s / total) * 100.0, 1) for s in secs],
                "total_min": round(sum(secs) / 60.0, 1),
            }
        )

    # Multi-window MMP & eFTP / Phenotype
    mmp_dicts = [dict(r) for r in mmp_rows]
    mmp_30d = _aggregate_mmp(mmp_dicts, (today - timedelta(days=30)).isoformat())
    mmp_90d = _aggregate_mmp(mmp_dicts, (today - timedelta(days=90)).isoformat())
    mmp_year = _aggregate_mmp(mmp_dicts, today.replace(month=1, day=1).isoformat())
    mmp_all = _aggregate_mmp(mmp_dicts, None)

    profile = db.get_effective_profile()
    weight_kg = float(profile.get("weight_kg") or 68.0)
    ftp_cfg = float(profile.get("ftp_w") or 250.0)

    # Resolve eFTP minimum detection duration (default 180s = 3m, same as Intervals.icu)
    saved_min_dur = 180
    if min_dur_row and min_dur_row["setting_value"]:
        try:
            saved_min_dur = max(60, min(3600, int(float(min_dur_row["setting_value"]))))
        except Exception:
            saved_min_dur = 180
    effective_min_dur = eftp_min_duration if eftp_min_duration is not None else saved_min_dur

    # Estimate eFTP using Intervals.icu-style multi-duration Morton 3-Parameter CP model
    has_90d = any(int(k) >= effective_min_dur for k in mmp_90d.keys() if k.isdigit())
    eftp_detail = estimate_eftp_morton(
        mmp_90d if has_90d else mmp_all,
        min_duration_sec=effective_min_dur,
        ftp_fallback=ftp_cfg,
        source_window="90d" if has_90d else "all",
    )
    eftp = eftp_detail["eftp"]

    p20 = mmp_90d.get("1200") or mmp_all.get("1200") or 0.0
    p5 = mmp_90d.get("300") or mmp_all.get("300") or 0.0
    p1 = mmp_90d.get("60") or mmp_all.get("60") or 0.0
    p5s = mmp_90d.get("5") or mmp_all.get("5") or 0.0

    phenotype = _classify_phenotype(
        p5s / weight_kg if weight_kg > 0 else 0,
        p1 / weight_kg if weight_kg > 0 else 0,
        p5 / weight_kg if weight_kg > 0 else 0,
        p20 / weight_kg if weight_kg > 0 else 0,
    )

    today_pt = next((x for x in reversed(pmc_series) if not x["is_future"]), {"ctl": 0, "atl": 0, "tsb": 0})
    return {
        "current": today_pt,
        "eftp": eftp,
        "eftp_detail": eftp_detail,
        "ftp_configured": ftp_cfg,
        "weight_kg": weight_kg,
        "pmc_series": pmc_series,
        "events": [dict(e) for e in event_rows],
        "weekly_zones": weekly_zones,
        "mmp": {
            "durations": MMP_DURATIONS,
            "d30": mmp_30d,
            "d90": mmp_90d,
            "year": mmp_year,
            "all": mmp_all,
            "model_curve": eftp_detail.get("model_curve") or {},
        },
        "phenotype": phenotype,
    }


@router.get("/wellness")
def get_fitness_wellness(days: int = Query(default=90, ge=7, le=365)):
    db = get_db()
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT * FROM daily_wellness ORDER BY date DESC LIMIT ?", (days,)
        ).fetchall()
    items = [dict(r) for r in reversed(rows)]

    # Compute 7-day rolling HRV average
    hrv_vals: list[float | None] = [x.get("hrv_ms") for x in items]
    for i, item in enumerate(items):
        win = [v for v in hrv_vals[max(0, i - 6) : i + 1] if v is not None]
        item["hrv_7d_avg"] = round(sum(win) / len(win), 1) if win else None

    # Dynamic readiness assessment
    latest = items[-1] if items else None
    readiness = {"level": "unknown", "label": "暂无恢复数据", "color": "slate"}
    if latest:
        score = 0
        checks = 0
        if latest.get("sleep_score") is not None:
            checks += 1
            score += 2 if latest["sleep_score"] >= 80 else (1 if latest["sleep_score"] >= 65 else 0)
        if latest.get("body_battery_high") is not None:
            checks += 1
            score += 2 if latest["body_battery_high"] >= 75 else (1 if latest["body_battery_high"] >= 50 else 0)
        if latest.get("hrv_status"):
            checks += 1
            st = str(latest["hrv_status"]).upper()
            score += 2 if "BALANCED" in st else (1 if "UNBALANCED" in st else 0)
        if checks > 0:
            ratio = score / (checks * 2)
            if ratio >= 0.75:
                readiness = {"level": "prime", "label": "状态极佳 · 适合高强度", "color": "emerald"}
            elif ratio >= 0.45:
                readiness = {"level": "moderate", "label": "恢复平稳 · 适合有氧/节奏", "color": "cyan"}
            else:
                readiness = {"level": "low", "label": "疲劳偏高 · 建议主动恢复", "color": "amber"}

    return {
        "latest": latest,
        "readiness": readiness,
        "series": items,
    }
