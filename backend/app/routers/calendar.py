from __future__ import annotations

import json
import math
from datetime import date, timedelta
from typing import Any
from pathlib import Path
from urllib.parse import quote

import numpy as np
import pyarrow.parquet as pq
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel

from app.deps import get_db
from app.engine.metrics import classify_tid, compute_skyline
from app.engine.workout_dsl import (
    estimate_workout_load,
    format_dsl,
    parse_dsl,
    scale_steps_intensity,
)
from app.engine.workout_export import export_fit_workout_bytes, export_zwo_bytes

router = APIRouter(tags=["calendar & workouts"])


class CalendarItemCreate(BaseModel):
    target_date: str
    item_type: str = "workout"  # workout, race, note, block, sick, injured, holiday, season, target
    end_date: str | None = None
    title: str
    description: str | None = None
    source_workout_id: int | None = None
    dsl_text: str | None = None
    steps_json: dict[str, Any] | None = None
    planned_duration_sec: int | None = None
    planned_tss: float | None = None
    distance_target_km: float | None = None
    race_priority: str | None = None
    note_tag: str | None = None
    block_color: str | None = None


class CalendarItemPatch(BaseModel):
    target_date: str | None = None
    end_date: str | None = None
    title: str | None = None
    description: str | None = None
    dsl_text: str | None = None
    steps_json: dict[str, Any] | None = None
    planned_duration_sec: int | None = None
    planned_tss: float | None = None
    distance_target_km: float | None = None
    race_priority: str | None = None
    note_tag: str | None = None
    block_color: str | None = None


class PairRequest(BaseModel):
    activity_id: int


class CopyWeekRequest(BaseModel):
    source_week_start: str  # Monday YYYY-MM-DD
    target_week_start: str  # Monday YYYY-MM-DD
    intensity_scale: float = 1.0


class WorkoutCreate(BaseModel):
    title: str
    category: str = "endurance"
    dsl_text: str | None = None
    steps_json: dict[str, Any] | None = None


class ParseDslRequest(BaseModel):
    dsl_text: str
    target_date: str | None = None


class ExportWorkoutRequest(BaseModel):
    title: str = "Labolab Workout"
    description: str = ""
    dsl_text: str | None = None
    steps_json: dict[str, Any] | None = None
    workout_id: int | None = None
    calendar_item_id: int | None = None
    tolerance_pct: float | None = None
    ramp_mode: str | None = None


def _compute_daily_ctl(conn, end_date: date, sport_scope: str = "cycling") -> dict[str, float]:
    """Compute daily CTL (tau=42) up to end_date (including planned TSS for future days)."""
    sport_filter = "AND sport_type = 'cycling'" if sport_scope == "cycling" else ""
    act_rows = conn.execute(
        f"""
        SELECT DATE(start_time) AS d, SUM(COALESCE(tss, 0)) AS total_tss
        FROM activities
        WHERE record_status = 'active' {sport_filter}
        GROUP BY DATE(start_time)
        """
    ).fetchall()
    actual_by_day = {r["d"]: float(r["total_tss"] or 0.0) for r in act_rows}

    today = date.today()
    plan_rows = conn.execute(
        """
        SELECT target_date AS d, SUM(COALESCE(planned_tss, 0)) AS total_tss
        FROM calendar_items
        WHERE item_type = 'workout' AND linked_activity_id IS NULL AND target_date >= ?
        GROUP BY target_date
        """,
        (today.isoformat(),),
    ).fetchall()
    planned_by_day = {r["d"]: float(r["total_tss"] or 0.0) for r in plan_rows}

    all_dates = list(actual_by_day.keys()) + list(planned_by_day.keys())
    if not all_dates:
        return {}
    start_d = min(date.fromisoformat(d) for d in all_dates)
    if start_d > end_date:
        return {}

    ctl = 0.0
    k_ctl = 1.0 - math.exp(-1.0 / 42.0)
    ctl_map: dict[str, float] = {}
    cur = start_d
    while cur <= end_date:
        ds = cur.isoformat()
        tss = actual_by_day.get(ds, 0.0)
        if cur >= today:
            tss += planned_by_day.get(ds, 0.0)
        ctl = ctl + (tss - ctl) * k_ctl
        ctl_map[ds] = round(ctl, 1)
        cur += timedelta(days=1)
    return ctl_map


