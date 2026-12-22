"""07 · Garage: Bike profiles, 10-slot road bike component wear tracking, and service-interval aggregation."""
from __future__ import annotations

from datetime import date
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.deps import get_db

router = APIRouter(prefix="/api/garage", tags=["garage"])

DEFAULT_ROAD_SLOTS: list[dict[str, Any]] = [
    {"slot_name": "frameset", "brand_model": "碳纤维气动车架 / 前叉", "track_mode": "distance", "threshold_value": 30000.0},
    {"slot_name": "cockpit", "brand_model": "一体碳把 & 减震把带", "track_mode": "distance", "threshold_value": 4000.0},
    {"slot_name": "saddle", "brand_model": "碳弓竞速坐垫 & 座管", "track_mode": "distance", "threshold_value": 15000.0},
    {"slot_name": "front_wheel", "brand_model": "前碳刀轮组 & 28c 真空胎", "track_mode": "distance", "threshold_value": 5000.0},
    {"slot_name": "rear_wheel", "brand_model": "后碳刀轮组 & 28c 真空胎", "track_mode": "distance", "threshold_value": 4000.0},
    {"slot_name": "chain", "brand_model": "12 速镀层链条", "track_mode": "distance", "threshold_value": 3000.0},
    {"slot_name": "cassette", "brand_model": "11-34T 12 速飞轮", "track_mode": "distance", "threshold_value": 8000.0},
    {"slot_name": "crankset", "brand_model": "双边功率牙盘 52/36T", "track_mode": "distance", "threshold_value": 12000.0},
    {"slot_name": "brakes", "brand_model": "油压碟刹来令片 & 碟片", "track_mode": "distance", "threshold_value": 3500.0},
    {"slot_name": "bottom_bracket", "brand_model": "陶瓷中轴 & 后拨导轮", "track_mode": "distance", "threshold_value": 6000.0},
]


class BikeCreate(BaseModel):
    name: str
    bike_type: str = "road"
    weight_kg: float = 7.4
    is_default: bool = False
    initial_distance_km: float = 0.0
    seed_default_components: bool = True


class BikePatch(BaseModel):
    name: str | None = None
    bike_type: str | None = None
    weight_kg: float | None = None
    is_default: bool | None = None
    initial_distance_km: float | None = None


class ComponentCreate(BaseModel):
    slot_name: str
    brand_model: str = ""
    track_mode: str = "distance"  # distance (km) | hours
    threshold_value: float = 3000.0
    initial_offset: float = 0.0
    installed_date: str | None = None
    notes: str | None = None


class ComponentPatch(BaseModel):
    brand_model: str | None = None
    track_mode: str | None = None
    threshold_value: float | None = None
    initial_offset: float | None = None
    installed_date: str | None = None
    notes: str | None = None


class ComponentReplaceRequest(BaseModel):
    brand_model: str | None = None
    threshold_value: float | None = None
    installed_date: str | None = None
    notes: str | None = None


def _ensure_default_bike(conn) -> None:
    row = conn.execute(
        "SELECT MIN(DATE(start_time)) AS d FROM activities WHERE record_status = 'active' AND sport_type = 'cycling'"
    ).fetchone()
    install_d = (row["d"] if row and row["d"] else None) or date.today().isoformat()

    bikes = conn.execute("SELECT id FROM bikes WHERE is_retired = 0").fetchall()
    if not bikes:
        cur = conn.execute(
            """
            INSERT INTO bikes (name, bike_type, weight_kg, is_default, is_retired, initial_distance_m, initial_moving_sec)
            VALUES ('主力公路车', 'road', 7.4, 1, 0, 0, 0)
            """
        )
        bike_ids = [int(cur.lastrowid)]
    else:
        bike_ids = [int(b["id"]) for b in bikes]

    # Auto-populate the 10 standard road bike slots for any existing bike that has 0 components yet
    for bid in bike_ids:
        c_cnt = conn.execute("SELECT COUNT(*) AS c FROM bike_components WHERE bike_id = ?", (bid,)).fetchone()["c"]
        if c_cnt == 0:
            for s in DEFAULT_ROAD_SLOTS:
                conn.execute(
                    """
                    INSERT INTO bike_components (
                        bike_id, slot_name, brand_model, track_mode, threshold_value,
                        initial_offset, status, installed_date
                    ) VALUES (?, ?, ?, ?, ?, 0, 'active', ?)
                    """,
                    (bid, s["slot_name"], s["brand_model"], s["track_mode"], s["threshold_value"], install_d),
                )


