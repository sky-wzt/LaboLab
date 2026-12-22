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
import hashlib
import json
import os
import tempfile
import time
import uuid
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

from cryptography.hazmat.primitives import padding as sym_padding
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
import httpx

from app.db.database import Database
from app.db.vault import LocalVault
from app.engine.fit_parser import classify_activity_type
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
    mg = load_credentials(db, "magene") or {}
    mw = load_credentials(db, "mywhoosh") or {}
    zw = load_credentials(db, "zwift") or {}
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
        "magene": {
            "configured": bool(mg.get("cookie") or (mg.get("username") and mg.get("password"))),
            "auth_mode": mg.get("auth_mode", "password"),
            "username": mg.get("username", ""),
            "sync_state": states.get("magene"),
        },
        "mywhoosh": {
            "configured": bool(
                mw.get("web_token")
                or mw.get("local_dir")
                or (mw.get("username") and mw.get("password"))
            ),
            "auth_mode": mw.get("auth_mode", "password"),
            "username": mw.get("username", ""),
            "local_dir": mw.get("local_dir", ""),
            "sync_state": states.get("mywhoosh"),
        },
        "zwift": {
            "configured": bool(
                zw.get("local_dir")
                or (zw.get("username") and zw.get("password"))
            ),
            "auth_mode": zw.get("auth_mode", "password"),
            "username": zw.get("username", ""),
            "local_dir": zw.get("local_dir", ""),
            "sync_state": states.get("zwift"),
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
    raw_type = str(a.get("type") or "Ride")
    has_gps = bool(a.get("start_latlng")) or (not bool(a.get("trainer")) and "virtual" not in raw_type.lower())
    sport_type, act_type = classify_activity_type(
        raw_sport=raw_type,
        title=title,
        device_name=str(a.get("device_name") or ""),
        has_gps=has_gps,
        is_trainer=bool(a.get("trainer")),
        is_commute=bool(a.get("commute")),
    )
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
                        "SELECT id, coord_mode FROM activities WHERE external_icu_id = ? AND record_status IN ('active', 'merged')",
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
                        remote_type = str(a.get("type") or "")
                        remote_title = a.get("name")
                        r_sport, r_act = classify_activity_type(
                            raw_sport=remote_type,
                            title=str(remote_title or ""),
                            device_name=str(a.get("device_name") or ""),
                            has_gps=not bool(a.get("trainer")),
                            is_trainer=bool(a.get("trainer")),
                            is_commute=bool(a.get("commute")),
                        )
                        with db.connect() as conn:
                            if r_sport == "cycling" and r_act not in ("road_cycling", "outdoor_cycling"):
                                conn.execute(
                                    "UPDATE activities SET title = COALESCE(?, title), external_icu_id = ?, activity_type = ? WHERE id = ?",
                                    (remote_title, icu_id, r_act, res["activity_id"]),
                                )
                            else:
                                conn.execute(
                                    "UPDATE activities SET title = COALESCE(?, title), external_icu_id = ? WHERE id = ?",
                                    (remote_title, icu_id, res["activity_id"]),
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


def pull_icu_workouts_to_library(db: Database, days_back: int = 14, days_ahead: int = 45) -> dict[str, Any]:
    """Pull structured workouts from both Intervals.icu Workout Library and Calendar Events into local workouts_library."""
    creds = load_credentials(db, "icu") or {}
    auth = _icu_auth(creds)
    aid = _icu_aid(creds)
    today = date.today()
    oldest_s = (today - timedelta(days=days_back)).isoformat()
    newest_s = (today + timedelta(days=days_ahead)).isoformat()

    remote_items: list[dict[str, Any]] = []
    with httpx.Client(timeout=25.0) as client:
        # 1. Athlete workout library
        try:
            r_lib = client.get(f"{ICU_BASE}/athlete/{aid}/workouts", auth=auth)
            if r_lib.status_code == 200 and isinstance(r_lib.json(), list):
                for w in r_lib.json():
                    remote_items.append(
                        {
                            "title": str(w.get("name") or "").strip(),
                            "dsl_text": str(w.get("description") or "").strip(),
                            "category": "icu",
                        }
                    )
        except Exception:
            pass

        # 2. Scheduled calendar workouts
        r_ev = client.get(
            f"{ICU_BASE}/athlete/{aid}/events",
            params={"oldest": oldest_s, "newest": newest_s, "category": "WORKOUT"},
            auth=auth,
        )
        r_ev.raise_for_status()
        events = r_ev.json() if isinstance(r_ev.json(), list) else []
        for ev in events:
            if str(ev.get("category") or "").upper() != "WORKOUT":
                continue
            remote_items.append(
                {
                    "title": str(ev.get("name") or "").strip(),
                    "dsl_text": str(ev.get("description") or "").strip(),
                    "category": "icu",
                }
            )

    profile = db.get_effective_profile()
    ftp_w = float(profile.get("ftp_w") or 250.0)
    imported = 0
    updated = 0
    skipped = 0

    seen_titles: set[str] = set()
    with db.connect() as conn:
        for item in remote_items:
            title = item["title"]
            dsl = item["dsl_text"]
            if not title or not dsl or title in seen_titles:
                skipped += 1
                continue
            seen_titles.add(title)
            steps_doc, _ = parse_dsl(dsl)
            if not steps_doc.get("steps"):
                skipped += 1
                continue
            est = estimate_workout_load(steps_doc, ftp_w)
            existing = conn.execute(
                "SELECT id FROM workouts_library WHERE title = ? AND is_builtin = 0",
                (title,),
            ).fetchone()
            if existing:
                conn.execute(
                    """
                    UPDATE workouts_library
                    SET dsl_text = ?, steps_json = ?, duration_sec = ?,
                        estimated_np = ?, estimated_if = ?, estimated_tss = ?
                    WHERE id = ?
                    """,
                    (
                        dsl,
                        json.dumps(steps_doc, ensure_ascii=False),
                        est["duration_sec"],
                        est["estimated_np"],
                        est["estimated_if"],
                        est["estimated_tss"],
                        existing["id"],
                    ),
                )
                updated += 1
            else:
                conn.execute(
                    """
                    INSERT INTO workouts_library (
                        title, category, is_builtin, dsl_text, steps_json,
                        duration_sec, estimated_np, estimated_if, estimated_tss
                    ) VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        title,
                        item["category"],
                        dsl,
                        json.dumps(steps_doc, ensure_ascii=False),
                        est["duration_sec"],
                        est["estimated_np"],
                        est["estimated_if"],
                        est["estimated_tss"],
                    ),
                )
                imported += 1

    return {
        "status": "ok",
        "total_remote": len(remote_items),
        "imported": imported,
        "updated": updated,
        "skipped": skipped,
    }


def push_workout_to_icu(
    db: Database,
    title: str,
    dsl_text: str,
    target: str = "calendar",  # calendar | library
    target_date: str | None = None,
    workout_type: str = "Ride",
) -> dict[str, Any]:
    """Push a local ICU-DSL workout to Intervals.icu Calendar (events) or Workout Library (workouts)."""
    creds = load_credentials(db, "icu") or {}
    auth = _icu_auth(creds)
    aid = _icu_aid(creds)
    clean_title = title.strip() or "LABOLAB Workout"
    clean_dsl = dsl_text.strip()
    if not clean_dsl:
        raise ValueError("课表 DSL 内容不能为空")

    with httpx.Client(timeout=20.0) as client:
        if target == "library":
            r = client.post(
                f"{ICU_BASE}/athlete/{aid}/workouts",
                auth=auth,
                json={
                    "name": clean_title,
                    "type": workout_type,
                    "description": clean_dsl,
                },
            )
            r.raise_for_status()
            data = r.json()
            return {
                "status": "pushed",
                "target": "library",
                "icu_id": data.get("id"),
                "title": clean_title,
            }

        # Default: push to ICU Calendar on target_date (defaults to today)
        d_str = (target_date or date.today().isoformat())[:10]
        r = client.post(
            f"{ICU_BASE}/athlete/{aid}/events",
            auth=auth,
            json={
                "category": "WORKOUT",
                "type": workout_type,
                "start_date_local": f"{d_str}T08:00:00",
                "name": clean_title,
                "description": clean_dsl,
            },
        )
        r.raise_for_status()
        data = r.json()
        return {
            "status": "pushed",
            "target": "calendar",
            "target_date": d_str,
            "icu_id": data.get("id"),
            "title": clean_title,
        }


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
                        "SELECT id FROM activities WHERE external_igp_id = ? AND record_status IN ('active', 'merged')",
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
        "magene_activities": None,
        "mywhoosh_activities": None,
        "zwift_activities": None,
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

    # 4. Magene / OneLap (顽鹿运动 direct native .fit download, SHA-256 deduplicated)
    mg_creds = load_credentials(db, "magene")
    if mg_creds and (mg_creds.get("cookie") or (mg_creds.get("username") and mg_creds.get("password"))):
        try:
            report["magene_activities"] = sync_magene_activities(
                db, oldest=oldest_act, newest=newest_s
            )
            _update_sync_state(db, "magene", "healthy", None)
        except Exception as exc:
            report["errors"].append(f"Magene: {exc}")
            _update_sync_state(db, "magene", "error", str(exc))

    # 5. MyWhoosh (Virtual Cycling direct .fit download or local folder scan, SHA-256 deduplicated)
    mw_creds = load_credentials(db, "mywhoosh")
    if mw_creds and (
        mw_creds.get("web_token")
        or mw_creds.get("local_dir")
        or (mw_creds.get("username") and mw_creds.get("password"))
    ):
        try:
            report["mywhoosh_activities"] = sync_mywhoosh_activities(
                db, oldest=oldest_act, newest=newest_s
            )
            _update_sync_state(db, "mywhoosh", "healthy", None)
        except Exception as exc:
            report["errors"].append(f"MyWhoosh: {exc}")
            _update_sync_state(db, "mywhoosh", "error", str(exc))

    # 6. Zwift (Virtual Cycling direct .fit download via Zwift Mobile API or local folder scan)
    zw_creds = load_credentials(db, "zwift")
    if zw_creds and (zw_creds.get("local_dir") or (zw_creds.get("username") and zw_creds.get("password"))):
        try:
            report["zwift_activities"] = sync_zwift_activities(
                db, oldest=oldest_act, newest=newest_s
            )
            _update_sync_state(db, "zwift", "healthy", None)
        except Exception as exc:
            report["errors"].append(f"Zwift: {exc}")
            _update_sync_state(db, "zwift", "error", str(exc))

    return report


# ---------------- Magene / OneLap (顽鹿运动) Native .fit Client ----------------


class MageneClient:
    """Magene / OneLap (顽鹿运动 u.onelap.cn) native .fit direct sync client.

    Uses OneLap's current signed OTM web API:
      - POST https://u.onelap.cn/api/otm/ride_record/list
      - GET  https://u.onelap.cn/api/otm/ride_record/analysis/{record_id}
      - GET  https://u.onelap.cn/api/otm/ride_record/analysis/fit_content/{fit_key}

    Supports two auth modes (stored encrypted in LocalVault):
      1. 'password': account + password login via www.onelap.cn/api/login (MD5 password)
      2. 'cookie': direct browser Cookie (or Authorization token) copied from u.onelap.cn
    """

    LOGIN_URL = "https://u.onelap.cn/api/login"
    LIST_URL = "https://u.onelap.cn/api/otm/ride_record/list"
    DETAIL_URL = "https://u.onelap.cn/api/otm/ride_record/analysis/{record_id}"
    DOWNLOAD_URL = "https://u.onelap.cn/api/otm/ride_record/analysis/fit_content/{fit_key}"
    SIGN_KEY = "fe9f8382418fcdeb136461cac6acae7b"

    def __init__(self, db: Database, creds: dict[str, Any]) -> None:
        self.db = db
        self.creds = dict(creds)
        self.auth_mode = str(creds.get("auth_mode") or "password")
        self.username = str(creds.get("username") or "").strip()
        self.password = str(creds.get("password") or "")
        self.manual_cookie = str(creds.get("cookie") or "").strip()
        self.cached_cookie: str = str(creds.get("cached_cookie") or "").strip()
        self.cookie_expires_at: float = float(creds.get("cookie_expires_at") or 0.0)

    def _sign_headers(self, params: dict[str, Any] | None = None) -> dict[str, str]:
        import secrets
        import string

        alphabet = string.ascii_letters + string.digits
        nonce = "".join(secrets.choice(alphabet) for _ in range(16))
        timestamp = str(int(time.time()))
        merged: dict[str, Any] = {}
        for k, v in (params or {}).items():
            if v == "" or v is None:
                continue
            if isinstance(v, (dict, list)):
                merged[k] = json.dumps(v, ensure_ascii=False, separators=(",", ":"))
            else:
                merged[k] = v
        merged["nonce"] = nonce
        merged["timestamp"] = timestamp
        parts = [f"{k}={merged[k]}" for k in sorted(merged.keys())]
        raw_str = "&".join(parts) + f"&key={self.SIGN_KEY}"
        sign = hashlib.md5(raw_str.encode("utf-8")).hexdigest()
        return {"nonce": nonce, "timestamp": timestamp, "sign": sign}

    def _base_headers(self, auth_str: str | None = None, extra: dict[str, str] | None = None) -> dict[str, str]:
        h = {
            "Accept": "application/json, text/plain, */*",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
            "Referer": "https://u.onelap.cn/recordPage",
            "Origin": "https://u.onelap.cn",
        }
        if auth_str:
            # Support stored JSON {"token": "...", "cookie": "..."} or raw Cookie / Bearer string
            if auth_str.startswith("{"):
                try:
                    parsed = json.loads(auth_str)
                    if parsed.get("token"):
                        h["Authorization"] = str(parsed["token"])
                    if parsed.get("cookie"):
                        h["Cookie"] = str(parsed["cookie"])
                except Exception:
                    h["Cookie"] = auth_str
            elif auth_str.lower().startswith("bearer ") or ("=" not in auth_str and "." in auth_str):
                h["Authorization"] = auth_str
            else:
                h["Cookie"] = auth_str
        if extra:
            h.update(extra)
        return h

    def get_session_cookie(self, force_refresh: bool = False) -> str:
        if self.auth_mode == "cookie" or (self.manual_cookie and not self.password):
            if not self.manual_cookie:
                raise ValueError("未配置迈金（顽鹿运动）网页 Cookie / Token")
            return self.manual_cookie

        now = time.time()
        if (
            not force_refresh
            and self.cached_cookie
            and self.cached_cookie.startswith("{")
            and now < self.cookie_expires_at - 300
        ):
            return self.cached_cookie

        if not self.username or not self.password:
            raise ValueError("未配置迈金（顽鹿运动）账号或密码")

        pw_md5 = hashlib.md5(self.password.encode("utf-8")).hexdigest()
        payload = {
            "account": self.username,
            "password": pw_md5,
        }
        with httpx.Client(timeout=25.0, follow_redirects=True) as client:
            r = client.post(
                self.LOGIN_URL,
                data=payload,
                headers={
                    "Accept": "application/json, text/plain, */*",
                    "Content-Type": "application/x-www-form-urlencoded",
                    "User-Agent": self._base_headers()["User-Agent"],
                    "Referer": "https://www.onelap.cn/login.html",
                    "Origin": "https://www.onelap.cn",
                },
            )
            if r.status_code >= 400:
                raise ValueError(
                    f"迈金登录失败 (HTTP {r.status_code})，请核对顽鹿运动账号密码，或切换为「网页 Cookie」模式。"
                )
            try:
                body = r.json()
            except Exception:
                body = {}
            code = body.get("code")
            if code not in (0, 200, None):
                msg = body.get("msg") or body.get("message") or body.get("error") or str(body)[:160]
                raise ValueError(f"迈金登录失败 ({msg})，如触发滑块验证请切换为「网页 Cookie」模式。")

            cookie_pairs = [f"{k}={v}" for k, v in client.cookies.items()]
            token_val = ""
            data_obj = body.get("data")
            if isinstance(data_obj, list) and data_obj and isinstance(data_obj[0], dict):
                token_val = str(data_obj[0].get("token") or data_obj[0].get("access_token") or "").strip()
            elif isinstance(data_obj, dict):
                token_val = str(data_obj.get("token") or data_obj.get("access_token") or "").strip()

            if not token_val and not cookie_pairs:
                raise ValueError("迈金登录未返回有效令牌或会话，请切换为「网页 Cookie」模式。")

            auth_bundle = json.dumps(
                {
                    "token": token_val,
                    "cookie": "; ".join(cookie_pairs),
                },
                ensure_ascii=False,
            )

        self.cached_cookie = auth_bundle
        self.cookie_expires_at = now + 7200
        self.creds["cached_cookie"] = auth_bundle
        self.creds["cookie_expires_at"] = self.cookie_expires_at
        save_credentials(self.db, "magene", self.creds)
        return auth_bundle

    def query_page(self, page: int = 1, limit: int = 20, cookie: str | None = None) -> tuple[list[dict[str, Any]], int, int]:
        ck = cookie or self.get_session_cookie()
        payload = {"page": page, "limit": limit}
        with httpx.Client(timeout=30.0, follow_redirects=True) as client:
            r = client.post(
                self.LIST_URL,
                json=payload,
                headers=self._base_headers(ck, self._sign_headers(payload)),
            )
            if r.status_code in (401, 403) and self.auth_mode == "password":
                ck = self.get_session_cookie(force_refresh=True)
                r = client.post(
                    self.LIST_URL,
                    json=payload,
                    headers=self._base_headers(ck, self._sign_headers(payload)),
                )
            if r.status_code >= 400:
                raise RuntimeError(f"迈金活动列表拉取失败 (HTTP {r.status_code}): {r.text[:180]}")
            try:
                body = r.json()
            except Exception:
                raise RuntimeError("迈金会话已失效或返回非 JSON 页面，请重新登录或更新网页 Cookie。")

        if not isinstance(body, dict):
            return [], 0, 0
        code = body.get("code")
        if code not in (0, 200, None):
            msg = body.get("msg") or body.get("message") or str(body)[:160]
            raise RuntimeError(f"迈金接口返回异常 (code={code}): {msg}")
        data = body.get("data") or {}
        if isinstance(data, list):
            return data, len(data), 1
        items = data.get("list") or data.get("rows") or data.get("records") or []
        pag = data.get("pagination") if isinstance(data.get("pagination"), dict) else {}
        total = int(pag.get("total") or data.get("total") or len(items))
        pages = int(pag.get("total_pages") or data.get("pages") or ((total + limit - 1) // limit if total else 1))
        return items, total, pages

    def list_activities(self, max_pages: int = 30, limit: int = 20) -> tuple[list[dict[str, Any]], int]:
        cookie = self.get_session_cookie()
        collected: list[dict[str, Any]] = []
        total_remote = 0
        for page in range(1, max_pages + 1):
            items, total, pages = self.query_page(page=page, limit=limit, cookie=cookie)
            if page == 1:
                total_remote = total
            if not items:
                break
            collected.extend(items)
            if page >= pages or (total and len(collected) >= total):
                break
            time.sleep(0.15)
        return collected, total_remote

    @staticmethod
    def _extract_fit_key(detail_data: Any, record: Any) -> str:
        candidates: list[tuple[int, str]] = []

        def walk(val: Any) -> None:
            if isinstance(val, dict):
                for k, v in val.items():
                    kl = str(k).lower()
                    if kl in ("fiturl", "fit_url") and v:
                        candidates.append((0, str(v).strip()))
                    elif kl in ("fit", "fitkey", "filekey", "file_key") and v:
                        candidates.append((1, str(v).strip()))
                    elif kl == "durl" and v:
                        candidates.append((2, str(v).strip()))
                    walk(v)
            elif isinstance(val, list):
                for item in val:
                    walk(item)

        walk(record)
        walk(detail_data)
        candidates.sort(key=lambda x: x[0])
        return candidates[0][1] if candidates else ""

    def download_fit_bytes(self, item: dict[str, Any], record_id: str, cookie: str) -> bytes | None:
        from urllib.parse import unquote, urlparse

        detail_data: Any = None
        try:
            with httpx.Client(timeout=25.0, follow_redirects=True) as client:
                dr = client.get(
                    self.DETAIL_URL.format(record_id=record_id),
                    headers=self._base_headers(cookie),
                )
                if dr.status_code == 200:
                    detail_data = dr.json()
        except Exception:
            detail_data = None

        fit_ref = self._extract_fit_key(detail_data, item)
        if not fit_ref:
            return None

        candidate_keys: list[str] = []
        for raw_k in (fit_ref, unquote(fit_ref)):
            s = raw_k.strip()
            if s and s not in candidate_keys:
                candidate_keys.append(s)
        if fit_ref.startswith("http://") or fit_ref.startswith("https://"):
            p = urlparse(fit_ref).path.lstrip("/")
            if p and p not in candidate_keys:
                candidate_keys.append(p)
            tail = p.rsplit("/", 1)[-1] if p else ""
            if tail and tail not in candidate_keys:
                candidate_keys.append(tail)
        elif "/" in fit_ref:
            tail = fit_ref.rsplit("/", 1)[-1]
            if tail and tail not in candidate_keys:
                candidate_keys.append(tail)

        with httpx.Client(timeout=45.0, follow_redirects=True) as dl:
            # Primary: OneLap OTM base64-encoded fit_content endpoint
            for key_cand in candidate_keys:
                b64_key = base64.b64encode(key_cand.encode("utf-8")).decode("ascii")
                url = self.DOWNLOAD_URL.format(fit_key=b64_key)
                try:
                    r = dl.get(url, headers=self._base_headers(cookie))
                    if r.status_code == 200 and len(r.content) >= 64:
                        raw = r.content
                        if raw[:2] == b"\x1f\x8b":
                            raw = gzip.decompress(raw)
                        if b".FIT" in raw[:64]:
                            return raw
                except Exception:
                    continue

            # Fallback: direct pre-signed CDN URL if present
            if fit_ref.startswith("http://") or fit_ref.startswith("https://"):
                try:
                    r0 = dl.get(fit_ref, headers={"User-Agent": self._base_headers()["User-Agent"]})
                    if r0.status_code == 200 and len(r0.content) >= 64:
                        raw = r0.content
                        if raw[:2] == b"\x1f\x8b":
                            raw = gzip.decompress(raw)
                        if b".FIT" in raw[:64]:
                            return raw
                except Exception:
                    pass
        return None


def test_magene_connection(db: Database) -> dict[str, Any]:
    creds = load_credentials(db, "magene")
    if not creds:
        return {"ok": False, "message": "未配置迈金（顽鹿运动）凭证"}
    try:
        client = MageneClient(db, creds)
        items, total, _ = client.query_page(page=1, limit=5)
        return {
            "ok": True,
            "total_activities": total,
            "message": f"迈金（顽鹿运动）连接成功，云端共发现 {total} 条骑行活动",
        }
    except Exception as exc:
        return {"ok": False, "message": str(exc)}


def sync_magene_activities(
    db: Database,
    oldest: str | None = None,
    newest: str | None = None,
    max_count: int = 500,
) -> dict[str, Any]:
    creds = load_credentials(db, "magene") or {}
    mg = MageneClient(db, creds)
    cookie = mg.get_session_cookie()

    today = date.today()
    oldest_s = oldest or (today - timedelta(days=90)).isoformat()
    newest_s = newest or today.isoformat()

    remote_rows, total_remote = mg.list_activities(max_pages=max(1, (max_count + 19) // 20), limit=20)

    with db.connect() as conn:
        existing_mg_ids = {
            r["external_magene_id"]
            for r in conn.execute(
                "SELECT external_magene_id FROM activities WHERE external_magene_id IS NOT NULL"
            ).fetchall()
        }

    ingested = 0
    duplicates = 0
    skipped = 0
    errors: list[str] = []

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_root = Path(tmpdir)
        for item in remote_rows[:max_count]:
            mg_id = str(item.get("_id") or item.get("id") or item.get("record_id") or "").strip()
            if not mg_id:
                skipped += 1
                continue
            if mg_id in existing_mg_ids:
                duplicates += 1
                continue

            raw_dt = (
                item.get("start_riding_time")
                or item.get("startTime")
                or item.get("created_at")
                or item.get("start_time")
                or item.get("date")
            )
            act_date_str = ""
            if isinstance(raw_dt, (int, float)) and raw_dt > 1e9:
                ts = raw_dt / 1000.0 if raw_dt > 1e12 else float(raw_dt)
                act_date_str = datetime.fromtimestamp(ts).strftime("%Y-%m-%d")
            elif isinstance(raw_dt, str) and len(raw_dt) >= 10:
                act_date_str = raw_dt[:10].replace("/", "-")
            if act_date_str and (act_date_str < oldest_s or act_date_str > newest_s):
                continue

            try:
                fit_bytes = mg.download_fit_bytes(item, mg_id, cookie)
                if not fit_bytes:
                    skipped += 1
                    continue
                fname = f"magene_{mg_id}.fit"
                fpath = tmp_root / fname
                fpath.write_bytes(fit_bytes)
                res = ingest_file(db, fpath, original_filename=fname, force_gcj02=None)
                status = res.get("status")
                if status == "ingested":
                    act_id = res.get("activity_id")
                    title = str(item.get("name") or item.get("title") or "").strip()
                    with db.connect() as conn:
                        if title:
                            conn.execute(
                                "UPDATE activities SET external_magene_id = ?, title = ? WHERE id = ?",
                                (mg_id, title, act_id),
                            )
                        else:
                            conn.execute(
                                "UPDATE activities SET external_magene_id = ? WHERE id = ?",
                                (mg_id, act_id),
                            )
                    existing_mg_ids.add(mg_id)
                    ingested += 1
                elif status == "duplicate":
                    duplicates += 1
                else:
                    skipped += 1
            except Exception as exc:
                errors.append(f"{mg_id}: {exc}")

    return {
        "total_remote": total_remote or len(remote_rows),
        "ingested": ingested,
        "duplicates": duplicates,
        "skipped": skipped,
        "errors": errors[:10],
    }


# ---------------- MyWhoosh Virtual Cycling Native .fit Client ----------------


def _mywhoosh_cryptojs_encrypt(payload: dict[str, Any], passphrase: str = "D9436E508087E863") -> str:
    """Byte-compatible with CryptoJS.AES.encrypt(JSON.stringify(payload), passphrase).toString().

    Uses OpenSSL EVP_BytesToKey (MD5) + AES-256-CBC + PKCS7 with 'Salted__' + 8-byte random salt.
    """
    raw = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    salt = os.urandom(8)
    pass_bytes = passphrase.encode("utf-8")
    d = b""
    d_i = b""
    while len(d) < 48:
        d_i = hashlib.md5(d_i + pass_bytes + salt).digest()
        d += d_i
    key, iv = d[:32], d[32:48]
    padder = sym_padding.PKCS7(128).padder()
    padded = padder.update(raw) + padder.finalize()
    cipher = Cipher(algorithms.AES(key), modes.CBC(iv))
    enc = cipher.encryptor()
    ct = enc.update(padded) + enc.finalize()
    return base64.b64encode(b"Salted__" + salt + ct).decode("ascii")


def _detect_local_mywhoosh_dir() -> Path | None:
    """Auto-detect Windows Store MyWhoosh local FIT directory if installed."""
    local_app = os.environ.get("LOCALAPPDATA")
    if local_app:
        pkgs = Path(local_app) / "Packages"
        if pkgs.exists():
            for p in pkgs.glob("*MyWhoosh*"):
                cand = p / "LocalCache" / "Local" / "MyWhoosh" / "Content" / "Data"
                if cand.exists():
                    return cand
    return None


class MyWhooshClient:
    """MyWhoosh virtual cycling direct .fit sync client.

    Supports three modes stored encrypted in LocalVault:
      1. 'password': MyWhoosh email + password via services.mywhoosh.com/http-service/api/login
      2. 'token': Bearer webToken copied from event.mywhoosh.com localStorage('webToken')
      3. 'local_dir': Local Windows MyWhoosh .fit folder scan (offline, zero auth)
    """

    LOGIN_URL = "https://services.mywhoosh.com/http-service/api/login"
    ACTIVITIES_URL = "https://service14.mywhoosh.com/v2/rider/profile/activities"
    DOWNLOAD_URL = "https://service14.mywhoosh.com/v2/rider/profile/download-activity-file"
    USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"

    def __init__(self, db: Database, creds: dict[str, Any]) -> None:
        self.db = db
        self.creds = dict(creds)
        self.auth_mode = str(creds.get("auth_mode") or "password")
        self.username = str(creds.get("username") or "").strip()
        self.password = str(creds.get("password") or "")
        self.web_token = str(creds.get("web_token") or "").strip()
        self.local_dir = str(creds.get("local_dir") or "").strip()
        self.device_id = str(creds.get("device_id") or "") or str(uuid.uuid4())
        self.cached_token: str = str(creds.get("cached_access_token") or "").strip()

    @staticmethod
    def _clean_token(tok: str) -> str:
        t = tok.strip().strip('"').strip("'")
        if t.lower().startswith("bearer "):
            t = t[7:].strip()
        return t

    def _headers(self, token: str) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {token}",
            "User-Agent": self.USER_AGENT,
            "Origin": "https://event.mywhoosh.com",
            "Referer": "https://event.mywhoosh.com/",
            "Accept": "application/json, text/plain, */*",
        }

    def authenticate(self, force_refresh: bool = False) -> str:
        if self.auth_mode == "token":
            tok = self._clean_token(self.web_token)
            if not tok:
                raise ValueError("未填写 MyWhoosh Web Token（可在 event.mywhoosh.com 登录后从 localStorage 复制 webToken）")
            return tok

        if not force_refresh and self.cached_token:
            return self.cached_token

        if not self.username or not self.password:
            raise ValueError("未填写 MyWhoosh 登录邮箱或密码")

        body = {
            "Username": self.username,
            "Password": self.password,
            "Platform": "Android",
            "Action": 1001,
            "CorrelationId": str(uuid.uuid4()),
            "DeviceId": self.device_id,
            "Authorization": "",
        }
        with httpx.Client(timeout=25.0, follow_redirects=True) as client:
            r = client.post(
                self.LOGIN_URL,
                json=body,
                headers={"Content-Type": "application/json", "User-Agent": "labolab/1.0"},
            )
        if r.status_code >= 400:
            raise RuntimeError(f"MyWhoosh 登录失败 (HTTP {r.status_code}): {r.text[:220]}")
        data = r.json()
        if not data.get("Success") and not data.get("AccessToken"):
            msg = data.get("Message") or data.get("message") or "邮箱或密码错误"
            raise ValueError(f"MyWhoosh 登录失败：{msg}")

        token = self._clean_token(str(data.get("AccessToken") or ""))
        if not token:
            raise RuntimeError("MyWhoosh 登录响应中未包含 AccessToken")

        self.cached_token = token
        self.creds["cached_access_token"] = token
        self.creds["device_id"] = self.device_id
        if data.get("WhooshId"):
            self.creds["whoosh_id"] = str(data["WhooshId"])
        save_credentials(self.db, "mywhoosh", self.creds)
        return token

    def _post_profile(self, url: str, payload: dict[str, Any], retry_auth: bool = True) -> dict[str, Any]:
        token = self.authenticate(force_refresh=False)
        encrypted = _mywhoosh_cryptojs_encrypt(payload)
        headers = {**self._headers(token), "Content-Type": "application/json"}
        with httpx.Client(timeout=30.0, follow_redirects=True) as client:
            r = client.post(url, content=encrypted.encode("utf-8"), headers=headers)
            if r.status_code in (401, 403) and retry_auth and self.auth_mode == "password":
                token = self.authenticate(force_refresh=True)
                headers = {**self._headers(token), "Content-Type": "application/json"}
                r = client.post(url, content=encrypted.encode("utf-8"), headers=headers)
            if r.status_code == 400:
                # Fallback to plain JSON body if endpoint accepts unencrypted payload
                r2 = client.post(url, json=payload, headers=headers)
                if r2.status_code < 400:
                    r = r2
        if r.status_code in (401, 403):
            hint = (
                "MyWhoosh 鉴权失效 (HTTP 401/403)。若账号密码接口的 Token 无法访问活动中心，"
                "请切换为「Web Token 模式」并在 event.mywhoosh.com 登录后粘贴 localStorage 中的 webToken。"
            )
            raise ValueError(hint)
        if r.status_code >= 400:
            raise RuntimeError(f"MyWhoosh 接口请求失败 (HTTP {r.status_code}): {r.text[:220]}")
        try:
            return r.json()
        except Exception as exc:
            raise RuntimeError(f"MyWhoosh 响应解析失败: {exc}")

    def list_activities(self, max_pages: int = 8) -> tuple[list[dict[str, Any]], int]:
        rows: list[dict[str, Any]] = []
        total_count = 0
        for page in range(1, max_pages + 1):
            data = self._post_profile(
                self.ACTIVITIES_URL,
                {"type": "", "page": page, "sortDate": "DESC"},
            )
            container = data.get("data") if isinstance(data.get("data"), dict) else data
            items = container.get("results") or container.get("activities") or []
            if not isinstance(items, list):
                break
            total_count = int(container.get("totalCount") or total_count or len(items))
            rows.extend(items)
            total_pages = int(container.get("totalPages") or 1)
            if not items or page >= total_pages:
                break
        return rows, total_count or len(rows)

    def download_fit(self, file_id: Any) -> bytes:
        res = self._post_profile(self.DOWNLOAD_URL, {"fileId": file_id})
        signed_url = res.get("data") if isinstance(res.get("data"), str) else res.get("url")
        if not signed_url or not str(signed_url).startswith("https://"):
            raise RuntimeError(f"未获取到有效的 MyWhoosh FIT 下载链接: {str(res)[:160]}")
        # Important: Do NOT attach MyWhoosh Bearer header to pre-signed S3 URL
        with httpx.Client(timeout=60.0, follow_redirects=True) as client:
            fr = client.get(str(signed_url), headers={"User-Agent": self.USER_AGENT})
        if fr.status_code >= 400 or not fr.content:
            raise RuntimeError(f"下载 MyWhoosh FIT 失败 (HTTP {fr.status_code})")
        raw = fr.content
        if raw[:2] == b"\x1f\x8b":
            try:
                raw = gzip.decompress(raw)
            except Exception:
                pass
        return raw


def _parse_mywhoosh_date_str(item: dict[str, Any]) -> str | None:
    for k in ("date", "timestamp", "startTime", "createdAt", "activityDate"):
        v = item.get(k)
        if v is None:
            continue
        if isinstance(v, (int, float)):
            sec = float(v) / 1000.0 if float(v) > 10_000_000_000 else float(v)
            try:
                return datetime.fromtimestamp(sec).strftime("%Y-%m-%d")
            except Exception:
                continue
        s = str(v).strip()
        if s.isdigit():
            sec = float(s) / 1000.0 if float(s) > 10_000_000_000 else float(s)
            try:
                return datetime.fromtimestamp(sec).strftime("%Y-%m-%d")
            except Exception:
                continue
        if len(s) >= 10 and s[4] == "-" and s[7] == "-":
            return s[:10]
    return None


def test_mywhoosh_connection(db: Database) -> dict[str, Any]:
    creds = load_credentials(db, "mywhoosh")
    if not creds:
        return {"ok": False, "error": "尚未保存 MyWhoosh 凭证"}
    try:
        mode = str(creds.get("auth_mode") or "password")
        if mode == "local_dir":
            target = Path(str(creds.get("local_dir") or "").strip()) if creds.get("local_dir") else _detect_local_mywhoosh_dir()
            if not target or not target.exists():
                return {"ok": False, "error": "未找到本机 MyWhoosh .fit 目录，请手动填写路径或改用云端直连模式"}
            fits = list(target.glob("*.fit"))
            _update_sync_state(db, "mywhoosh", "healthy", None)
            return {"ok": True, "auth_mode": "local_dir", "local_dir": str(target), "total_activities": len(fits)}

        client = MyWhooshClient(db, creds)
        rows, total = client.list_activities(max_pages=1)
        _update_sync_state(db, "mywhoosh", "healthy", None)
        return {
            "ok": True,
            "auth_mode": mode,
            "total_activities": total,
            "sample_count": len(rows),
        }
    except Exception as exc:
        _update_sync_state(db, "mywhoosh", "error", str(exc))
        return {"ok": False, "error": str(exc)}


def sync_mywhoosh_activities(
    db: Database,
    oldest: str | None = None,
    newest: str | None = None,
    max_count: int = 200,
) -> dict[str, Any]:
    creds = load_credentials(db, "mywhoosh")
    if not creds:
        raise ValueError("未配置 MyWhoosh 凭证")

    today = date.today()
    oldest_s = oldest or (today - timedelta(days=90)).isoformat()
    newest_s = newest or (today + timedelta(days=1)).isoformat()
    mode = str(creds.get("auth_mode") or "password")

    ingested = 0
    duplicates = 0
    skipped = 0
    errors: list[str] = []

    if mode == "local_dir":
        target = Path(str(creds.get("local_dir") or "").strip()) if creds.get("local_dir") else _detect_local_mywhoosh_dir()
        if not target or not target.exists():
            raise ValueError("未找到本机 MyWhoosh .fit 目录")
        fit_files = sorted(target.glob("*.fit"), key=lambda p: p.stat().st_mtime, reverse=True)[:max_count]
        for fp in fit_files:
            try:
                res = ingest_file(db, fp, original_filename=fp.name)
                if res["status"] == "ingested":
                    ingested += 1
                    with db.connect() as conn:
                        conn.execute(
                            "UPDATE activities SET activity_type = 'virtual_ride', device_name = COALESCE(NULLIF(device_name, ''), 'MyWhoosh') WHERE id = ?",
                            (res["activity_id"],),
                        )
                elif res["status"] == "duplicate":
                    duplicates += 1
                else:
                    skipped += 1
            except Exception as exc:
                errors.append(f"{fp.name}: {exc}")
        return {
            "total_remote": len(fit_files),
            "ingested": ingested,
            "duplicates": duplicates,
            "skipped": skipped,
            "errors": errors[:10],
        }

    client = MyWhooshClient(db, creds)
    remote_rows, total_remote = client.list_activities(max_pages=max(1, min(15, (max_count + 19) // 20)))

    with db.connect() as conn:
        existing_mw_ids = {
            str(r["external_mywhoosh_id"])
            for r in conn.execute(
                "SELECT external_mywhoosh_id FROM activities WHERE external_mywhoosh_id IS NOT NULL AND record_status IN ('active', 'merged')"
            ).fetchall()
        }

    with tempfile.TemporaryDirectory() as tmpdir:
        for item in remote_rows[:max_count]:
            file_id = item.get("activityFileId") or item.get("fileId")
            mw_id = str(item.get("id") or item.get("_id") or file_id or "").strip()
            if not mw_id or not file_id:
                skipped += 1
                continue
            if mw_id in existing_mw_ids:
                duplicates += 1
                continue
            act_date = _parse_mywhoosh_date_str(item)
            if act_date and (act_date < oldest_s or act_date > newest_s):
                skipped += 1
                continue

            try:
                fit_bytes = client.download_fit(file_id)
                safe_name = f"mywhoosh_{mw_id}.fit"
                tmp_path = Path(tmpdir) / safe_name
                tmp_path.write_bytes(fit_bytes)
                res = ingest_file(db, tmp_path, original_filename=safe_name)
                if res["status"] == "ingested":
                    ingested += 1
                    remote_title = str(item.get("name") or item.get("title") or "").strip() or None
                    with db.connect() as conn:
                        conn.execute(
                            """
                            UPDATE activities
                            SET external_mywhoosh_id = ?,
                                activity_type = 'virtual_ride',
                                title = COALESCE(?, title),
                                device_name = COALESCE(NULLIF(device_name, ''), 'MyWhoosh')
                            WHERE id = ?
                            """,
                            (mw_id, remote_title, res["activity_id"]),
                        )
                    existing_mw_ids.add(mw_id)
                elif res["status"] == "duplicate":
                    duplicates += 1
                    if res.get("activity_id"):
                        with db.connect() as conn:
                            conn.execute(
                                "UPDATE activities SET external_mywhoosh_id = COALESCE(external_mywhoosh_id, ?) WHERE id = ?",
                                (mw_id, res["activity_id"]),
                            )
                else:
                    skipped += 1
            except Exception as exc:
                errors.append(f"{mw_id}: {exc}")

    return {
        "total_remote": total_remote or len(remote_rows),
        "ingested": ingested,
        "duplicates": duplicates,
        "skipped": skipped,
        "errors": errors[:10],
    }


# ---------------- Zwift Virtual Cycling Native .fit Client ----------------


def _detect_local_zwift_dir() -> Path | None:
    """Auto-detect local Zwift Activities folder (Documents/Zwift/Activities)."""
    for base in (Path.home() / "Documents", Path.home() / "OneDrive" / "Documents"):
        cand = base / "Zwift" / "Activities"
        if cand.exists():
            return cand
    return None


class ZwiftClient:
    """Zwift Mobile API direct .fit sync client (adapted from jsmits/zwift-client).

    Auth:
      - POST https://secure.zwift.com/auth/realms/zwift/protocol/openid-connect/token
        (fallback: https://secure.zwift.com/auth/realms/zwift/tokens/access/codes)
      - client_id = Zwift_Mobile_Link
    Activities & FIT:
      - GET  https://us-or-rly101.zwift.com/api/profiles/me
      - GET  https://us-or-rly101.zwift.com/api/profiles/{player_id}/activities?start=0&limit=30
      - GET  https://{fitFileBucket}.s3.amazonaws.com/{fitFileKey}
    """

    TOKEN_URLS = (
        "https://secure.zwift.com/auth/realms/zwift/protocol/openid-connect/token",
        "https://secure.zwift.com/auth/realms/zwift/tokens/access/codes",
    )
    API_BASE = "https://us-or-rly101.zwift.com"
    USER_AGENT = "Zwift/115 CFNetwork/758.0.2 Darwin/15.0.0"

    def __init__(self, db: Database, creds: dict[str, Any]) -> None:
        self.db = db
        self.creds = dict(creds)
        self.username = str(creds.get("username") or "").strip()
        self.password = str(creds.get("password") or "")
        self.access_token = str(creds.get("cached_access_token") or "").strip()
        self.refresh_token = str(creds.get("cached_refresh_token") or "").strip()
        self.token_expires_at = float(creds.get("token_expires_at") or 0)
        self.player_id = str(creds.get("player_id") or "").strip()

    def authenticate(self, force_refresh: bool = False) -> str:
        now = time.time()
        if not force_refresh and self.access_token and now < self.token_expires_at - 30:
            return self.access_token

        if not self.username or not self.password:
            raise ValueError("未填写 Zwift 登录邮箱或密码")

        payload: dict[str, str]
        if not force_refresh and self.refresh_token:
            payload = {
                "client_id": "Zwift_Mobile_Link",
                "grant_type": "refresh_token",
                "refresh_token": self.refresh_token,
            }
        else:
            payload = {
                "client_id": "Zwift_Mobile_Link",
                "grant_type": "password",
                "username": self.username,
                "password": self.password,
            }

        last_err = ""
        data: dict[str, Any] | None = None
        with httpx.Client(timeout=25.0, follow_redirects=True) as client:
            for url in self.TOKEN_URLS:
                r = client.post(
                    url,
                    data=payload,
                    headers={"User-Agent": self.USER_AGENT},
                )
                if r.status_code == 200:
                    data = r.json()
                    break
                if r.status_code in (400, 401) and payload.get("grant_type") == "refresh_token":
                    # Retry with password if refresh token expired
                    payload = {
                        "client_id": "Zwift_Mobile_Link",
                        "grant_type": "password",
                        "username": self.username,
                        "password": self.password,
                    }
                    r2 = client.post(url, data=payload, headers={"User-Agent": self.USER_AGENT})
                    if r2.status_code == 200:
                        data = r2.json()
                        break
                    last_err = f"HTTP {r2.status_code}: {r2.text[:200]}"
                else:
                    last_err = f"HTTP {r.status_code}: {r.text[:200]}"

        if not data or not data.get("access_token"):
            raise ValueError(f"Zwift 登录失败，请检查邮箱密码（{last_err}）")

        self.access_token = str(data["access_token"])
        self.refresh_token = str(data.get("refresh_token") or self.refresh_token or "")
        expires_in = int(data.get("expires_in") or 3600)
        self.token_expires_at = now + max(60, expires_in - 30)

        self.creds["cached_access_token"] = self.access_token
        self.creds["cached_refresh_token"] = self.refresh_token
        self.creds["token_expires_at"] = self.token_expires_at
        save_credentials(self.db, "zwift", self.creds)
        return self.access_token

    def _get_json(self, path: str, retry_auth: bool = True) -> Any:
        token = self.authenticate(force_refresh=False)
        headers = {
            "Accept": "application/json",
            "Authorization": f"Bearer {token}",
            "User-Agent": self.USER_AGENT,
        }
        with httpx.Client(timeout=30.0, follow_redirects=True) as client:
            r = client.get(f"{self.API_BASE}{path}", headers=headers)
            if r.status_code == 401 and retry_auth:
                token = self.authenticate(force_refresh=True)
                headers["Authorization"] = f"Bearer {token}"
                r = client.get(f"{self.API_BASE}{path}", headers=headers)
        if r.status_code >= 400:
            raise RuntimeError(f"Zwift API 请求失败 (HTTP {r.status_code}): {r.text[:200]}")
        return r.json()

    def get_profile(self) -> dict[str, Any]:
        prof = self._get_json("/api/profiles/me")
        if isinstance(prof, dict) and prof.get("id"):
            self.player_id = str(prof["id"])
            self.creds["player_id"] = self.player_id
            save_credentials(self.db, "zwift", self.creds)
        return prof if isinstance(prof, dict) else {}

    def ensure_player_id(self) -> str:
        if not self.player_id:
            self.get_profile()
        if not self.player_id:
            raise RuntimeError("未能获取 Zwift 账号 Player ID")
        return self.player_id

    def list_activities(self, max_count: int = 100) -> list[dict[str, Any]]:
        pid = self.ensure_player_id()
        rows: list[dict[str, Any]] = []
        page_size = 30
        start = 0
        while len(rows) < max_count:
            batch = self._get_json(f"/api/profiles/{pid}/activities?start={start}&limit={page_size}")
            if not isinstance(batch, list) or not batch:
                break
            rows.extend(batch)
            if len(batch) < page_size:
                break
            start += page_size
        return rows[:max_count]

    def get_activity_detail(self, activity_id: str) -> dict[str, Any]:
        pid = self.ensure_player_id()
        data = self._get_json(f"/api/profiles/{pid}/activities/{activity_id}")
        return data if isinstance(data, dict) else {}

    def download_fit(self, bucket: str, key: str) -> bytes:
        url = f"https://{bucket}.s3.amazonaws.com/{key.lstrip('/')}"
        with httpx.Client(timeout=60.0, follow_redirects=True) as client:
            r = client.get(url, headers={"User-Agent": self.USER_AGENT})
        if r.status_code >= 400 or not r.content:
            raise RuntimeError(f"下载 Zwift FIT 失败 (HTTP {r.status_code})")
        raw = r.content
        if raw[:2] == b"\x1f\x8b":
            try:
                raw = gzip.decompress(raw)
            except Exception:
                pass
        return raw


def test_zwift_connection(db: Database) -> dict[str, Any]:
    creds = load_credentials(db, "zwift")
    if not creds:
        return {"ok": False, "error": "尚未保存 Zwift 凭证"}
    try:
        mode = str(creds.get("auth_mode") or "password")
        if mode == "local_dir":
            target = Path(str(creds.get("local_dir") or "").strip()) if creds.get("local_dir") else _detect_local_zwift_dir()
            if not target or not target.exists():
                return {"ok": False, "error": "未找到本机 Documents/Zwift/Activities 目录，请手动填写路径或改用账号直连"}
            fits = [p for p in target.glob("*.fit") if "inprogress" not in p.name.lower()]
            _update_sync_state(db, "zwift", "healthy", None)
            return {"ok": True, "auth_mode": "local_dir", "local_dir": str(target), "total_activities": len(fits)}

        client = ZwiftClient(db, creds)
        prof = client.get_profile()
        acts = client.list_activities(max_count=5)
        name = " ".join(x for x in (prof.get("firstName"), prof.get("lastName")) if x).strip() or str(prof.get("id") or "")
        _update_sync_state(db, "zwift", "healthy", None)
        return {
            "ok": True,
            "auth_mode": "password",
            "athlete_name": name,
            "player_id": str(prof.get("id") or ""),
            "sample_count": len(acts),
        }
    except Exception as exc:
        _update_sync_state(db, "zwift", "error", str(exc))
        return {"ok": False, "error": str(exc)}


def sync_zwift_activities(
    db: Database,
    oldest: str | None = None,
    newest: str | None = None,
    max_count: int = 200,
) -> dict[str, Any]:
    creds = load_credentials(db, "zwift")
    if not creds:
        raise ValueError("未配置 Zwift 凭证")

    today = date.today()
    oldest_s = oldest or (today - timedelta(days=90)).isoformat()
    newest_s = newest or (today + timedelta(days=1)).isoformat()
    mode = str(creds.get("auth_mode") or "password")

    ingested = 0
    duplicates = 0
    skipped = 0
    errors: list[str] = []

    if mode == "local_dir":
        target = Path(str(creds.get("local_dir") or "").strip()) if creds.get("local_dir") else _detect_local_zwift_dir()
        if not target or not target.exists():
            raise ValueError("未找到本机 Zwift Activities .fit 目录")
        fit_files = sorted(
            [p for p in target.glob("*.fit") if "inprogress" not in p.name.lower()],
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )[:max_count]
        for fp in fit_files:
            try:
                res = ingest_file(db, fp, original_filename=fp.name)
                if res["status"] == "ingested":
                    ingested += 1
                    with db.connect() as conn:
                        conn.execute(
                            "UPDATE activities SET activity_type = 'virtual_ride', device_name = COALESCE(NULLIF(device_name, ''), 'Zwift') WHERE id = ?",
                            (res["activity_id"],),
                        )
                elif res["status"] == "duplicate":
                    duplicates += 1
                else:
                    skipped += 1
            except Exception as exc:
                errors.append(f"{fp.name}: {exc}")
        return {
            "total_remote": len(fit_files),
            "ingested": ingested,
            "duplicates": duplicates,
            "skipped": skipped,
            "errors": errors[:10],
        }

    client = ZwiftClient(db, creds)
    remote_rows = client.list_activities(max_count=max_count)

    with db.connect() as conn:
        existing_zw_ids = {
            str(r["external_zwift_id"])
            for r in conn.execute(
                "SELECT external_zwift_id FROM activities WHERE external_zwift_id IS NOT NULL AND record_status IN ('active', 'merged')"
            ).fetchall()
        }

    with tempfile.TemporaryDirectory() as tmpdir:
        for item in remote_rows[:max_count]:
            zw_id = str(item.get("id_str") or item.get("id") or "").strip()
            if not zw_id:
                skipped += 1
                continue
            if zw_id in existing_zw_ids:
                duplicates += 1
                continue

            start_raw = str(item.get("startDate") or "")
            act_date = start_raw[:10] if len(start_raw) >= 10 and start_raw[4] == "-" else None
            if act_date and (act_date < oldest_s or act_date > newest_s):
                skipped += 1
                continue

            try:
                bucket = item.get("fitFileBucket")
                key = item.get("fitFileKey")
                if not bucket or not key:
                    detail = client.get_activity_detail(zw_id)
                    bucket = detail.get("fitFileBucket")
                    key = detail.get("fitFileKey")
                if not bucket or not key:
                    skipped += 1
                    continue

                fit_bytes = client.download_fit(str(bucket), str(key))
                safe_name = f"zwift_{zw_id}.fit"
                tmp_path = Path(tmpdir) / safe_name
                tmp_path.write_bytes(fit_bytes)
                res = ingest_file(db, tmp_path, original_filename=safe_name)
                if res["status"] == "ingested":
                    ingested += 1
                    remote_title = str(item.get("name") or "").strip() or None
                    with db.connect() as conn:
                        conn.execute(
                            """
                            UPDATE activities
                            SET external_zwift_id = ?,
                                activity_type = 'virtual_ride',
                                title = COALESCE(?, title),
                                device_name = COALESCE(NULLIF(device_name, ''), 'Zwift')
                            WHERE id = ?
                            """,
                            (zw_id, remote_title, res["activity_id"]),
                        )
                    existing_zw_ids.add(zw_id)
                elif res["status"] == "duplicate":
                    duplicates += 1
                    if res.get("activity_id"):
                        with db.connect() as conn:
                            conn.execute(
                                "UPDATE activities SET external_zwift_id = COALESCE(external_zwift_id, ?) WHERE id = ?",
                                (zw_id, res["activity_id"]),
                            )
                else:
                    skipped += 1
            except Exception as exc:
                errors.append(f"{zw_id}: {exc}")

    return {
        "total_remote": len(remote_rows),
        "ingested": ingested,
        "duplicates": duplicates,
        "skipped": skipped,
        "errors": errors[:10],
    }
