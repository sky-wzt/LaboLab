"""Unified Cloud Integrations (ported & adapted from garmin-icu-dashboard):
1. AES-256-GCM encrypted credential storage (`LocalVault`)
2. Official Garmin Connect Personal API Key (Global + CN):
   - POST /personalapitoken-service/personal-api/personal-api-key/token (Accept: */*)
   - Daily recovery & wellness (Sleep, HRV, Body Battery high/low, Resting HR, Stress)
3. Official Intervals.icu Personal API (HTTP Basic Auth: API_KEY / <api_key>):
   - Full-history or date-range activity sync (.fit / .fit.gz download + summary fallback)
   - Calendar workouts / races / notes sync
   - Wellness sync (merged with Garmin into `daily_wellness`)
   - Two-way activity edit sync back to Intervals.icu (name, feel, rpe, notes)
4. Unified one-click sync orchestrator (`run_unified_sync`)
"""
from __future__ import annotations

import base64
import gzip
import json
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx

from app.db.database import Database
from app.db.vault import LocalVault
from app.engine.ingest import ingest_file, toggle_activity_gcj02
from app.engine.workout_dsl import estimate_workout_load, parse_dsl

ICU_BASE = "https://intervals.icu/api/v1"


def get_garmin_base(region: str) -> str:
    return (
        "https://personal.connectapi.garmin.cn"
        if region == "cn"
        else "https://personal.connectapi.garmin.com"
    )


def _vault(db: Database) -> LocalVault:
    return LocalVault(db.paths.base)


def save_credentials(db: Database, provider: str, payload: dict[str, Any]) -> None:
    enc = _vault(db).encrypt_json(payload)
    with db.connect() as conn:
        conn.execute(
            """
            INSERT INTO encrypted_credentials (provider, encrypted_payload, updated_at)
            VALUES (?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(provider) DO UPDATE SET
                encrypted_payload = excluded.encrypted_payload,
                updated_at = CURRENT_TIMESTAMP
            """,
            (provider, enc),
        )


def load_credentials(db: Database, provider: str) -> dict[str, Any] | None:
    with db.connect() as conn:
        row = conn.execute(
            "SELECT encrypted_payload FROM encrypted_credentials WHERE provider = ?",
            (provider,),
        ).fetchone()
    if not row:
        return None
    return _vault(db).decrypt_json(row["encrypted_payload"])


def _update_sync_state(db: Database, provider: str, status: str, error: str | None = None) -> None:
    now_iso = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with db.connect() as conn:
        conn.execute(
            """
            INSERT INTO sync_state (provider, last_synced_at, status, last_error, updated_at)
            VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(provider) DO UPDATE SET
                last_synced_at = excluded.last_synced_at,
                status = excluded.status,
                last_error = excluded.last_error,
                updated_at = CURRENT_TIMESTAMP
            """,
            (provider, now_iso, status, error),
        )


def get_integration_status(db: Database) -> dict[str, Any]:
    g = load_credentials(db, "garmin") or {}
    i = load_credentials(db, "icu") or {}
    igp = load_credentials(db, "igpsport") or {}
    with db.connect() as conn:
        states = {
            r["provider"]: dict(r)
            for r in conn.execute("SELECT * FROM sync_state").fetchall()
        }
    return {
        "garmin": {
            "configured": bool(g.get("personal_api_key")),
            "region": g.get("region", "cn"),
            "sync_state": states.get("garmin"),
        },
        "icu": {
            "configured": bool(i.get("api_key")),
            "athlete_id": i.get("athlete_id", ""),
            "sync_state": states.get("icu"),
        },
        "igpsport": {
            "configured": bool(igp.get("bearer_token") or (igp.get("username") and igp.get("password"))),
            "region": igp.get("region", "cn"),
            "auth_mode": igp.get("auth_mode", "password"),
            "username": igp.get("username", ""),
            "sync_state": states.get("igpsport"),
        },
    }


# ---------------- Garmin Personal API Client ----------------


