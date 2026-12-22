from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from app.deps import get_db
from app.engine.integrations import (
    get_integration_status,
    load_credentials,
    pull_icu_workouts_to_library,
    push_workout_to_icu,
    run_unified_sync,
    save_credentials,
    sync_icu_activities,
    sync_icu_calendar,
    sync_igpsport_activities,
    sync_magene_activities,
    sync_mywhoosh_activities,
    sync_zwift_activities,
    test_garmin_connection,
    test_icu_connection,
    test_igpsport_connection,
    test_magene_connection,
    test_mywhoosh_connection,
    test_zwift_connection,
    update_icu_activity_remote,
)

router = APIRouter(prefix="/api/integrations", tags=["integrations"])


class GarminCredsInput(BaseModel):
    region: str = "cn"  # 'cn' | 'global'
    personal_api_key: str


class IcuCredsInput(BaseModel):
    athlete_id: str = "0"
    api_key: str


class IgpsportCredsInput(BaseModel):
    region: str = "cn"  # 'cn' | 'en'
    auth_mode: str = "password"  # 'password' | 'token'
    username: str = ""
    password: str = ""
    bearer_token: str = ""


class MageneCredsInput(BaseModel):
    auth_mode: str = "password"  # 'password' | 'cookie'
    username: str = ""
    password: str = ""
    cookie: str = ""


class MyWhooshCredsInput(BaseModel):
    auth_mode: str = "password"  # 'password' | 'token' | 'local_dir'
    username: str = ""
    password: str = ""
    web_token: str = ""
    local_dir: str = ""


class ZwiftCredsInput(BaseModel):
    auth_mode: str = "password"  # 'password' | 'local_dir'
    username: str = ""
    password: str = ""
    local_dir: str = ""


class DateRangeSyncRequest(BaseModel):
    oldest: str | None = None
    newest: str | None = None


class UnifiedSyncRequest(BaseModel):
    activity_days: int = 3650  # 30, 90, 365, or 3650+ for all-time
    wellness_days: int = 365


class IcuActivityEditRequest(BaseModel):
    name: str | None = None
    feel: int | None = None
    rpe: int | None = None
    description: str | None = None


class IcuWorkoutPushRequest(BaseModel):
    title: str
    dsl_text: str
    target: str = "calendar"  # calendar | library
    target_date: str | None = None
    workout_type: str = "Ride"


@router.get("/status")
def api_status():
    return get_integration_status(get_db())


@router.put("/garmin")
def api_save_garmin(payload: GarminCredsInput):
    db = get_db()
    existing = load_credentials(db, "garmin") or {}
    key = payload.personal_api_key.strip() or existing.get("personal_api_key", "")
    save_credentials(
        db,
        "garmin",
        {
            "region": "cn" if payload.region == "cn" else "global",
            "personal_api_key": key,
        },
    )
    return {"status": "saved", "encrypted": "AES-256-GCM"}


@router.put("/icu")
def api_save_icu(payload: IcuCredsInput):
    db = get_db()
    existing = load_credentials(db, "icu") or {}
    key = payload.api_key.strip() or existing.get("api_key", "")
    save_credentials(
        db,
        "icu",
        {
            "athlete_id": payload.athlete_id.strip() or "0",
            "api_key": key,
        },
    )
    return {"status": "saved", "encrypted": "AES-256-GCM"}


@router.post("/garmin/test")
def api_test_garmin():
    try:
        return test_garmin_connection(get_db())
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/icu/test")
def api_test_icu():
    try:
        return test_icu_connection(get_db())
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Intervals.icu 连接失败: {exc}")


@router.post("/sync-all")
def api_sync_all(payload: UnifiedSyncRequest):
    return run_unified_sync(
        get_db(),
        activity_days=payload.activity_days,
        wellness_days=payload.wellness_days,
    )


@router.post("/icu/sync-activities")
def api_sync_icu_activities(payload: DateRangeSyncRequest):
    try:
        return sync_icu_activities(get_db(), oldest=payload.oldest, newest=payload.newest)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/icu/sync-calendar")
def api_sync_icu_calendar(payload: DateRangeSyncRequest):
    try:
        return sync_icu_calendar(get_db(), oldest=payload.oldest, newest=payload.newest)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/icu/pull-workouts")
def api_pull_icu_workouts():
    try:
        return pull_icu_workouts_to_library(get_db())
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"拉取 ICU 课表失败: {exc}")


@router.post("/icu/push-workout")
def api_push_icu_workout(payload: IcuWorkoutPushRequest):
    try:
        return push_workout_to_icu(
            get_db(),
            title=payload.title,
            dsl_text=payload.dsl_text,
            target=payload.target,
            target_date=payload.target_date,
            workout_type=payload.workout_type,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"推送课表到 ICU 失败: {exc}")