def _compute_bike_payload(conn, bike: dict[str, Any]) -> dict[str, Any]:
    bid = int(bike["id"])
    is_def = bool(bike["is_default"])

    # Fetch all active cycling rides assigned to this bike (or unassigned cycling rides if default bike)
    if is_def:
        rides = conn.execute(
            """
            SELECT DATE(start_time) AS d, distance_m, moving_time_sec
            FROM activities
            WHERE record_status = 'active'
              AND (gear_bike_id = ? OR (gear_bike_id IS NULL AND sport_type = 'cycling'))
            """,
            (bid,),
        ).fetchall()
    else:
        rides = conn.execute(
            """
            SELECT DATE(start_time) AS d, distance_m, moving_time_sec
            FROM activities
            WHERE record_status = 'active' AND gear_bike_id = ?
            """,
            (bid,),
        ).fetchall()

    total_dist_m = float(bike.get("initial_distance_m") or 0.0) + sum(float(r["distance_m"] or 0.0) for r in rides)
    total_sec = int(bike.get("initial_moving_sec") or 0) + sum(int(r["moving_time_sec"] or 0) for r in rides)

    comp_rows = conn.execute(
        """
        SELECT * FROM bike_components
        WHERE bike_id = ?
        ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, id ASC
        """,
        (bid,),
    ).fetchall()

    today_str = date.today().isoformat()
    active_components: list[dict[str, Any]] = []
    retired_components: list[dict[str, Any]] = []

    for cr in comp_rows:
        c = dict(cr)
        inst = str(c["installed_date"] or "2000-01-01")
        ret = str(c["retired_date"] or today_str) if c["status"] == "retired" else "9999-12-31"
        c_dist_m = 0.0
        c_sec = 0
        c_rides = 0
        for r in rides:
            rd = str(r["d"] or "")
            if inst <= rd <= ret:
                c_dist_m += float(r["distance_m"] or 0.0)
                c_sec += int(r["moving_time_sec"] or 0)
                c_rides += 1

        offset = float(c.get("initial_offset") or 0.0)
        mode = c.get("track_mode") or "distance"
        if mode == "hours":
            used_hours = round(c_sec / 3600.0 + offset, 1)
            used_km = round(c_dist_m / 1000.0, 1)
            used_val = used_hours
        else:
            used_km = round(c_dist_m / 1000.0 + offset, 1)
            used_hours = round(c_sec / 3600.0, 1)
            used_val = used_km

        thresh = max(1.0, float(c.get("threshold_value") or 3000.0))
        wear_pct = round((used_val / thresh) * 100.0, 1)
        remaining = round(max(0.0, thresh - used_val), 1)
        health = "critical" if wear_pct >= 90.0 else ("warn" if wear_pct >= 65.0 else "good")

        c.update(
            {
                "used_km": used_km,
                "used_hours": used_hours,
                "used_value": used_val,
                "remaining_value": remaining,
                "wear_pct": wear_pct,
                "health": health,
                "ride_count": c_rides,
            }
        )
        if c["status"] == "active":
            active_components.append(c)
        else:
            retired_components.append(c)

    warn_count = sum(1 for c in active_components if c["health"] == "warn")
    crit_count = sum(1 for c in active_components if c["health"] == "critical")

    return {
        **bike,
        "total_distance_km": round(total_dist_m / 1000.0, 1),
        "total_hours": round(total_sec / 3600.0, 1),
        "ride_count": len(rides),
        "warn_count": warn_count,
        "critical_count": crit_count,
        "components": active_components,
        "retired_components": retired_components,
    }


@router.get("/bikes")
def list_bikes():
    db = get_db()
    with db.connect() as conn:
        _ensure_default_bike(conn)
        rows = conn.execute(
            "SELECT * FROM bikes WHERE is_retired = 0 ORDER BY is_default DESC, id ASC"
        ).fetchall()
        bikes = [_compute_bike_payload(conn, dict(r)) for r in rows]
    return {"bikes": bikes}


@router.post("/bikes")
def create_bike(payload: BikeCreate):
    db = get_db()
    with db.connect() as conn:
        if payload.is_default:
            conn.execute("UPDATE bikes SET is_default = 0")
        cur = conn.execute(
            """
            INSERT INTO bikes (name, bike_type, weight_kg, is_default, is_retired, initial_distance_m, initial_moving_sec)
            VALUES (?, ?, ?, ?, 0, ?, 0)
            """,
            (
                payload.name.strip() or "新公路车",
                payload.bike_type,
                payload.weight_kg,
                1 if payload.is_default else 0,
                max(0.0, payload.initial_distance_km) * 1000.0,
            ),
        )
        bike_id = int(cur.lastrowid)
        if payload.seed_default_components:
            today_str = date.today().isoformat()
            for s in DEFAULT_ROAD_SLOTS:
                conn.execute(
                    """
                    INSERT INTO bike_components (
                        bike_id, slot_name, brand_model, track_mode, threshold_value,
                        initial_offset, status, installed_date
                    ) VALUES (?, ?, ?, ?, ?, 0, 'active', ?)
                    """,
                    (bike_id, s["slot_name"], s["brand_model"], s["track_mode"], s["threshold_value"], today_str),
                )
        row = conn.execute("SELECT * FROM bikes WHERE id = ?", (bike_id,)).fetchone()
        return _compute_bike_payload(conn, dict(row))