class GarminPersonalClient:
    def __init__(self, db: Database, creds: dict[str, Any]) -> None:
        self.db = db
        self.creds = dict(creds)
        self.region = str(creds.get("region") or "cn")
        self.base_url = get_garmin_base(self.region)
        self.api_key = str(creds.get("personal_api_key") or "").strip()
        self.access_token: str | None = creds.get("cached_access_token")
        self.token_expires_at: float = float(creds.get("token_expires_at") or 0)

    def exchange_access_token(self) -> tuple[str, float]:
        if not self.api_key:
            raise ValueError("未配置 Garmin Personal API Key")
        url = f"{self.base_url}/personalapitoken-service/personal-api/personal-api-key/token"
        with httpx.Client(timeout=15.0) as client:
            # IMPORTANT: Accept: */* prevents Garmin 406 Not Acceptable
            r = client.post(
                url,
                headers={"Authorization": f"ApiKey {self.api_key}", "Accept": "*/*"},
            )
        if r.status_code in (401, 403):
            raise ValueError("Garmin Personal API Key 无效或已过期，请在 Garmin Connect 网页端重新生成。")
        if r.status_code >= 400:
            raise RuntimeError(f"Garmin Token 换取失败 ({r.status_code}): {r.text[:200]}")

        raw_body = r.text.strip()
        token: str | None = None
        expires_in = 82800

        if raw_body.startswith("{"):
            data = json.loads(raw_body)
            token = data.get("access_token") or data.get("token")
            if data.get("expires_in"):
                expires_in = int(data["expires_in"])
        else:
            token = raw_body.strip('"')
            parts = token.split(".")
            if len(parts) == 3:
                try:
                    pad = "=" * (-len(parts[1]) % 4)
                    payload = json.loads(base64.urlsafe_b64decode(parts[1] + pad).decode("utf-8"))
                    if isinstance(payload.get("exp"), (int, float)):
                        rem = int(payload["exp"] - time.time())
                        if rem > 60:
                            expires_in = rem
                except Exception:
                    pass

        if not token:
            raise RuntimeError("Garmin Token 响应为空")

        expires_at = time.time() + max(300, expires_in - 300)
        self.access_token = token
        self.token_expires_at = expires_at
        # Persist cached JWT encrypted
        self.creds["cached_access_token"] = token
        self.creds["token_expires_at"] = expires_at
        save_credentials(self.db, "garmin", self.creds)
        return token, expires_at

    def _get_token(self) -> str:
        if self.access_token and time.time() < self.token_expires_at:
            return self.access_token
        token, _ = self.exchange_access_token()
        return token

    def _get_json(self, path: str, retry_401: bool = True) -> Any:
        token = self._get_token()
        with httpx.Client(timeout=15.0) as client:
            r = client.get(
                f"{self.base_url}{path}",
                headers={"Authorization": f"Bearer {token}", "Accept": "application/json"},
            )
        if r.status_code == 401 and retry_401:
            self.access_token = None
            self.token_expires_at = 0
            return self._get_json(path, retry_401=False)
        if r.status_code == 429:
            raise RuntimeError("Garmin Personal API 触发频率限制 (429)，请稍后再试。")
        if r.status_code >= 400:
            raise RuntimeError(f"Garmin API 错误 ({r.status_code}): {r.text[:200]}")
        return r.json()

    def fetch_daily_wellness(self, date_str: str) -> dict[str, Any]:
        daily: dict[str, Any] = {}
        sleep: dict[str, Any] = {}
        hrv: dict[str, Any] = {}
        try:
            daily = self._get_json(f"/usersummary-service/usersummary/daily?calendarDate={date_str}") or {}
        except Exception:
            pass
        try:
            sleep = self._get_json(f"/sleep-service/sleep/dailySleep?calendarDate={date_str}") or {}
        except Exception:
            pass
        try:
            hrv = self._get_json(f"/hrv-service/hrv/{date_str}") or {}
        except Exception:
            pass

        sleep_dto = sleep.get("dailySleepDTO") or sleep
        hrv_sum = hrv.get("hrvSummary") or hrv
        baseline = hrv_sum.get("baseline") or {}
        overall_sleep = (sleep_dto.get("sleepScores") or {}).get("overall") or {}

        return {
            "date": date_str,
            "sleep_score": overall_sleep.get("value"),
            "sleep_duration_sec": sleep_dto.get("sleepTimeSeconds"),
            "sleep_deep_sec": sleep_dto.get("deepSleepSeconds"),
            "sleep_rem_sec": sleep_dto.get("remSleepSeconds"),
            "sleep_light_sec": sleep_dto.get("lightSleepSeconds"),
            "sleep_awake_sec": sleep_dto.get("awakeSleepSeconds"),
            "hrv_ms": hrv_sum.get("lastNightAvg"),
            "hrv_baseline_low": baseline.get("balancedLow"),
            "hrv_baseline_high": baseline.get("balancedUpper"),
            "hrv_status": hrv_sum.get("status"),
            "body_battery_high": daily.get("bodyBatteryHighestValue"),
            "body_battery_low": daily.get("bodyBatteryLowestValue"),
            "resting_hr": daily.get("restingHeartRate"),
            "stress_avg": daily.get("averageStressLevel"),
        }


# ---------------- Intervals.icu Personal API Client ----------------


def _icu_auth(creds: dict[str, Any]) -> tuple[str, str]:
    key = str(creds.get("api_key") or "").strip()
    if not key:
        raise ValueError("未配置 Intervals.icu API Key")
    return ("API_KEY", key)


def _icu_aid(creds: dict[str, Any]) -> str:
    aid = str(creds.get("athlete_id") or "").strip()
    return aid if aid else "0"


