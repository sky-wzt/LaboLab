from __future__ import annotations

import json
import math
from datetime import date, timedelta
from pathlib import Path
from typing import Any

import numpy as np
import pyarrow.parquet as pq
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from app.deps import get_db
from app.engine.metrics import (
    MMP_DURATIONS,
    compute_coggan_profile,
    compute_fatigued_mmp,
    estimate_eftp_morton,
)

router = APIRouter(prefix="/api/fitness", tags=["fitness"])


class WellnessCheckinRequest(BaseModel):
    weight_kg: float | None = None
    resting_hr: int | None = None
    hrv_ms: float | None = None
    sleep_score: int | None = None
    sleep_duration_sec: int | None = None
    soreness: int | None = None
    fatigue: int | None = None
    stress_avg: int | None = None
    mood: int | None = None
    motivation: int | None = None
    hydration: int | None = None
    notes: str | None = None
    push_icu: bool = False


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
            WHERE item_type IN ('race', 'note', 'sick', 'injured', 'holiday', 'season')
              AND target_date BETWEEN ? AND ?
            ORDER BY target_date ASC
            """,
            ((today - timedelta(days=days)).isoformat(), (today + timedelta(days=future_days)).isoformat()),
        ).fetchall()

        ef_rows = conn.execute(
            f"""
            SELECT DATE(start_time) AS d, efficiency_factor, aerobic_decoupling_pct, normalized_power, avg_hr, title
            FROM activities
            WHERE record_status = 'active' {sport_filter}
              AND DATE(start_time) >= ?
              AND efficiency_factor IS NOT NULL AND efficiency_factor > 0
            ORDER BY start_time ASC
            """,
            ((today - timedelta(days=days)).isoformat(),),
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
    ctl_history_map: dict[str, float] = {}
    cur = sim_start
    while cur <= view_end:
        ds = cur.isoformat()
        is_future = cur > today
        tss = planned_by_day.get(ds, 0.0) if is_future else (
            actual_by_day.get(ds, 0.0) + (planned_by_day.get(ds, 0.0) if cur == today else 0.0)
        )
        tsb = ctl - atl
        tsb_pct = round((tsb / ctl) * 100.0, 1) if ctl > 5.0 else 0.0
        ctl = ctl + (tss - ctl) * k_ctl
        atl = atl + (tss - atl) * k_atl
        ctl_history_map[ds] = ctl
        prev_7_ctl = ctl_history_map.get((cur - timedelta(days=7)).isoformat(), ctl)
        ramp_rate = round(ctl - prev_7_ctl, 1)
        if cur >= view_start:
            pmc_series.append(
                {
                    "date": ds,
                    "is_future": is_future,
                    "tss": round(tss, 1),
                    "ctl": round(ctl, 1),
                    "atl": round(atl, 1),
                    "tsb": round(tsb, 1),
                    "tsb_pct": tsb_pct,
                    "ramp_rate": ramp_rate,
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
    coggan_profile = compute_coggan_profile(mmp_90d if has_90d else mmp_all, weight_kg, eftp_detail)

    # Weekly rolling 42-day eFTP trajectory across view window
    eftp_history: list[dict[str, Any]] = []
    parsed_mmp_rows: list[tuple[str, dict[str, float]]] = []
    for r in mmp_dicts:
        try:
            parsed_mmp_rows.append((r["d"], json.loads(r["mmp_json"])))
        except Exception:
            continue
    if parsed_mmp_rows:
        step_d = max(7, days // 26)
        cursor_d = view_start
        while cursor_d <= today:
            ds = cursor_d.isoformat()
            w_start = (cursor_d - timedelta(days=42)).isoformat()
            win_best: dict[str, float] = {}
            for rd, rm in parsed_mmp_rows:
                if w_start <= rd <= ds:
                    for k, v in rm.items():
                        fv = float(v)
                        if fv > win_best.get(k, 0.0):
                            win_best[k] = fv
            if win_best:
                est_pt = estimate_eftp_morton(win_best, min_duration_sec=effective_min_dur, ftp_fallback=ftp_cfg)
                eftp_history.append({"date": ds, "eftp": est_pt["eftp"], "w_prime_kj": round(est_pt["w_prime_j"] / 1000.0, 1)})
            cursor_d += timedelta(days=step_d)

    ef_history = [
        {
            "date": r["d"],
            "ef": round(float(r["efficiency_factor"]), 3),
            "decoupling_pct": round(float(r["aerobic_decoupling_pct"]), 1) if r["aerobic_decoupling_pct"] is not None else None,
            "np": r["normalized_power"],
            "avg_hr": r["avg_hr"],
            "title": r["title"],
        }
        for r in ef_rows
    ]

    today_pt = next((x for x in reversed(pmc_series) if not x["is_future"]), {"ctl": 0, "atl": 0, "tsb": 0, "tsb_pct": 0, "ramp_rate": 0})
    return {
        "current": today_pt,
        "eftp": eftp,
        "eftp_detail": eftp_detail,
        "ftp_configured": ftp_cfg,
        "indoor_ftp_configured": profile.get("indoor_ftp_w"),
        "weight_kg": weight_kg,
        "pmc_series": pmc_series,
        "events": [dict(e) for e in event_rows],
        "weekly_zones": weekly_zones,
        "eftp_history": eftp_history,
        "ef_history": ef_history,
        "coggan_profile": coggan_profile,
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


@router.get("/power-curves")
def get_multi_period_power_curves(
    preload_kj: float = Query(default=0.0, ge=0.0, le=5000.0),
    scope: str = Query(default="all", pattern="^(all|indoor|outdoor)$"),
):
    """Multi-period MMP comparison + Intervals.icu-style fatigued durability curve (after preload_kj kJ)."""
    db = get_db()
    today = date.today()
    profile = db.get_effective_profile()
    weight_kg = float(profile.get("weight_kg") or 68.0)
    ftp_cfg = float(profile.get("ftp_w") or 250.0)

    scope_sql = ""
    if scope == "indoor":
        scope_sql = "AND activity_type IN ('indoor_trainer', 'virtual_ride')"
    elif scope == "outdoor":
        scope_sql = "AND activity_type NOT IN ('indoor_trainer', 'virtual_ride')"

    with db.connect() as conn:
        rows = conn.execute(
            f"""
            SELECT id, DATE(start_time) AS d, activity_type, mmp_json, parquet_file_path, calories_kj
            FROM activities
            WHERE record_status = 'active' AND sport_type = 'cycling' {scope_sql}
            ORDER BY start_time DESC
            """
        ).fetchall()
        seasons_raw = conn.execute(
            "SELECT setting_value FROM system_settings WHERE setting_key = 'seasons_json'"
        ).fetchone()

    seasons: list[dict[str, str]] = []
    if seasons_raw and seasons_raw["setting_value"]:
        try:
            seasons = json.loads(seasons_raw["setting_value"])
        except Exception:
            seasons = []

    windows: list[dict[str, Any]] = [
        {"id": "42d", "label": "近 42 天", "start": (today - timedelta(days=42)).isoformat(), "end": today.isoformat()},
        {"id": "90d", "label": "近 90 天", "start": (today - timedelta(days=90)).isoformat(), "end": today.isoformat()},
        {"id": "this_year", "label": f"{today.year} 今年", "start": f"{today.year}-01-01", "end": f"{today.year}-12-31"},
        {"id": "last_year", "label": f"{today.year - 1} 去年", "start": f"{today.year - 1}-01-01", "end": f"{today.year - 1}-12-31"},
        {"id": "all", "label": "全历史", "start": "1900-01-01", "end": "2999-12-31"},
    ]
    for idx, s in enumerate(seasons[:6]):
        if s.get("name") and s.get("start") and s.get("end"):
            windows.append({"id": f"season_{idx}", "label": s["name"], "start": s["start"], "end": s["end"]})

    # Pre-load fatigued MMP if preload_kj > 0 (only reads Parquet for activities with >= preload_kj)
    act_mmp_cache: list[tuple[str, dict[str, float]]] = []
    for r in rows:
        if preload_kj <= 0:
            if not r["mmp_json"]:
                continue
            try:
                act_mmp_cache.append((r["d"], json.loads(r["mmp_json"])))
            except Exception:
                continue
        else:
            if float(r["calories_kj"] or 0.0) < preload_kj:
                continue
            pp = Path(r["parquet_file_path"] or "")
            if not pp.exists():
                continue
            try:
                pdf = pq.read_table(str(pp), columns=["power"]).to_pandas()
                fmmp = compute_fatigued_mmp(pdf["power"].to_numpy(dtype=np.float64), preload_kj=preload_kj)
                if fmmp:
                    act_mmp_cache.append((r["d"], fmmp))
            except Exception:
                continue

    curves: list[dict[str, Any]] = []
    for w in windows:
        best: dict[str, float] = {}
        act_cnt = 0
        for rd, m in act_mmp_cache:
            if w["start"] <= rd <= w["end"]:
                act_cnt += 1
                for k, v in m.items():
                    fv = float(v)
                    if fv > best.get(k, 0.0):
                        best[k] = round(fv, 1)
        est = estimate_eftp_morton(best, min_duration_sec=180, ftp_fallback=ftp_cfg) if best else None
        curves.append(
            {
                "id": w["id"],
                "label": w["label"],
                "start": w["start"],
                "end": w["end"],
                "activity_count": act_cnt,
                "mmp": best,
                "eftp": est["eftp"] if est else None,
                "w_prime_kj": round(est["w_prime_j"] / 1000.0, 1) if est else None,
                "model_curve": est["model_curve"] if est else {},
            }
        )

    best_90 = next((c["mmp"] for c in curves if c["id"] == "90d"), {})
    best_all = next((c["mmp"] for c in curves if c["id"] == "all"), {})
    ref_mmp = best_90 or best_all
    ref_est = estimate_eftp_morton(ref_mmp, min_duration_sec=180, ftp_fallback=ftp_cfg) if ref_mmp else None
    coggan = compute_coggan_profile(ref_mmp, weight_kg, ref_est)

    return {
        "durations": MMP_DURATIONS,
        "preload_kj": preload_kj,
        "scope": scope,
        "weight_kg": weight_kg,
        "curves": curves,
        "coggan_profile": coggan,
    }


@router.put("/wellness/{day}")
def upsert_wellness_checkin(day: str, payload: WellnessCheckinRequest):
    """Save daily subjective & objective wellness check-in locally (and optionally sync to ICU)."""
    day_str = day[:10]
    try:
        date.fromisoformat(day_str)
    except ValueError:
        raise HTTPException(status_code=400, detail="日期格式应为 YYYY-MM-DD")

    db = get_db()
    fields = {
        "weight_kg": payload.weight_kg,
        "resting_hr": payload.resting_hr,
        "hrv_ms": payload.hrv_ms,
        "sleep_score": payload.sleep_score,
        "sleep_duration_sec": payload.sleep_duration_sec,
        "soreness": payload.soreness,
        "fatigue": payload.fatigue,
        "stress_avg": payload.stress_avg,
        "mood": payload.mood,
        "motivation": payload.motivation,
        "hydration": payload.hydration,
        "notes": payload.notes,
    }
    non_null = {k: v for k, v in fields.items() if v is not None}

    with db.connect() as conn:
        exists = conn.execute("SELECT date FROM daily_wellness WHERE date = ?", (day_str,)).fetchone()
        if exists:
            if non_null:
                set_sql = ", ".join(f"{k} = ?" for k in non_null) + ", updated_at = CURRENT_TIMESTAMP"
                conn.execute(f"UPDATE daily_wellness SET {set_sql} WHERE date = ?", list(non_null.values()) + [day_str])
        else:
            cols = ["date", "source"] + list(non_null.keys())
            placeholders = ", ".join(["?"] * len(cols))
            conn.execute(
                f"INSERT INTO daily_wellness ({', '.join(cols)}) VALUES ({placeholders})",
                [day_str, "manual"] + list(non_null.values()),
            )
        saved = dict(conn.execute("SELECT * FROM daily_wellness WHERE date = ?", (day_str,)).fetchone())

    icu_status = "skipped"
    if payload.push_icu:
        try:
            import requests
            from app.engine.integrations import _load_cred

            cred = _load_cred(db, "icu")
            if cred and cred.get("athlete_id") and cred.get("api_key"):
                icu_body: dict[str, Any] = {}
                if payload.weight_kg is not None:
                    icu_body["weight"] = payload.weight_kg
                if payload.resting_hr is not None:
                    icu_body["restingHR"] = payload.resting_hr
                if payload.hrv_ms is not None:
                    icu_body["hrv"] = payload.hrv_ms
                if payload.sleep_score is not None:
                    icu_body["sleepScore"] = payload.sleep_score
                if payload.sleep_duration_sec is not None:
                    icu_body["sleepSecs"] = payload.sleep_duration_sec
                if payload.soreness is not None:
                    icu_body["soreness"] = payload.soreness
                if payload.fatigue is not None:
                    icu_body["fatigue"] = payload.fatigue
                if payload.mood is not None:
                    icu_body["mood"] = payload.mood
                if payload.motivation is not None:
                    icu_body["motivation"] = payload.motivation
                if payload.hydration is not None:
                    icu_body["hydration"] = payload.hydration
                if payload.notes is not None:
                    icu_body["comments"] = payload.notes
                if icu_body:
                    resp = requests.put(
                        f"https://intervals.icu/api/v1/athlete/{cred['athlete_id']}/wellness/{day_str}",
                        auth=("API_KEY", cred["api_key"]),
                        json=icu_body,
                        timeout=15,
                    )
                    icu_status = "synced" if resp.ok else f"failed:{resp.status_code}"
        except Exception as exc:
            icu_status = f"error:{exc}"

    return {"status": "ok", "icu_sync": icu_status, "wellness": saved}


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
