from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import date
from pathlib import Path
from typing import Iterator

from app.config import DataPaths

SCHEMA_SQL = """
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS physiological_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    effective_date DATE NOT NULL UNIQUE,
    weight_kg REAL NOT NULL,
    ftp_w REAL NOT NULL,
    cp_w REAL,
    w_prime_j REAL DEFAULT 20000,
    max_hr INTEGER,
    lthr INTEGER,
    rhr INTEGER,
    power_zones_json TEXT,
    hr_zones_json TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS system_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS bikes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    bike_type TEXT NOT NULL DEFAULT 'road',
    weight_kg REAL DEFAULT 7.5,
    is_default BOOLEAN DEFAULT 0,
    is_retired BOOLEAN DEFAULT 0,
    initial_distance_m REAL DEFAULT 0,
    initial_moving_sec INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS bike_components (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bike_id INTEGER NOT NULL REFERENCES bikes(id) ON DELETE CASCADE,
    slot_name TEXT NOT NULL,
    brand_model TEXT,
    track_mode TEXT NOT NULL DEFAULT 'distance',
    threshold_value REAL NOT NULL,
    initial_offset REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active',
    installed_date DATE NOT NULL,
    retired_date DATE,
    notes TEXT
);
CREATE INDEX IF NOT EXISTS idx_components_bike_status ON bike_components(bike_id, status);

CREATE TABLE IF NOT EXISTS routes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    distance_m REAL NOT NULL,
    elevation_gain_m REAL NOT NULL,
    start_lat REAL NOT NULL,
    start_lng REAL NOT NULL,
    reference_geojson TEXT NOT NULL,
    ride_count INTEGER DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS climb_segments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    distance_m REAL NOT NULL,
    elevation_gain_m REAL NOT NULL,
    avg_grade_pct REAL NOT NULL,
    start_lat REAL NOT NULL,
    start_lng REAL NOT NULL,
    end_lat REAL NOT NULL,
    end_lng REAL NOT NULL,
    reference_geojson TEXT,
    attempt_count INTEGER DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS activities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_hash TEXT NOT NULL UNIQUE,
    raw_file_path TEXT NOT NULL,
    parquet_file_path TEXT NOT NULL,
    title TEXT NOT NULL,
    sport_type TEXT NOT NULL DEFAULT 'cycling',
    activity_type TEXT NOT NULL DEFAULT 'outdoor_cycling',
    record_status TEXT NOT NULL DEFAULT 'active',
    device_name TEXT,
    coord_corrected BOOLEAN NOT NULL DEFAULT 0,
    merged_from_json TEXT,
    start_time DATETIME NOT NULL,
    elapsed_time_sec INTEGER NOT NULL,
    moving_time_sec INTEGER NOT NULL,
    distance_m REAL NOT NULL DEFAULT 0,
    elevation_gain_m REAL NOT NULL DEFAULT 0,
    elevation_loss_m REAL NOT NULL DEFAULT 0,
    avg_speed_mps REAL DEFAULT 0,
    max_speed_mps REAL DEFAULT 0,
    avg_power REAL,
    normalized_power REAL,
    max_power REAL,
    intensity_factor REAL,
    tss REAL,
    tss_source TEXT NOT NULL DEFAULT 'none',
    variability_index REAL,
    efficiency_factor REAL,
    aerobic_decoupling_pct REAL,
    avg_hr INTEGER,
    max_hr INTEGER,
    avg_cadence INTEGER,
    calories_kj REAL,
    ftp_snapshot REAL,
    weight_snapshot REAL,
    gear_bike_id INTEGER REFERENCES bikes(id) ON DELETE SET NULL,
    route_cluster_id INTEGER REFERENCES routes(id) ON DELETE SET NULL,
    start_lat REAL,
    start_lng REAL,
    bbox_min_lat REAL,
    bbox_max_lat REAL,
    bbox_min_lng REAL,
    bbox_max_lng REAL,
    simplified_polyline TEXT,
    mmp_json TEXT,
    zones_json TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_activities_start_time ON activities(start_time);
CREATE INDEX IF NOT EXISTS idx_activities_status_sport ON activities(record_status, sport_type);
CREATE INDEX IF NOT EXISTS idx_activities_bike_date ON activities(gear_bike_id, start_time);

CREATE TABLE IF NOT EXISTS ingested_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_hash TEXT NOT NULL UNIQUE,
    original_filename TEXT NOT NULL,
    raw_file_path TEXT NOT NULL,
    activity_id INTEGER REFERENCES activities(id) ON DELETE SET NULL,
    ingest_status TEXT NOT NULL DEFAULT 'active',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS climbs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
    climb_segment_id INTEGER REFERENCES climb_segments(id) ON DELETE SET NULL,
    start_sec INTEGER NOT NULL,
    end_sec INTEGER NOT NULL,
    distance_m REAL NOT NULL,
    elevation_gain_m REAL NOT NULL,
    avg_grade_pct REAL NOT NULL,
    max_grade_pct REAL NOT NULL,
    avg_power REAL,
    w_per_kg REAL,
    vam REAL,
    avg_hr INTEGER,
    start_lat REAL,
    start_lng REAL,
    end_lat REAL,
    end_lng REAL
);
CREATE INDEX IF NOT EXISTS idx_climbs_vam ON climbs(vam DESC);
CREATE INDEX IF NOT EXISTS idx_climbs_segment ON climbs(climb_segment_id);

CREATE TABLE IF NOT EXISTS workouts_library (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    is_builtin BOOLEAN NOT NULL DEFAULT 0,
    dsl_text TEXT,
    steps_json TEXT NOT NULL,
    duration_sec INTEGER NOT NULL,
    estimated_np REAL,
    estimated_if REAL,
    estimated_tss REAL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS calendar_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target_date DATE NOT NULL,
    item_type TEXT NOT NULL,
    end_date DATE,
    title TEXT NOT NULL,
    description TEXT,
    source_workout_id INTEGER REFERENCES workouts_library(id) ON DELETE SET NULL,
    dsl_text TEXT,
    steps_json TEXT,
    planned_duration_sec INTEGER DEFAULT 0,
    planned_np REAL,
    planned_if REAL,
    planned_tss REAL DEFAULT 0,
    ftp_snapshot REAL,
    linked_activity_id INTEGER REFERENCES activities(id) ON DELETE SET NULL,
    race_priority TEXT,
    note_tag TEXT,
    block_color TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_calendar_date ON calendar_items(target_date);
CREATE INDEX IF NOT EXISTS idx_calendar_linked_activity ON calendar_items(linked_activity_id);

CREATE TABLE IF NOT EXISTS dashboard_layouts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_name TEXT NOT NULL UNIQUE,
    is_default BOOLEAN NOT NULL DEFAULT 0,
    layout_json TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS plugin_kv_store (
    plugin_id TEXT NOT NULL,
    key_name TEXT NOT NULL,
    value_json TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (plugin_id, key_name)
);

CREATE TABLE IF NOT EXISTS encrypted_credentials (
    provider TEXT PRIMARY KEY, -- 'garmin' | 'icu'
    encrypted_payload TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS sync_state (
    provider TEXT PRIMARY KEY, -- 'garmin' | 'icu'
    last_synced_at DATETIME,
    status TEXT NOT NULL DEFAULT 'idle', -- 'idle', 'healthy', 'error'
    last_error TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS daily_wellness (
    date DATE PRIMARY KEY,
    sleep_score INTEGER,
    sleep_duration_sec INTEGER,
    sleep_deep_sec INTEGER,
    sleep_rem_sec INTEGER,
    sleep_light_sec INTEGER,
    sleep_awake_sec INTEGER,
    hrv_ms REAL,
    hrv_baseline_low REAL,
    hrv_baseline_high REAL,
    hrv_status TEXT,
    body_battery_high INTEGER,
    body_battery_low INTEGER,
    resting_hr INTEGER,
    stress_avg INTEGER,
    training_readiness INTEGER,
    training_status TEXT,
    vo2_max REAL,
    source TEXT DEFAULT 'garmin',
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
"""