def test_icu_connection(db: Database) -> dict[str, Any]:
    creds = load_credentials(db, "icu") or {}
    auth = _icu_auth(creds)
    aid = _icu_aid(creds)
    with httpx.Client(timeout=15.0) as client:
        r = client.get(f"{ICU_BASE}/athlete/{aid}", auth=auth)
        r.raise_for_status()
        data = r.json()
    return {
        "ok": True,
        "athlete_id": data.get("id", aid),
        "name": data.get("name") or data.get("firstname") or aid,
    }


def test_garmin_connection(db: Database) -> dict[str, Any]:
    creds = load_credentials(db, "garmin") or {}
    client = GarminPersonalClient(db, creds)
    _, expires_at = client.exchange_access_token()
    return {
        "ok": True,
        "region": client.region,
        "expires_at": int(expires_at),
    }


def _upsert_wellness_row(conn, row: dict[str, Any], source: str) -> None:
    conn.execute(
        """
        INSERT INTO daily_wellness (
            date, sleep_score, sleep_duration_sec,
            sleep_deep_sec, sleep_rem_sec, sleep_light_sec, sleep_awake_sec,
            hrv_ms, hrv_baseline_low, hrv_baseline_high, hrv_status,
            body_battery_high, body_battery_low, resting_hr, stress_avg, vo2_max, source, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(date) DO UPDATE SET
            sleep_score = COALESCE(excluded.sleep_score, daily_wellness.sleep_score),
            sleep_duration_sec = COALESCE(excluded.sleep_duration_sec, daily_wellness.sleep_duration_sec),
            sleep_deep_sec = COALESCE(excluded.sleep_deep_sec, daily_wellness.sleep_deep_sec),
            sleep_rem_sec = COALESCE(excluded.sleep_rem_sec, daily_wellness.sleep_rem_sec),
            sleep_light_sec = COALESCE(excluded.sleep_light_sec, daily_wellness.sleep_light_sec),
            sleep_awake_sec = COALESCE(excluded.sleep_awake_sec, daily_wellness.sleep_awake_sec),
            hrv_ms = COALESCE(excluded.hrv_ms, daily_wellness.hrv_ms),
            hrv_baseline_low = COALESCE(excluded.hrv_baseline_low, daily_wellness.hrv_baseline_low),
            hrv_baseline_high = COALESCE(excluded.hrv_baseline_high, daily_wellness.hrv_baseline_high),
            hrv_status = COALESCE(excluded.hrv_status, daily_wellness.hrv_status),
            body_battery_high = COALESCE(excluded.body_battery_high, daily_wellness.body_battery_high),
            body_battery_low = COALESCE(excluded.body_battery_low, daily_wellness.body_battery_low),
            resting_hr = COALESCE(excluded.resting_hr, daily_wellness.resting_hr),
            stress_avg = COALESCE(excluded.stress_avg, daily_wellness.stress_avg),
            vo2_max = COALESCE(excluded.vo2_max, daily_wellness.vo2_max),
            source = excluded.source,
            updated_at = CURRENT_TIMESTAMP
        """,
        (
            row["date"],
            row.get("sleep_score"),
            row.get("sleep_duration_sec"),
            row.get("sleep_deep_sec"),
            row.get("sleep_rem_sec"),
            row.get("sleep_light_sec"),
            row.get("sleep_awake_sec"),
            row.get("hrv_ms"),
            row.get("hrv_baseline_low"),
            row.get("hrv_baseline_high"),
            row.get("hrv_status"),
            row.get("body_battery_high"),
            row.get("body_battery_low"),
            row.get("resting_hr"),
            row.get("stress_avg"),
            row.get("vo2_max"),
            source,
        ),
    )