def _resolve_steps_and_load(
    db,
    dsl_text: str | None,
    steps_doc: dict[str, Any] | None,
    target_date: str | None,
) -> tuple[str | None, dict[str, Any] | None, dict[str, Any], float]:
    profile = db.get_effective_profile(target_date)
    ftp_w = float(profile.get("ftp_w") or 250.0)
    p_zones = json.loads(profile.get("power_zones_json") or "[55,75,90,105,120,150,999]")

    if dsl_text is not None and steps_doc is None:
        steps_doc, errors = parse_dsl(dsl_text, p_zones)
        if errors and not steps_doc["steps"]:
            raise HTTPException(status_code=422, detail=f"DSL 解析错误: 第 {errors[0]['line']} 行 {errors[0]['message']}")
    elif steps_doc is not None and dsl_text is None:
        dsl_text = format_dsl(steps_doc)

    if steps_doc is None:
        return dsl_text, None, {"duration_sec": 0, "estimated_np": 0, "estimated_if": 0, "estimated_tss": 0}, ftp_w

    est = estimate_workout_load(steps_doc, ftp_w)
    return dsl_text, steps_doc, est, ftp_w


@router.get("/api/calendar/range")
def get_calendar_range(
    start: str = Query(..., description="YYYY-MM-DD"),
    end: str = Query(..., description="YYYY-MM-DD"),
    sport_scope: str = Query(default="cycling", pattern="^(cycling|all)$"),
):
    db = get_db()
    start_d = date.fromisoformat(start[:10])
    end_d = date.fromisoformat(end[:10])

    with db.connect() as conn:
        cal_rows = conn.execute(
            """
            SELECT * FROM calendar_items
            WHERE (target_date BETWEEN ? AND ?)
               OR (item_type = 'block' AND target_date <= ? AND COALESCE(end_date, target_date) >= ?)
            ORDER BY target_date ASC, id ASC
            """,
            (start_d.isoformat(), end_d.isoformat(), end_d.isoformat(), start_d.isoformat()),
        ).fetchall()

        act_rows = conn.execute(
            """
            SELECT id, title, sport_type, activity_type, start_time, moving_time_sec,
                   distance_m, elevation_gain_m, avg_power, normalized_power,
                   intensity_factor, tss, tss_source, avg_hr, efficiency_factor,
                   zones_json, skyline_json, parquet_file_path, ftp_snapshot
            FROM activities
            WHERE record_status = 'active' AND DATE(start_time) BETWEEN ? AND ?
            ORDER BY start_time ASC
            """,
            (start_d.isoformat(), end_d.isoformat()),
        ).fetchall()

        well_rows = conn.execute(
            """
            SELECT date, sleep_score, sleep_duration_sec, hrv_ms, resting_hr,
                   body_battery_high, weight_kg, soreness, fatigue, mood, stress_avg
            FROM daily_wellness
            WHERE date BETWEEN ? AND ?
            """,
            (start_d.isoformat(), end_d.isoformat()),
        ).fetchall()

        ctl_map = _compute_daily_ctl(conn, end_d, sport_scope=sport_scope)

    activities_by_id: dict[int, dict[str, Any]] = {}
    skyline_updates: list[tuple[str, int]] = []
    for r in act_rows:
        ad = dict(r)
        sky: list[dict[str, Any]] = []
        if ad.get("skyline_json"):
            try:
                sky = json.loads(ad["skyline_json"])
            except Exception:
                sky = []
        elif ad.get("parquet_file_path") and ad.get("avg_power"):
            pp = Path(ad["parquet_file_path"])
            if pp.exists():
                try:
                    pdf = pq.read_table(str(pp), columns=["power"]).to_pandas()
                    sky = compute_skyline(pdf["power"].to_numpy(dtype=np.float64), float(ad.get("ftp_snapshot") or 250.0), bins=12)
                    if sky:
                        skyline_updates.append((json.dumps(sky), ad["id"]))
                except Exception:
                    sky = []
        ad["skyline"] = sky
        ad.pop("parquet_file_path", None)
        ad.pop("skyline_json", None)
        activities_by_id[ad["id"]] = ad

    if skyline_updates:
        with db.connect() as conn:
            conn.executemany("UPDATE activities SET skyline_json = ? WHERE id = ?", skyline_updates)

    wellness_by_date = {r["date"]: dict(r) for r in well_rows}
    linked_act_ids = {r["linked_activity_id"] for r in cal_rows if r["linked_activity_id"]}

    items = []
    for r in cal_rows:
        d = dict(r)
        d["steps"] = json.loads(d["steps_json"]) if d.get("steps_json") else None
        linked = activities_by_id.get(d["linked_activity_id"]) if d["linked_activity_id"] else None
        d["linked_activity"] = linked
        if linked and d.get("planned_tss") and d["planned_tss"] > 0 and linked.get("tss") is not None:
            pct = round((float(linked["tss"]) / float(d["planned_tss"])) * 100.0, 1)
            d["compliance_pct"] = pct
            d["compliance_status"] = "green" if 85 <= pct <= 115 else ("yellow" if pct < 85 else "red")
        else:
            d["compliance_pct"] = None
            d["compliance_status"] = None
        items.append(d)

    unlinked_activities = [ad for aid, ad in activities_by_id.items() if aid not in linked_act_ids]

    # Build Monday-based weekly rollups
    week_start = start_d - timedelta(days=start_d.weekday())
    weekly_rollups = []
    while week_start <= end_d:
        week_end = week_start + timedelta(days=6)
        ws_str, we_str = week_start.isoformat(), week_end.isoformat()

        planned_dur = 0
        planned_tss = 0.0
        target_dur = 0
        target_tss = 0.0
        target_dist_km = 0.0
        for it in items:
            if ws_str <= it["target_date"] <= we_str:
                if it["item_type"] == "workout":
                    planned_dur += int(it.get("planned_duration_sec") or 0)
                    planned_tss += float(it.get("planned_tss") or 0.0)
                elif it["item_type"] == "target":
                    target_dur += int(it.get("planned_duration_sec") or 0)
                    target_tss += float(it.get("planned_tss") or 0.0)
                    target_dist_km += float(it.get("distance_target_km") or 0.0)

        actual_dur = 0
        actual_tss = 0.0
        actual_dist = 0.0
        actual_elev = 0.0
        wk_zones = [0] * 7
        for a in activities_by_id.values():
            ad = str(a["start_time"])[:10]
            if ws_str <= ad <= we_str:
                if sport_scope == "cycling" and a["sport_type"] != "cycling":
                    continue
                actual_dur += int(a["moving_time_sec"] or 0)
                actual_tss += float(a["tss"] or 0.0)
                actual_dist += float(a["distance_m"] or 0.0)
                actual_elev += float(a["elevation_gain_m"] or 0.0)
                if a.get("zones_json"):
                    try:
                        pz = json.loads(a["zones_json"]).get("power") or []
                        for zi in range(min(7, len(pz))):
                            wk_zones[zi] += int(pz[zi] or 0)
                    except Exception:
                        pass

        prev_sun = (week_start - timedelta(days=1)).isoformat()
        ctl_end = ctl_map.get(we_str, 0.0)
        ctl_prev = ctl_map.get(prev_sun, 0.0)
        ramp_rate = round(ctl_end - ctl_prev, 1)
        eff_target_tss = target_tss if target_tss > 0 else planned_tss
        eff_target_dur = target_dur if target_dur > 0 else planned_dur

        weekly_rollups.append(
            {
                "week_start": ws_str,
                "week_end": we_str,
                "planned_duration_sec": planned_dur,
                "actual_duration_sec": actual_dur,
                "planned_tss": round(planned_tss, 1),
                "actual_tss": round(actual_tss, 1),
                "target_duration_sec": eff_target_dur,
                "target_tss": round(eff_target_tss, 1),
                "target_distance_km": round(target_dist_km, 1),
                "actual_distance_km": round(actual_dist / 1000.0, 1),
                "actual_elevation_m": round(actual_elev, 0),
                "ctl_end": ctl_end,
                "ramp_rate": ramp_rate,
                "ramp_warning": ramp_rate > 7.0,
                "zone_secs": wk_zones,
                "tid": classify_tid(wk_zones),
            }
        )
        week_start += timedelta(days=7)

    return {
        "items": items,
        "unlinked_activities": unlinked_activities,
        "weekly_rollups": weekly_rollups,
        "wellness_by_date": wellness_by_date,
    }