DEFAULT_POWER_ZONES = [55, 75, 90, 105, 120, 150, 999]
DEFAULT_HR_ZONES = [68, 83, 94, 105, 999]

DEFAULT_SETTINGS = {
    "gcj02_whitelist": json.dumps(["行者", "xingzhe", "黑鸟", "blackbird", "keep", "咕咚", "codoon", "悦跑圈"], ensure_ascii=False),
    "device_priority": json.dumps(["Garmin", "Wahoo", "Magene", "iGPSPORT", "Bryton", "Coros", "Apple Watch"]),
    "merge_window_minutes": "10",
    "fit_export_tolerance_pct": "3",
    "fit_export_ramp_mode": "split_steps",
    "pmtiles_path": "",
    "week_start_day": "monday",
    "power_spike_threshold_pct": "30",
    "seasons_json": json.dumps(
        [
            {"name": "2026 Q1", "start": "2026-01-01", "end": "2026-03-31"},
            {"name": "2026 Q2", "start": "2026-04-01", "end": "2026-06-30"},
            {"name": "2026 Q3", "start": "2026-07-01", "end": "2026-09-30"},
            {"name": "2026 Q4", "start": "2026-10-01", "end": "2026-12-31"},
        ],
        ensure_ascii=False,
    ),
}


class Database:
    def __init__(self, paths: DataPaths | None = None) -> None:
        self.paths = paths or DataPaths()
        self.paths.ensure_all()

    @property
    def db_path(self) -> Path:
        return self.paths.db_file

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=30.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def init_schema(self) -> None:
        with self.connect() as conn:
            conn.executescript(SCHEMA_SQL)
            # Idempotent v0.1.1 column migrations on activities
            cols = {r["name"] for r in conn.execute("PRAGMA table_info(activities)").fetchall()}
            if "coord_mode" not in cols:
                conn.execute("ALTER TABLE activities ADD COLUMN coord_mode TEXT NOT NULL DEFAULT 'wgs84'")
            if "external_garmin_id" not in cols:
                conn.execute("ALTER TABLE activities ADD COLUMN external_garmin_id TEXT")
            if "external_icu_id" not in cols:
                conn.execute("ALTER TABLE activities ADD COLUMN external_icu_id TEXT")
            if "external_igp_id" not in cols:
                conn.execute("ALTER TABLE activities ADD COLUMN external_igp_id TEXT")
            if "external_magene_id" not in cols:
                conn.execute("ALTER TABLE activities ADD COLUMN external_magene_id TEXT")
            if "external_mywhoosh_id" not in cols:
                conn.execute("ALTER TABLE activities ADD COLUMN external_mywhoosh_id TEXT")
            if "external_zwift_id" not in cols:
                conn.execute("ALTER TABLE activities ADD COLUMN external_zwift_id TEXT")
            # Idempotent v0.2.0 column migrations on activities
            for col_name, col_def in [
                ("custom_intervals_json", "TEXT"),
                ("ignore_parts_json", "TEXT"),
                ("extended_metrics_json", "TEXT"),
                ("skyline_json", "TEXT"),
            ]:
                if col_name not in cols:
                    conn.execute(f"ALTER TABLE activities ADD COLUMN {col_name} {col_def}")
            # Idempotent v0.2.0 column migrations on physiological_profiles
            pcols = {r["name"] for r in conn.execute("PRAGMA table_info(physiological_profiles)").fetchall()}
            if "indoor_ftp_w" not in pcols:
                conn.execute("ALTER TABLE physiological_profiles ADD COLUMN indoor_ftp_w REAL")
            # Idempotent v0.2.0 column migrations on calendar_items
            ccols = {r["name"] for r in conn.execute("PRAGMA table_info(calendar_items)").fetchall()}
            if "distance_target_km" not in ccols:
                conn.execute("ALTER TABLE calendar_items ADD COLUMN distance_target_km REAL")
            # Idempotent v0.2.0 column migrations on daily_wellness
            wcols = {r["name"] for r in conn.execute("PRAGMA table_info(daily_wellness)").fetchall()}
            for col_name, col_def in [
                ("sleep_deep_sec", "INTEGER"),
                ("sleep_rem_sec", "INTEGER"),
                ("sleep_light_sec", "INTEGER"),
                ("sleep_awake_sec", "INTEGER"),
                ("hrv_baseline_low", "REAL"),
                ("hrv_baseline_high", "REAL"),
                ("training_readiness", "INTEGER"),
                ("training_status", "TEXT"),
                ("weight_kg", "REAL"),
                ("soreness", "INTEGER"),
                ("fatigue", "INTEGER"),
                ("mood", "INTEGER"),
                ("motivation", "INTEGER"),
                ("hydration", "INTEGER"),
                ("notes", "TEXT"),
            ]:
                if col_name not in wcols:
                    conn.execute(f"ALTER TABLE daily_wellness ADD COLUMN {col_name} {col_def}")
            # Ensure default physiological profile exists
            row = conn.execute("SELECT COUNT(*) AS cnt FROM physiological_profiles").fetchone()
            if row["cnt"] == 0:
                conn.execute(
                    """
                    INSERT INTO physiological_profiles
                    (effective_date, weight_kg, ftp_w, cp_w, w_prime_j, max_hr, lthr, rhr, power_zones_json, hr_zones_json)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        "2024-01-01",
                        68.0,
                        250.0,
                        250.0,
                        20000.0,
                        190,
                        172,
                        52,
                        json.dumps(DEFAULT_POWER_ZONES),
                        json.dumps(DEFAULT_HR_ZONES),
                    ),
                )
            # Ensure default settings exist
            for k, v in DEFAULT_SETTINGS.items():
                conn.execute(
                    "INSERT OR IGNORE INTO system_settings (setting_key, setting_value) VALUES (?, ?)",
                    (k, v),
                )
            # Ensure a default bike exists
            bike_cnt = conn.execute("SELECT COUNT(*) AS cnt FROM bikes").fetchone()["cnt"]
            if bike_cnt == 0:
                conn.execute(
                    "INSERT INTO bikes (name, bike_type, weight_kg, is_default) VALUES (?, ?, ?, 1)",
                    ("主力公路车", "road", 7.6),
                )

    def get_effective_profile(self, target_date: str | date | None = None) -> dict:
        d_str = str(target_date)[:10] if target_date else date.today().isoformat()
        with self.connect() as conn:
            row = conn.execute(
                """
                SELECT * FROM physiological_profiles
                WHERE effective_date <= ?
                ORDER BY effective_date DESC
                LIMIT 1
                """,
                (d_str,),
            ).fetchone()
            if row is None:
                row = conn.execute(
                    "SELECT * FROM physiological_profiles ORDER BY effective_date ASC LIMIT 1"
                ).fetchone()
            return dict(row) if row else {
                "weight_kg": 68.0,
                "ftp_w": 250.0,
                "cp_w": 250.0,
                "w_prime_j": 20000.0,
                "max_hr": 190,
                "lthr": 172,
                "rhr": 52,
                "power_zones_json": json.dumps(DEFAULT_POWER_ZONES),
                "hr_zones_json": json.dumps(DEFAULT_HR_ZONES),
            }

    def get_setting(self, key: str, default: str = "") -> str:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT setting_value FROM system_settings WHERE setting_key = ?", (key,)
            ).fetchone()
            return row["setting_value"] if row else default