def _ingest_icu_summary_fallback(db: Database, a: dict[str, Any], icu_id: str) -> int | None:
    """Fallback when Intervals.icu activity has no downloadable .fit file: store summary metrics."""
    start_raw = str(a.get("start_date_local") or a.get("start_date") or "")
    if not start_raw:
        return None
    start_str = start_raw.replace("T", " ")[:19]
    if len(start_str) == 10:
        start_str += " 08:00:00"
    title = str(a.get("name") or f"ICU 活动 {icu_id}")
    raw_type = str(a.get("type") or "Ride").lower()
    sport_type = "cycling" if "ride" in raw_type or "cycl" in raw_type else ("running" if "run" in raw_type else "other")
    act_type = "indoor_cycling" if "virtual" in raw_type or a.get("trainer") else ("outdoor_cycling" if sport_type == "cycling" else raw_type)
    moving_sec = int(a.get("moving_time") or a.get("elapsed_time") or 0)
    elapsed_sec = int(a.get("elapsed_time") or moving_sec)
    dist_m = float(a.get("distance") or 0.0)
    elev_m = float(a.get("total_elevation_gain") or 0.0)
    avg_p = a.get("icu_average_watts") or a.get("average_watts")
    np_w = a.get("icu_weighted_avg_watts") or avg_p
    tss = a.get("icu_training_load")
    if_val = a.get("icu_intensity")
    if if_val is not None and float(if_val) > 3.0:
        if_val = float(if_val) / 100.0
    file_hash = f"icu_summary_{icu_id}"

    with db.connect() as conn:
        cur = conn.execute(
            """
            INSERT INTO activities (
                file_hash, raw_file_path, parquet_file_path, title,
                sport_type, activity_type, record_status, device_name, coord_corrected, coord_mode,
                start_time, elapsed_time_sec, moving_time_sec, distance_m,
                elevation_gain_m, elevation_loss_m, avg_speed_mps, max_speed_mps,
                avg_power, normalized_power, max_power, intensity_factor, tss, tss_source,
                avg_hr, max_hr, avg_cadence, calories_kj, external_icu_id
            ) VALUES (
                ?, '', '', ?,
                ?, ?, 'active', 'Intervals.icu', 0, 'wgs84',
                ?, ?, ?, ?,
                ?, 0, ?, ?,
                ?, ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?
            )
            """,
            (
                file_hash,
                title,
                sport_type,
                act_type,
                start_str,
                elapsed_sec,
                moving_sec,
                dist_m,
                elev_m,
                a.get("average_speed"),
                a.get("max_speed"),
                avg_p,
                np_w,
                a.get("max_watts"),
                if_val,
                tss,
                "icu_summary" if tss is not None else "none",
                a.get("average_heartrate"),
                a.get("max_heartrate"),
                a.get("average_cadence"),
                a.get("calories"),
                icu_id,
            ),
        )
        return int(cur.lastrowid)


def sync_icu_activities(
    db: Database,
    oldest: str | None = None,
    newest: str | None = None,
    max_count: int = 2000,
) -> dict[str, Any]:
    creds = load_credentials(db, "icu") or {}
    auth = _icu_auth(creds)
    aid = _icu_aid(creds)
    today = date.today()
    oldest_s = oldest or "2010-01-01"
    newest_s = newest or today.isoformat()

    with httpx.Client(timeout=60.0) as client:
        r = client.get(
            f"{ICU_BASE}/athlete/{aid}/activities",
            params={"oldest": oldest_s, "newest": newest_s},
            auth=auth,
        )
        r.raise_for_status()
        acts = r.json()

        ingested = 0
        duplicates = 0
        skipped = 0
        errors: list[str] = []

        with tempfile.TemporaryDirectory() as tmpdir:
            for a in acts[:max_count]:
                icu_id = str(a.get("id") or "")
                if not icu_id:
                    continue
                ext_id = str(a.get("external_id") or "").lower()
                detected_coord_mode = "wgs84_to_gcj02" if ext_id.startswith("sync-igpsport-") else None

                with db.connect() as conn:
                    already = conn.execute(
                        "SELECT id, coord_mode FROM activities WHERE external_icu_id = ? AND record_status = 'active'",
                        (icu_id,),
                    ).fetchone()
                if already:
                    if detected_coord_mode == "wgs84_to_gcj02" and (already["coord_mode"] or "wgs84") == "wgs84":
                        try:
                            toggle_activity_gcj02(db, int(already["id"]), coord_mode="wgs84_to_gcj02")
                        except Exception:
                            pass
                    duplicates += 1
                    continue

                fit_r = client.get(f"{ICU_BASE}/activity/{icu_id}/fit-file", auth=auth)
                if fit_r.status_code == 404 or not fit_r.content:
                    try:
                        if _ingest_icu_summary_fallback(db, a, icu_id):
                            ingested += 1
                        else:
                            skipped += 1
                    except Exception as exc:
                        errors.append(f"{icu_id}: fallback {exc}")
                    continue
                if fit_r.status_code >= 400:
                    errors.append(f"{icu_id}: HTTP {fit_r.status_code}")
                    continue

                raw_bytes = fit_r.content
                if raw_bytes[:2] == b"\x1f\x8b":
                    try:
                        raw_bytes = gzip.decompress(raw_bytes)
                    except Exception:
                        pass

                safe_name = f"icu_{icu_id}.fit"
                tmp_path = Path(tmpdir) / safe_name
                tmp_path.write_bytes(raw_bytes)
                try:
                    res = ingest_file(
                        db,
                        tmp_path,
                        original_filename=safe_name,
                        coord_mode=detected_coord_mode,
                    )
                    if res["status"] == "ingested":
                        ingested += 1
                        with db.connect() as conn:
                            conn.execute(
                                "UPDATE activities SET title = COALESCE(?, title), external_icu_id = ? WHERE id = ?",
                                (a.get("name"), icu_id, res["activity_id"]),
                            )
                    elif res["status"] == "duplicate":
                        duplicates += 1
                        if res.get("activity_id"):
                            with db.connect() as conn:
                                conn.execute(
                                    "UPDATE activities SET external_icu_id = COALESCE(external_icu_id, ?) WHERE id = ?",
                                    (icu_id, res["activity_id"]),
                                )
                    else:
                        skipped += 1
                except Exception as exc:
                    errors.append(f"{icu_id}: {exc}")

    return {
        "total_remote": len(acts),
        "ingested": ingested,
        "duplicates": duplicates,
        "skipped": skipped,
        "errors": errors[:10],
    }