@router.patch("/bikes/{bike_id}")
def patch_bike(bike_id: int, payload: BikePatch):
    db = get_db()
    updates: list[str] = []
    params: list[Any] = []
    if payload.name is not None:
        updates.append("name = ?")
        params.append(payload.name.strip() or "主力公路车")
    if payload.bike_type is not None:
        updates.append("bike_type = ?")
        params.append(payload.bike_type)
    if payload.weight_kg is not None:
        updates.append("weight_kg = ?")
        params.append(payload.weight_kg)
    if payload.initial_distance_km is not None:
        updates.append("initial_distance_m = ?")
        params.append(max(0.0, payload.initial_distance_km) * 1000.0)
    if payload.is_default is not None:
        updates.append("is_default = ?")
        params.append(1 if payload.is_default else 0)

    with db.connect() as conn:
        if payload.is_default:
            conn.execute("UPDATE bikes SET is_default = 0")
        if updates:
            params.append(bike_id)
            conn.execute(f"UPDATE bikes SET {', '.join(updates)} WHERE id = ?", params)
        row = conn.execute("SELECT * FROM bikes WHERE id = ?", (bike_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="车辆不存在")
        return _compute_bike_payload(conn, dict(row))


@router.delete("/bikes/{bike_id}")
def delete_bike(bike_id: int):
    db = get_db()
    with db.connect() as conn:
        conn.execute("UPDATE bikes SET is_retired = 1, is_default = 0 WHERE id = ?", (bike_id,))
    return {"status": "deleted"}


@router.post("/bikes/{bike_id}/components")
def create_component(bike_id: int, payload: ComponentCreate):
    db = get_db()
    install_d = payload.installed_date or date.today().isoformat()
    with db.connect() as conn:
        cur = conn.execute(
            """
            INSERT INTO bike_components (
                bike_id, slot_name, brand_model, track_mode, threshold_value,
                initial_offset, status, installed_date, notes
            ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)
            """,
            (
                bike_id,
                payload.slot_name,
                payload.brand_model.strip(),
                payload.track_mode,
                max(1.0, payload.threshold_value),
                max(0.0, payload.initial_offset),
                install_d,
                payload.notes,
            ),
        )
        return {"status": "created", "id": int(cur.lastrowid)}


@router.patch("/components/{comp_id}")
def patch_component(comp_id: int, payload: ComponentPatch):
    db = get_db()
    updates: list[str] = []
    params: list[Any] = []
    if payload.brand_model is not None:
        updates.append("brand_model = ?")
        params.append(payload.brand_model.strip())
    if payload.track_mode is not None:
        updates.append("track_mode = ?")
        params.append(payload.track_mode)
    if payload.threshold_value is not None:
        updates.append("threshold_value = ?")
        params.append(max(1.0, payload.threshold_value))
    if payload.initial_offset is not None:
        updates.append("initial_offset = ?")
        params.append(max(0.0, payload.initial_offset))
    if payload.installed_date is not None:
        updates.append("installed_date = ?")
        params.append(payload.installed_date)
    if payload.notes is not None:
        updates.append("notes = ?")
        params.append(payload.notes)
    if not updates:
        return {"status": "noop"}
    params.append(comp_id)
    with db.connect() as conn:
        conn.execute(f"UPDATE bike_components SET {', '.join(updates)} WHERE id = ?", params)
    return {"status": "ok"}


@router.post("/components/{comp_id}/replace")
def replace_component(comp_id: int, payload: ComponentReplaceRequest):
    """Retire current component and install a brand-new replacement starting from 0 km."""
    db = get_db()
    today_str = payload.installed_date or date.today().isoformat()
    with db.connect() as conn:
        old = conn.execute("SELECT * FROM bike_components WHERE id = ?", (comp_id,)).fetchone()
        if not old:
            raise HTTPException(status_code=404, detail="部件不存在")
        conn.execute(
            "UPDATE bike_components SET status = 'retired', retired_date = ? WHERE id = ?",
            (today_str, comp_id),
        )
        cur = conn.execute(
            """
            INSERT INTO bike_components (
                bike_id, slot_name, brand_model, track_mode, threshold_value,
                initial_offset, status, installed_date, notes
            ) VALUES (?, ?, ?, ?, ?, 0, 'active', ?, ?)
            """,
            (
                old["bike_id"],
                old["slot_name"],
                (payload.brand_model or "").strip() or old["brand_model"],
                old["track_mode"],
                payload.threshold_value or old["threshold_value"],
                today_str,
                payload.notes or "",
            ),
        )
        return {"status": "replaced", "retired_id": comp_id, "new_id": int(cur.lastrowid)}