@router.put("/igpsport")
def api_save_igpsport(payload: IgpsportCredsInput):
    db = get_db()
    existing = load_credentials(db, "igpsport") or {}
    password = payload.password if payload.password else existing.get("password", "")
    token = payload.bearer_token.strip() or existing.get("bearer_token", "")
    save_credentials(
        db,
        "igpsport",
        {
            "region": payload.region,
            "auth_mode": payload.auth_mode,
            "username": payload.username.strip() or existing.get("username", ""),
            "password": password,
            "bearer_token": token,
        },
    )
    return {"status": "saved", "provider": "igpsport", "region": payload.region, "auth_mode": payload.auth_mode, "encrypted": "AES-256-GCM"}


@router.post("/igpsport/test")
def api_test_igpsport():
    return test_igpsport_connection(get_db())


@router.post("/igpsport/sync")
def api_sync_igpsport(payload: DateRangeSyncRequest):
    try:
        return sync_igpsport_activities(get_db(), oldest=payload.oldest, newest=payload.newest)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.put("/magene")
def api_save_magene(payload: MageneCredsInput):
    db = get_db()
    existing = load_credentials(db, "magene") or {}
    password = payload.password if payload.password else existing.get("password", "")
    cookie = payload.cookie.strip() or existing.get("cookie", "")
    save_credentials(
        db,
        "magene",
        {
            "auth_mode": payload.auth_mode,
            "username": payload.username.strip() or existing.get("username", ""),
            "password": password,
            "cookie": cookie,
        },
    )
    return {"status": "saved", "provider": "magene", "auth_mode": payload.auth_mode, "encrypted": "AES-256-GCM"}


@router.post("/magene/test")
def api_test_magene():
    return test_magene_connection(get_db())


@router.post("/magene/sync")
def api_sync_magene(payload: DateRangeSyncRequest):
    try:
        return sync_magene_activities(get_db(), oldest=payload.oldest, newest=payload.newest)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.put("/mywhoosh")
def api_save_mywhoosh(payload: MyWhooshCredsInput):
    db = get_db()
    existing = load_credentials(db, "mywhoosh") or {}
    password = payload.password if payload.password else existing.get("password", "")
    web_token = payload.web_token.strip() or existing.get("web_token", "")
    local_dir = payload.local_dir.strip() or existing.get("local_dir", "")
    save_credentials(
        db,
        "mywhoosh",
        {
            "auth_mode": payload.auth_mode,
            "username": payload.username.strip() or existing.get("username", ""),
            "password": password,
            "web_token": web_token,
            "local_dir": local_dir,
            "device_id": existing.get("device_id") or "",
        },
    )
    return {"status": "saved", "provider": "mywhoosh", "auth_mode": payload.auth_mode, "encrypted": "AES-256-GCM"}


@router.post("/mywhoosh/test")
def api_test_mywhoosh():
    return test_mywhoosh_connection(get_db())


@router.post("/mywhoosh/sync")
def api_sync_mywhoosh(payload: DateRangeSyncRequest):
    try:
        return sync_mywhoosh_activities(get_db(), oldest=payload.oldest, newest=payload.newest)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.put("/zwift")
def api_save_zwift(payload: ZwiftCredsInput):
    db = get_db()
    existing = load_credentials(db, "zwift") or {}
    password = payload.password if payload.password else existing.get("password", "")
    local_dir = payload.local_dir.strip() or existing.get("local_dir", "")
    save_credentials(
        db,
        "zwift",
        {
            "auth_mode": payload.auth_mode,
            "username": payload.username.strip() or existing.get("username", ""),
            "password": password,
            "local_dir": local_dir,
        },
    )
    return {"status": "saved", "provider": "zwift", "auth_mode": payload.auth_mode, "encrypted": "AES-256-GCM"}


@router.post("/zwift/test")
def api_test_zwift():
    return test_zwift_connection(get_db())


@router.post("/zwift/sync")
def api_sync_zwift(payload: DateRangeSyncRequest):
    try:
        return sync_zwift_activities(get_db(), oldest=payload.oldest, newest=payload.newest)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.put("/icu/activity/{activity_id}")
def api_edit_icu_activity(activity_id: int, payload: IcuActivityEditRequest):
    try:
        return update_icu_activity_remote(
            get_db(),
            activity_id,
            name=payload.name,
            feel=payload.feel,
            rpe=payload.rpe,
            description=payload.description,
        )
    except KeyError:
        raise HTTPException(status_code=404, detail="活动不存在")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"回写 Intervals.icu 失败: {exc}")


@router.get("/wellness")
def api_get_wellness(days: int = Query(default=14, ge=1, le=730)):
    db = get_db()
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT * FROM daily_wellness ORDER BY date DESC LIMIT ?", (days,)
        ).fetchall()
    return [dict(r) for r in reversed(rows)]