def sync_icu_calendar(
    db: Database,
    oldest: str | None = None,
    newest: str | None = None,
) -> dict[str, Any]:
    creds = load_credentials(db, "icu") or {}
    auth = _icu_auth(creds)
    aid = _icu_aid(creds)
    today = date.today()
    oldest_s = oldest or (today - timedelta(days=7)).isoformat()
    newest_s = newest or (today + timedelta(days=35)).isoformat()

    with httpx.Client(timeout=20.0) as client:
        r = client.get(
            f"{ICU_BASE}/athlete/{aid}/events",
            params={"oldest": oldest_s, "newest": newest_s},
            auth=auth,
        )
        r.raise_for_status()
        events = r.json()

    imported = 0
    skipped = 0
    for ev in events:
        cat = str(ev.get("category") or "").upper()
        start_raw = str(ev.get("start_date_local") or "")[:10]
        title = str(ev.get("name") or "ICU Event").strip()
        if not start_raw:
            continue

        if cat == "WORKOUT":
            item_type, race_p, note_tag = "workout", None, None
        elif cat in ("RACE_A", "RACE_B", "RACE_C"):
            item_type, race_p, note_tag = "race", cat[-1], None
        elif cat in ("NOTE", "SICK", "INJURED"):
            item_type, race_p, note_tag = "note", None, ("sick" if cat in ("SICK", "INJURED") else "fatigue")
        else:
            skipped += 1
            continue

        with db.connect() as conn:
            exists = conn.execute(
                "SELECT id FROM calendar_items WHERE target_date = ? AND item_type = ? AND title = ?",
                (start_raw, item_type, title),
            ).fetchone()
            if exists:
                skipped += 1
                continue

            dsl_text = str(ev.get("description") or "").strip() if item_type == "workout" else None
            steps_json_str = None
            dur_sec = int(ev.get("moving_time") or 0)
            est_np = None
            est_if = None
            est_tss = float(ev.get("icu_training_load") or 0.0)
            profile = db.get_effective_profile(start_raw)
            ftp_w = float(profile.get("ftp_w") or 250.0)

            if item_type == "workout" and dsl_text:
                steps_doc, _ = parse_dsl(dsl_text)
                if steps_doc["steps"]:
                    est = estimate_workout_load(steps_doc, ftp_w)
                    steps_json_str = json.dumps(steps_doc, ensure_ascii=False)
                    dur_sec = est["duration_sec"]
                    est_np = est["estimated_np"]
                    est_if = est["estimated_if"]
                    est_tss = est["estimated_tss"]

            conn.execute(
                """
                INSERT INTO calendar_items (
                    target_date, item_type, title, description, dsl_text, steps_json,
                    planned_duration_sec, planned_np, planned_if, planned_tss, ftp_snapshot,
                    race_priority, note_tag
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    start_raw,
                    item_type,
                    title,
                    ev.get("description"),
                    dsl_text,
                    steps_json_str,
                    dur_sec,
                    est_np,
                    est_if,
                    est_tss,
                    ftp_w if item_type == "workout" else None,
                    race_p,
                    note_tag,
                ),
            )
            imported += 1

    return {"total_remote": len(events), "imported": imported, "skipped": skipped}


def update_icu_activity_remote(
    db: Database,
    activity_id: int,
    name: str | None = None,
    feel: int | None = None,
    rpe: int | None = None,
    description: str | None = None,
) -> dict[str, Any]:
    """Two-way update: edit activity locally and push name/feel/RPE/notes back to Intervals.icu."""
    with db.connect() as conn:
        row = conn.execute(
            "SELECT id, external_icu_id, title FROM activities WHERE id = ?", (activity_id,)
        ).fetchone()
        if not row:
            raise KeyError("活动不存在")
        if name is not None and name.strip():
            conn.execute("UPDATE activities SET title = ? WHERE id = ?", (name.strip(), activity_id))

    icu_id = row["external_icu_id"]
    if not icu_id:
        return {"status": "local_only", "message": "本地已保存（该活动非 Intervals.icu 来源，未同步云端）"}

    creds = load_credentials(db, "icu") or {}
    if not creds.get("api_key"):
        return {"status": "local_only", "message": "本地已保存（未配置 ICU API Key）"}

    body: dict[str, Any] = {}
    if name is not None:
        body["name"] = name.strip()
    if feel is not None:
        body["feel"] = feel
    if rpe is not None:
        body["icu_rpe"] = rpe
    if description is not None:
        body["description"] = description

    with httpx.Client(timeout=15.0) as client:
        r = client.put(f"{ICU_BASE}/activity/{icu_id}", json=body, auth=_icu_auth(creds))
        r.raise_for_status()

    return {"status": "synced", "icu_activity_id": icu_id}


# ---------------- iGPSPORT (迹驰) Sync Client ----------------

IGP_BASE_MAP = {
    "cn": "https://prod.zh.igpsport.com/service",
    "en": "https://prod.en.igpsport.com/service",
}


class IgpsportClient:
    """iGPSPORT Web Gateway Client supporting both Account/Password login and manual Bearer Token."""

    def __init__(self, db: Database, creds: dict[str, Any]) -> None:
        self.db = db
        self.creds = dict(creds)
        self.region = str(creds.get("region") or "cn")
        self.base_url = IGP_BASE_MAP.get(self.region, IGP_BASE_MAP["cn"])
        self.auth_mode = str(creds.get("auth_mode") or "password")

    def _clean_token(self, raw: str) -> str:
        t = (raw or "").strip()
        if t.lower().startswith("bearer "):
            t = t[7:].strip()
        return t

    def get_bearer_token(self, force_refresh: bool = False) -> str:
        manual = self._clean_token(str(self.creds.get("bearer_token") or ""))
        if self.auth_mode == "token":
            if not manual:
                raise ValueError("未配置 iGPSPORT Bearer Token")
            return manual

        cached = self._clean_token(str(self.creds.get("cached_token") or ""))
        expires_at = float(self.creds.get("cached_token_expires_at") or 0)
        if not force_refresh and cached and expires_at > time.time() + 120:
            return cached

        username = str(self.creds.get("username") or "").strip()
        password = str(self.creds.get("password") or "")
        if not username or not password:
            if manual:
                return manual
            raise ValueError("未配置 iGPSPORT 账号或密码")

        login_url = f"{self.base_url}/auth/account/login"
        with httpx.Client(timeout=20.0) as client:
            r = client.post(
                login_url,
                json={"username": username, "password": password, "appId": "igpsport-web"},
                headers={
                    "Content-Type": "application/json",
                    "Accept": "application/json, text/plain, */*",
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Labolab/0.1",
                },
            )
            if r.status_code >= 400:
                raise RuntimeError(f"iGPSPORT 登录失败 (HTTP {r.status_code}): {r.text[:200]}")
            payload = r.json()
            code = payload.get("code")
            if code not in (0, 200, None):
                raise RuntimeError(f"iGPSPORT 登录拒绝 (code={code}): {payload.get('message') or payload.get('msg') or '请尝试改用网页 Bearer Token'}")
            data = payload.get("data") or payload
            tok = self._clean_token(
                str(data.get("access_token") or data.get("accessToken") or data.get("token") or "")
            )
            if not tok:
                raise RuntimeError("iGPSPORT 登录响应中未找到有效 Token，建议切换为网页 Bearer Token 模式")

            self.creds["cached_token"] = tok
            self.creds["cached_token_expires_at"] = time.time() + float(data.get("expires_in") or 86400)
            save_credentials(self.db, "igpsport", self.creds)
            return tok

    def _headers(self, token: str) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {token}",
            "Accept": "application/json, text/plain, */*",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Labolab/0.1",
        }

    def query_activities(
        self,
        page_no: int = 1,
        page_size: int = 20,
        begin_time: str | None = None,
        end_time: str | None = None,
    ) -> dict[str, Any]:
        token = self.get_bearer_token()
        params: dict[str, Any] = {
            "pageNo": page_no,
            "pageSize": page_size,
            "reqType": 0,
            "sort": 1,
        }
        if begin_time:
            params["beginTime"] = begin_time
        if end_time:
            params["endTime"] = end_time

        url = f"{self.base_url}/web-gateway/web-analyze/activity/queryMyActivity"
        with httpx.Client(timeout=25.0) as client:
            r = client.get(url, params=params, headers=self._headers(token))
            if r.status_code == 401 and self.auth_mode == "password":
                token = self.get_bearer_token(force_refresh=True)
                r = client.get(url, params=params, headers=self._headers(token))
            if r.status_code >= 400:
                raise RuntimeError(f"iGPSPORT 活动查询失败 (HTTP {r.status_code}): {r.text[:180]}")
            payload = r.json()
            if payload.get("code") not in (0, 200, None):
                raise RuntimeError(f"iGPSPORT 返回异常 (code={payload.get('code')}): {payload.get('message') or payload.get('msg')}")
            return payload.get("data") or {}

    def get_download_url(self, ride_id: str, token: str) -> str | None:
        url = f"{self.base_url}/web-gateway/web-analyze/activity/getDownloadUrl/{ride_id}"
        with httpx.Client(timeout=20.0) as client:
            r = client.get(url, headers=self._headers(token))
            if r.status_code >= 400:
                return None
            payload = r.json()
            if payload.get("code") not in (0, 200, None):
                return None
            data = payload.get("data")
            if isinstance(data, str) and data.startswith("http"):
                return data
            if isinstance(data, dict):
                return data.get("url") or data.get("downloadUrl") or data.get("fitUrl")
            return None


def test_igpsport_connection(db: Database) -> dict[str, Any]:
    creds = load_credentials(db, "igpsport")
    if not creds:
        return {"ok": False, "message": "未配置 iGPSPORT 凭证"}
    try:
        client = IgpsportClient(db, creds)
        data = client.query_activities(page_no=1, page_size=5)
        rows = data.get("rows") or data.get("records") or []
        total = data.get("total") or data.get("totalRows") or len(rows)
        return {
            "ok": True,
            "region": client.region,
            "total_activities": total,
            "message": f"iGPSPORT ({client.region.upper()}) 连接成功，云端共发现 {total} 条骑行活动",
        }
    except Exception as exc:
        return {"ok": False, "message": str(exc)}


def sync_igpsport_activities(
    db: Database,
    oldest: str | None = None,
    newest: str | None = None,
    max_count: int = 500,
) -> dict[str, Any]:
    creds = load_credentials(db, "igpsport") or {}
    igp = IgpsportClient(db, creds)
    token = igp.get_bearer_token()

    today = date.today()
    begin_s = oldest or "2018-01-01"
    end_s = newest or today.isoformat()

    ingested = 0
    duplicates = 0
    skipped = 0
    total_remote = 0
    errors: list[str] = []

    with tempfile.TemporaryDirectory() as tmpdir, httpx.Client(timeout=45.0, follow_redirects=True) as dl_client:
        page_no = 1
        processed = 0
        while processed < max_count:
            data = igp.query_activities(page_no=page_no, page_size=20, begin_time=begin_s, end_time=end_s)
            rows = data.get("rows") or data.get("records") or []
            if page_no == 1:
                total_remote = int(data.get("total") or data.get("totalRows") or len(rows))
            if not rows:
                break

            for row in rows:
                if processed >= max_count:
                    break
                processed += 1
                ride_id = str(row.get("rideId") or row.get("RideId") or row.get("id") or "")
                if not ride_id:
                    continue

                with db.connect() as conn:
                    already = conn.execute(
                        "SELECT id FROM activities WHERE external_igp_id = ? AND record_status = 'active'",
                        (ride_id,),
                    ).fetchone()
                if already:
                    duplicates += 1
                    continue

                fit_url = igp.get_download_url(ride_id, token)
                if not fit_url:
                    skipped += 1
                    continue

                try:
                    fr = dl_client.get(fit_url, headers={"User-Agent": "Mozilla/5.0 Labolab/0.1"})
                    if fr.status_code >= 400 or not fr.content:
                        skipped += 1
                        continue
                    raw_bytes = fr.content
                    if raw_bytes[:2] == b"\x1f\x8b":
                        try:
                            raw_bytes = gzip.decompress(raw_bytes)
                        except Exception:
                            pass
                    safe_name = f"igp_{ride_id}.fit"
                    tmp_path = Path(tmpdir) / safe_name
                    tmp_path.write_bytes(raw_bytes)
                    # Native iGPSPORT .fit uses standard WGS-84 directly (no reverse offset needed!)
                    res = ingest_file(db, tmp_path, original_filename=safe_name, coord_mode="wgs84")
                    title = row.get("title") or row.get("Title")
                    if res["status"] == "ingested":
                        ingested += 1
                        with db.connect() as conn:
                            conn.execute(
                                "UPDATE activities SET title = COALESCE(?, title), external_igp_id = ? WHERE id = ?",
                                (title, ride_id, res["activity_id"]),
                            )
                    elif res["status"] == "duplicate":
                        duplicates += 1
                        if res.get("activity_id"):
                            with db.connect() as conn:
                                conn.execute(
                                    "UPDATE activities SET external_igp_id = COALESCE(external_igp_id, ?) WHERE id = ?",
                                    (ride_id, res["activity_id"]),
                                )
                    else:
                        skipped += 1
                except Exception as exc:
                    errors.append(f"igp:{ride_id}: {exc}")

            if len(rows) < 20:
                break
            page_no += 1

    return {
        "total_remote": total_remote,
        "ingested": ingested,
        "duplicates": duplicates,
        "skipped": skipped,
        "errors": errors[:10],
    }


def run_unified_sync(
    db: Database,
    activity_days: int = 3650,
    wellness_days: int = 365,
) -> dict[str, Any]:
    """Unified one-click sync across Intervals.icu (full activities + calendar + 365d wellness) & Garmin (incremental wellness)."""
    today = date.today()
    oldest_act = "2010-01-01" if activity_days >= 3650 else (today - timedelta(days=activity_days)).isoformat()
    newest_s = today.isoformat()
    oldest_well = (today - timedelta(days=max(1, min(wellness_days, 730) - 1))).isoformat()

    report: dict[str, Any] = {
        "icu_activities": None,
        "icu_calendar": None,
        "igpsport_activities": None,
        "wellness_days_synced": 0,
        "errors": [],
    }

    # 1. Intervals.icu
    icu_creds = load_credentials(db, "icu")
    if icu_creds and icu_creds.get("api_key"):
        try:
            report["icu_activities"] = sync_icu_activities(db, oldest=oldest_act, newest=newest_s)
            report["icu_calendar"] = sync_icu_calendar(db)
            # Also pull ICU wellness as baseline
            with httpx.Client(timeout=20.0) as client:
                wr = client.get(
                    f"{ICU_BASE}/athlete/{_icu_aid(icu_creds)}/wellness",
                    params={"oldest": oldest_well, "newest": newest_s},
                    auth=_icu_auth(icu_creds),
                )
                if wr.status_code == 200:
                    w_list = wr.json()
                    with db.connect() as conn:
                        for w in w_list:
                            if not w.get("id"):
                                continue
                            _upsert_wellness_row(
                                conn,
                                {
                                    "date": w["id"],
                                    "sleep_score": w.get("sleepScore"),
                                    "sleep_duration_sec": w.get("sleepSecs"),
                                    "hrv_ms": w.get("hrv"),
                                    "resting_hr": w.get("restingHR"),
                                    "vo2_max": w.get("vo2max"),
                                },
                                source="icu",
                            )
                            report["wellness_days_synced"] += 1
            _update_sync_state(db, "icu", "healthy", None)
        except Exception as exc:
            report["errors"].append(f"ICU: {exc}")
            _update_sync_state(db, "icu", "error", str(exc))

    # 2. Garmin Personal API (Health & Recovery: Sleep / HRV / Body Battery / RHR / Stress)
    garmin_creds = load_credentials(db, "garmin")
    if garmin_creds and garmin_creds.get("personal_api_key"):
        try:
            g_client = GarminPersonalClient(db, garmin_creds)
            # Pre-exchange JWT once before concurrent fetches so worker threads never write SQLite
            g_client.exchange_access_token()

            # Incremental + rate-limit safe (Garmin Personal API limit: 100 req/min, ~4 req/day)
            # Always refresh latest 3 days + backfill up to 12 missing historical days per sync click
            garmin_span = min(max(wellness_days, 14), 180)
            with db.connect() as conn:
                existing_garmin_days = {
                    r["date"]
                    for r in conn.execute(
                        "SELECT date FROM daily_wellness WHERE body_battery_high IS NOT NULL"
                    ).fetchall()
                }
            target_dates: list[str] = []
            for offset in range(garmin_span):
                d_str = (today - timedelta(days=offset)).isoformat()
                if offset < 3 or d_str not in existing_garmin_days:
                    target_dates.append(d_str)
            target_dates = target_dates[:15]

            fetched_rows: list[dict[str, Any]] = []
            with ThreadPoolExecutor(max_workers=3) as pool:
                futs = {pool.submit(g_client.fetch_daily_wellness, d): d for d in target_dates}
                for fut in as_completed(futs):
                    try:
                        w = fut.result()
                        if any(w.get(k) is not None for k in ("sleep_score", "hrv_ms", "body_battery_high", "resting_hr")):
                            fetched_rows.append(w)
                    except Exception:
                        pass

            with db.connect() as conn:
                for w in fetched_rows:
                    _upsert_wellness_row(conn, w, source="garmin")
            report["wellness_days_synced"] = max(report["wellness_days_synced"], len(fetched_rows))
            _update_sync_state(db, "garmin", "healthy", None)
        except Exception as exc:
            report["errors"].append(f"Garmin: {exc}")
            _update_sync_state(db, "garmin", "error", str(exc))

    # 3. iGPSPORT (Direct native .fit download, SHA-256 deduplicated against ICU/Garmin)
    igp_creds = load_credentials(db, "igpsport")
    if igp_creds and (igp_creds.get("bearer_token") or (igp_creds.get("username") and igp_creds.get("password"))):
        try:
            report["igpsport_activities"] = sync_igpsport_activities(
                db, oldest=oldest_act, newest=newest_s
            )
            _update_sync_state(db, "igpsport", "healthy", None)
        except Exception as exc:
            report["errors"].append(f"iGPSPORT: {exc}")
            _update_sync_state(db, "igpsport", "error", str(exc))

    return report