@router.post("/api/calendar/items")
def create_calendar_item(payload: CalendarItemCreate):
    db = get_db()
    dsl_text = payload.dsl_text
    steps_doc = payload.steps_json

    if payload.source_workout_id and dsl_text is None and steps_doc is None:
        with db.connect() as conn:
            w = conn.execute(
                "SELECT title, dsl_text, steps_json FROM workouts_library WHERE id = ?",
                (payload.source_workout_id,),
            ).fetchone()
            if not w:
                raise HTTPException(status_code=404, detail="源课表模板不存在")
            dsl_text = w["dsl_text"]
            steps_doc = json.loads(w["steps_json"])

    if payload.item_type == "workout":
        dsl_text, steps_doc, est, ftp_w = _resolve_steps_and_load(db, dsl_text, steps_doc, payload.target_date)
    else:
        est = {
            "duration_sec": int(payload.planned_duration_sec or 0),
            "estimated_np": None,
            "estimated_if": None,
            "estimated_tss": float(payload.planned_tss or 0),
        }
        ftp_w = None

    with db.connect() as conn:
        cur = conn.execute(
            """
            INSERT INTO calendar_items (
                target_date, item_type, end_date, title, description,
                source_workout_id, dsl_text, steps_json,
                planned_duration_sec, planned_np, planned_if, planned_tss, distance_target_km, ftp_snapshot,
                race_priority, note_tag, block_color
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload.target_date[:10],
                payload.item_type,
                payload.end_date[:10] if payload.end_date else None,
                payload.title.strip() or "未命名项目",
                payload.description,
                payload.source_workout_id,
                dsl_text,
                json.dumps(steps_doc, ensure_ascii=False) if steps_doc else None,
                est["duration_sec"],
                est["estimated_np"],
                est["estimated_if"],
                est["estimated_tss"],
                payload.distance_target_km,
                ftp_w,
                payload.race_priority,
                payload.note_tag,
                payload.block_color,
            ),
        )
        new_id = int(cur.lastrowid)
    return {"id": new_id, "planned_tss": est["estimated_tss"]}


@router.patch("/api/calendar/items/{item_id}")
def patch_calendar_item(item_id: int, payload: CalendarItemPatch):
    db = get_db()
    with db.connect() as conn:
        existing = conn.execute("SELECT * FROM calendar_items WHERE id = ?", (item_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="日历项不存在")
        ex = dict(existing)

    new_date = payload.target_date[:10] if payload.target_date else ex["target_date"]
    updates: dict[str, Any] = {}
    if payload.target_date is not None:
        updates["target_date"] = new_date
    if payload.end_date is not None:
        updates["end_date"] = payload.end_date[:10]
    if payload.title is not None:
        updates["title"] = payload.title.strip()
    if payload.description is not None:
        updates["description"] = payload.description
    if payload.race_priority is not None:
        updates["race_priority"] = payload.race_priority
    if payload.note_tag is not None:
        updates["note_tag"] = payload.note_tag
    if payload.block_color is not None:
        updates["block_color"] = payload.block_color
    if payload.planned_duration_sec is not None and ex["item_type"] != "workout":
        updates["planned_duration_sec"] = int(payload.planned_duration_sec)
    if payload.planned_tss is not None and ex["item_type"] != "workout":
        updates["planned_tss"] = float(payload.planned_tss)
    if payload.distance_target_km is not None:
        updates["distance_target_km"] = float(payload.distance_target_km)

    if ex["item_type"] == "workout" and (
        payload.dsl_text is not None or payload.steps_json is not None or payload.target_date is not None
    ):
        dsl_in = payload.dsl_text if payload.dsl_text is not None else (None if payload.steps_json is not None else ex["dsl_text"])
        steps_in = payload.steps_json if payload.steps_json is not None else (
            None if payload.dsl_text is not None else (json.loads(ex["steps_json"]) if ex.get("steps_json") else None)
        )
        dsl_out, steps_out, est, ftp_w = _resolve_steps_and_load(db, dsl_in, steps_in, new_date)
        updates["dsl_text"] = dsl_out
        updates["steps_json"] = json.dumps(steps_out, ensure_ascii=False) if steps_out else None
        updates["planned_duration_sec"] = est["duration_sec"]
        updates["planned_np"] = est["estimated_np"]
        updates["planned_if"] = est["estimated_if"]
        updates["planned_tss"] = est["estimated_tss"]
        updates["ftp_snapshot"] = ftp_w

    if not updates:
        return {"status": "noop"}

    set_clause = ", ".join(f"{k} = ?" for k in updates) + ", updated_at = CURRENT_TIMESTAMP"
    params = list(updates.values()) + [item_id]
    with db.connect() as conn:
        conn.execute(f"UPDATE calendar_items SET {set_clause} WHERE id = ?", params)
    return {"status": "ok", "id": item_id}


@router.delete("/api/calendar/items/{item_id}")
def delete_calendar_item(item_id: int):
    db = get_db()
    with db.connect() as conn:
        conn.execute("DELETE FROM calendar_items WHERE id = ?", (item_id,))
    return {"status": "deleted"}


@router.post("/api/calendar/items/{item_id}/pair")
def pair_calendar_item(item_id: int, payload: PairRequest):
    db = get_db()
    with db.connect() as conn:
        # Unlink activity from any other item first
        conn.execute(
            "UPDATE calendar_items SET linked_activity_id = NULL WHERE linked_activity_id = ?",
            (payload.activity_id,),
        )
        conn.execute(
            "UPDATE calendar_items SET linked_activity_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            (payload.activity_id, item_id),
        )
    return {"status": "paired", "item_id": item_id, "activity_id": payload.activity_id}


@router.delete("/api/calendar/items/{item_id}/pair")
def unpair_calendar_item(item_id: int):
    db = get_db()
    with db.connect() as conn:
        conn.execute(
            "UPDATE calendar_items SET linked_activity_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            (item_id,),
        )
    return {"status": "unpaired"}


@router.post("/api/calendar/weeks/copy")
def copy_week_plan(payload: CopyWeekRequest):
    db = get_db()
    src_start = date.fromisoformat(payload.source_week_start[:10])
    src_end = src_start + timedelta(days=6)
    tgt_start = date.fromisoformat(payload.target_week_start[:10])
    scale = max(0.5, min(1.5, float(payload.intensity_scale)))

    with db.connect() as conn:
        rows = conn.execute(
            """
            SELECT * FROM calendar_items
            WHERE item_type = 'workout' AND target_date BETWEEN ? AND ?
            ORDER BY target_date ASC, id ASC
            """,
            (src_start.isoformat(), src_end.isoformat()),
        ).fetchall()

        copied = 0
        for r in rows:
            offset_days = (date.fromisoformat(r["target_date"]) - src_start).days
            new_date = (tgt_start + timedelta(days=offset_days)).isoformat()
            steps_doc = json.loads(r["steps_json"]) if r["steps_json"] else None
            if steps_doc:
                scaled_doc = scale_steps_intensity(steps_doc, scale)
                dsl_text = format_dsl(scaled_doc)
                profile = db.get_effective_profile(new_date)
                ftp_w = float(profile.get("ftp_w") or 250.0)
                est = estimate_workout_load(scaled_doc, ftp_w)
            else:
                scaled_doc = None
                dsl_text = r["dsl_text"]
                ftp_w = r["ftp_snapshot"]
                est = {
                    "duration_sec": r["planned_duration_sec"],
                    "estimated_np": r["planned_np"],
                    "estimated_if": r["planned_if"],
                    "estimated_tss": r["planned_tss"],
                }

            conn.execute(
                """
                INSERT INTO calendar_items (
                    target_date, item_type, title, description, source_workout_id,
                    dsl_text, steps_json, planned_duration_sec, planned_np, planned_if,
                    planned_tss, ftp_snapshot
                ) VALUES (?, 'workout', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    new_date,
                    r["title"],
                    r["description"],
                    r["source_workout_id"],
                    dsl_text,
                    json.dumps(scaled_doc, ensure_ascii=False) if scaled_doc else None,
                    est["duration_sec"],
                    est["estimated_np"],
                    est["estimated_if"],
                    est["estimated_tss"],
                    ftp_w,
                ),
            )
            copied += 1
    return {"status": "copied", "copied_count": copied}


@router.delete("/api/calendar/weeks/{week_start}/unlinked")
def clear_week_unlinked(week_start: str):
    db = get_db()
    ws = date.fromisoformat(week_start[:10])
    we = ws + timedelta(days=6)
    with db.connect() as conn:
        cur = conn.execute(
            """
            DELETE FROM calendar_items
            WHERE item_type = 'workout' AND linked_activity_id IS NULL
              AND target_date BETWEEN ? AND ?
            """,
            (ws.isoformat(), we.isoformat()),
        )
    return {"status": "cleared", "deleted_count": cur.rowcount}


# ---- Workout Library & DSL & Exporters ----


@router.get("/api/workouts")
def list_workouts(category: str | None = None, search: str | None = None):
    db = get_db()
    clauses = ["1=1"]
    params: list[Any] = []
    if category and category != "all":
        clauses.append("category = ?")
        params.append(category)
    if search:
        clauses.append("title LIKE ?")
        params.append(f"%{search}%")
    with db.connect() as conn:
        rows = conn.execute(
            f"SELECT * FROM workouts_library WHERE {' AND '.join(clauses)} ORDER BY is_builtin DESC, id ASC",
            params,
        ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["steps"] = json.loads(d["steps_json"])
        out.append(d)
    return out


@router.post("/api/workouts")
def create_workout(payload: WorkoutCreate):
    db = get_db()
    dsl_text, steps_doc, est, _ = _resolve_steps_and_load(db, payload.dsl_text, payload.steps_json, None)
    if not steps_doc:
        raise HTTPException(status_code=400, detail="课表步骤不能为空")
    with db.connect() as conn:
        cur = conn.execute(
            """
            INSERT INTO workouts_library
            (title, category, is_builtin, dsl_text, steps_json, duration_sec, estimated_np, estimated_if, estimated_tss)
            VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload.title.strip() or "自定义课表",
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
    return {"id": new_id, **est}


@router.put("/api/workouts/{workout_id}")
def update_workout(workout_id: int, payload: WorkoutCreate):
    db = get_db()
    dsl_text, steps_doc, est, _ = _resolve_steps_and_load(db, payload.dsl_text, payload.steps_json, None)
    if not steps_doc:
        raise HTTPException(status_code=400, detail="课表步骤不能为空")
    with db.connect() as conn:
        conn.execute(
            """
            UPDATE workouts_library SET
                title = ?, category = ?, dsl_text = ?, steps_json = ?,
                duration_sec = ?, estimated_np = ?, estimated_if = ?, estimated_tss = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
            """,
            (
                payload.title.strip() or "自定义课表",
                payload.category,
                dsl_text,
                json.dumps(steps_doc, ensure_ascii=False),
                est["duration_sec"],
                est["estimated_np"],
                est["estimated_if"],
                est["estimated_tss"],
                workout_id,
            ),
        )
    return {"id": workout_id, **est}


@router.delete("/api/workouts/{workout_id}")
def delete_workout(workout_id: int):
    db = get_db()
    with db.connect() as conn:
        conn.execute("DELETE FROM workouts_library WHERE id = ?", (workout_id,))
    return {"status": "deleted"}


@router.post("/api/workouts/parse-dsl")
def api_parse_dsl(payload: ParseDslRequest):
    db = get_db()
    profile = db.get_effective_profile(payload.target_date)
    ftp_w = float(profile.get("ftp_w") or 250.0)
    p_zones = json.loads(profile.get("power_zones_json") or "[55,75,90,105,120,150,999]")
    steps_doc, errors = parse_dsl(payload.dsl_text, p_zones)
    est = estimate_workout_load(steps_doc, ftp_w)
    return {
        "steps_json": steps_doc,
        "formatted_dsl": format_dsl(steps_doc),
        "errors": errors,
        "ftp_w": ftp_w,
        **est,
    }


def _load_export_source(db, payload: ExportWorkoutRequest) -> tuple[str, dict[str, Any], float]:
    profile = db.get_effective_profile()
    ftp_w = float(profile.get("ftp_w") or 250.0)
    title = payload.title

    if payload.calendar_item_id:
        with db.connect() as conn:
            r = conn.execute("SELECT title, steps_json, ftp_snapshot FROM calendar_items WHERE id = ?", (payload.calendar_item_id,)).fetchone()
            if not r or not r["steps_json"]:
                raise HTTPException(status_code=404, detail="日历课表不存在")
            return r["title"], json.loads(r["steps_json"]), float(r["ftp_snapshot"] or ftp_w)

    if payload.workout_id:
        with db.connect() as conn:
            r = conn.execute("SELECT title, steps_json FROM workouts_library WHERE id = ?", (payload.workout_id,)).fetchone()
            if not r:
                raise HTTPException(status_code=404, detail="课表模板不存在")
            return r["title"], json.loads(r["steps_json"]), ftp_w

    if payload.steps_json:
        return title, payload.steps_json, ftp_w
    if payload.dsl_text:
        steps_doc, _ = parse_dsl(payload.dsl_text)
        return title, steps_doc, ftp_w
    raise HTTPException(status_code=400, detail="请提供课表内容或 ID")


@router.post("/api/workouts/export/zwo")
def api_export_zwo(payload: ExportWorkoutRequest):
    db = get_db()
    title, steps_doc, ftp_w = _load_export_source(db, payload)
    data = export_zwo_bytes(title, steps_doc, ftp_w, payload.description)
    safe_name = quote(f"{title}.zwo")
    return Response(
        content=data,
        media_type="application/xml",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{safe_name}"},
    )


@router.post("/api/workouts/export/fit")
def api_export_fit(payload: ExportWorkoutRequest):
    db = get_db()
    title, steps_doc, ftp_w = _load_export_source(db, payload)
    tol = payload.tolerance_pct if payload.tolerance_pct is not None else float(db.get_setting("fit_export_tolerance_pct", "3") or "3")
    ramp_mode = payload.ramp_mode or db.get_setting("fit_export_ramp_mode", "split_steps")
    data = export_fit_workout_bytes(title, steps_doc, ftp_w, tolerance_pct=tol, ramp_mode=ramp_mode)
    safe_name = quote(f"{title}.fit")
    return Response(
        content=data,
        media_type="application/octet-stream",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{safe_name}"},
    )
