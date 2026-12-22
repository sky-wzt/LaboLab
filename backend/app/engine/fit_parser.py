"""Parsers for .fit (via fitdecode) and .gpx (XML) files into normalized 1Hz DataFrames."""
from __future__ import annotations

import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import fitdecode
import numpy as np
import pandas as pd

from app.engine.geo_coords import haversine_m

SEMICIRCLES_TO_DEG = 180.0 / (2**31)


def _safe_float(val: Any) -> float:
    if val is None:
        return np.nan
    try:
        return float(val)
    except (TypeError, ValueError):
        return np.nan


CYCLING_SUBTYPES = {
    "road_cycling",
    "mountain_biking",
    "gravel_cycling",
    "indoor_trainer",
    "virtual_ride",
    "tt_triathlon",
    "commute_cycling",
    "ebike_ride",
    "outdoor_cycling",
}

VIRTUAL_PLATFORMS = (
    "zwift",
    "mywhoosh",
    "rouvy",
    "onelap",
    "顽鹿",
    "bkool",
    "fulgaz",
    "kinomap",
    "tacx training",
    "trainerroad",
    "indievelo",
    "trainingpeaks virtual",
    "virtualride",
    "virtual_ride",
    "virtual ride",
)


def classify_activity_type(
    raw_sport: str | None = None,
    sub_sport: str | None = None,
    sport_name: str | None = None,
    title: str | None = None,
    device_name: str | None = None,
    has_gps: bool = True,
    is_trainer: bool = False,
    is_commute: bool = False,
) -> tuple[str, str]:
    """Classify an activity into (sport_type, activity_type) with fine-grained cycling subtypes."""
    sp = (raw_sport or "").strip().lower()
    sub = (sub_sport or "").strip().lower()
    sp_name = (sport_name or "").strip().lower()
    ttl = (title or "").strip().lower()
    dev = (device_name or "").strip().lower()
    combined = f"{sp} {sub} {sp_name} {ttl}"
    combined_with_dev = f"{combined} {dev}"

    # 1. Non-cycling primary sports
    if "run" in sp or sp in ("running", "trail_running", "treadmill"):
        return "running", "running"
    if "swim" in sp:
        return "swimming", "swimming"
    if "hike" in sp or "hiking" in sp or "mountaineer" in sp:
        return "hiking", "hiking"
    if "walk" in sp:
        return "walking", "walking"
    if any(k in sp for k in ("strength", "weight", "fitness_equipment", "yoga", "pilates", "workout")):
        # Note: some indoor trainers log sport=training/fitness_equipment with sub_sport=indoor_cycling
        if not any(k in sub or k in sp_name for k in ("cycl", "bik", "spin", "ride", "骑行", "台")):
            return "strength", "strength"

    is_cycling = (
        sp == ""
        or any(k in sp for k in ("cycl", "bik", "ride", "velomobile", "handcycle", "mtb", "gravel"))
        or any(k in sub for k in ("cycl", "bik", "spin", "road", "mountain", "gravel", "commut", "time_trial"))
        or any(k in sp_name for k in ("cycl", "bik", "ride", "road", "mtb", "gravel", "骑行", "公路", "山地", "骑行台"))
        or is_trainer
    )
    if not is_cycling:
        return "other", "other"

    # 2. Fine-grained cycling subtype classification (ordered by specificity)
    # 2a. E-Bike
    if any(k in combined for k in ("e_bike", "ebike", "e-bike", "emountain", "电助力", "助力车")):
        return "cycling", "ebike_ride"

    # 2b. Virtual Ride (Zwift / OneLap / Rouvy / MyWhoosh / VirtualRide)
    if any(k in combined_with_dev for k in VIRTUAL_PLATFORMS) or (
        "virtual" in sp or "virtual" in sub or "虚拟骑行" in ttl
    ):
        return "cycling", "virtual_ride"

    # 2c. Indoor Trainer
    if (
        is_trainer
        or not has_gps
        or any(
            k in combined
            for k in (
                "indoor_cycling",
                "indoor_trainer",
                "indoor_ride",
                "indoor",
                "spin",
                "trainer",
                "骑行台",
                "室内骑行",
                "室内训练",
                "滚筒",
                "erg",
            )
        )
    ):
        return "cycling", "indoor_trainer"

    # 2d. Time Trial / Triathlon
    if any(k in combined for k in ("time_trial", "triathlon", "tt_bike", "计时赛", "个人计时", "铁三", "铁人三项")) or (
        sub == "tt"
    ):
        return "cycling", "tt_triathlon"

    # 2e. Mountain Biking (MTB)
    if any(
        k in combined
        for k in (
            "mountain",
            "mtb",
            "downhill",
            "enduro",
            "xc_biking",
            "trail",
            "山地",
            "越野骑行",
            "林道",
            "速降",
        )
    ):
        return "cycling", "mountain_biking"

    # 2f. Gravel / Cyclocross
    if any(
        k in combined
        for k in ("gravel", "cyclocross", "unpaved", "砾石", "瓜车", "公路越野")
    ):
        return "cycling", "gravel_cycling"

    # 2g. Commute
    if is_commute or any(k in combined for k in ("commut", "通勤", "上班骑", "下班骑")):
        return "cycling", "commute_cycling"

    # 2h. Road Cycling (explicit road/street/generic outdoor cycling)
    if any(k in combined for k in ("road", "street", "tarmac", "公路", "平路", "拉爆", "团练")):
        return "cycling", "road_cycling"

    # Default outdoor cycling -> road_cycling when FIT explicitly says cycling/generic with GPS,
    # or outdoor_cycling as neutral fallback
    if sub in ("generic", "") and sp in ("cycling", "ride", ""):
        return "cycling", "road_cycling"
    return "cycling", "outdoor_cycling"


def _normalize_sport(raw_sport: str | None, has_gps: bool) -> tuple[str, str]:
    return classify_activity_type(raw_sport=raw_sport, has_gps=has_gps)


def _resample_to_1hz(df: pd.DataFrame) -> pd.DataFrame:
    if df.empty:
        return df
    df = df.sort_values("timestamp").drop_duplicates(subset=["timestamp"], keep="last").reset_index(drop=True)
    t0 = int(df["timestamp"].iloc[0])
    t1 = int(df["timestamp"].iloc[-1])
    if t1 <= t0:
        df["elapsed_sec"] = 0
        return df

    # Cap pathological gaps > 12h
    if t1 - t0 > 43200:
        t1 = t0 + 43200
        df = df[df["timestamp"] <= t1]

    full_ts = np.arange(t0, t1 + 1, dtype=np.int64)
    reindexed = df.set_index("timestamp").reindex(full_ts)
    reindexed.index.name = "timestamp"
    reindexed = reindexed.reset_index()
    reindexed["elapsed_sec"] = (reindexed["timestamp"] - t0).astype(np.int32)

    # Interpolate short gaps up to 5 seconds for continuous signals
    for col in ("lat", "lng", "altitude", "distance", "speed", "heart_rate", "temperature"):
        if col in reindexed.columns:
            reindexed[col] = reindexed[col].interpolate(method="linear", limit=5)

    # Recompute cumulative distance from GPS if missing
    if reindexed["distance"].isna().all() and not reindexed["lat"].isna().all():
        lats = reindexed["lat"].to_numpy(dtype=np.float64)
        lngs = reindexed["lng"].to_numpy(dtype=np.float64)
        dists = np.zeros(len(reindexed), dtype=np.float64)
        for i in range(1, len(reindexed)):
            if not (np.isnan(lats[i - 1]) or np.isnan(lats[i]) or np.isnan(lngs[i - 1]) or np.isnan(lngs[i])):
                d = haversine_m(lats[i - 1], lngs[i - 1], lats[i], lngs[i])
                dists[i] = dists[i - 1] + (d if d < 100.0 else 0.0)
            else:
                dists[i] = dists[i - 1]
        reindexed["distance"] = dists

    # Fill speed from distance delta if missing
    if reindexed["speed"].isna().all() and not reindexed["distance"].isna().all():
        dd = reindexed["distance"].diff().fillna(0.0).clip(lower=0.0, upper=35.0)
        reindexed["speed"] = dd

    reindexed["distance"] = reindexed["distance"].ffill().fillna(0.0)
    return reindexed


def extract_fit_sport_meta(file_path: Path) -> dict[str, str]:
    """Quickly read sport / sub_sport / sport.name / device_name from a FIT file without loading all records."""
    device_name = ""
    raw_sport = ""
    sub_sport = ""
    sport_name = ""
    with fitdecode.FitReader(str(file_path)) as fit:
        for frame in fit:
            if not isinstance(frame, fitdecode.FitDataMessage):
                continue
            if frame.name == "file_id" and not device_name:
                man = frame.get_value("manufacturer", fallback=None)
                prod = frame.get_value("product_name", fallback=None) or frame.get_value("garmin_product", fallback=None)
                parts = [str(x) for x in (man, prod) if x]
                if parts:
                    device_name = " ".join(parts)
            elif frame.name == "device_info" and not device_name:
                man = frame.get_value("manufacturer", fallback=None)
                prod = frame.get_value("product_name", fallback=None)
                parts = [str(x) for x in (man, prod) if x]
                if parts:
                    device_name = " ".join(parts)
            elif frame.name == "sport":
                sn = str(frame.get_value("name", fallback="") or "").strip()
                if sn:
                    sport_name = sn
                if not raw_sport:
                    raw_sport = str(frame.get_value("sport", fallback="") or "")
                if not sub_sport:
                    sub_sport = str(frame.get_value("sub_sport", fallback="") or "")
            elif frame.name == "session":
                sp_val = str(frame.get_value("sport", fallback="") or "")
                sub_val = str(frame.get_value("sub_sport", fallback="") or "")
                if sp_val:
                    raw_sport = sp_val
                if sub_val:
                    sub_sport = sub_val
    return {
        "device_name": device_name,
        "raw_sport": raw_sport,
        "sub_sport": sub_sport,
        "sport_name": sport_name,
    }


def parse_fit_file(file_path: Path) -> tuple[pd.DataFrame, dict[str, Any]]:
    records: list[dict[str, Any]] = []
    device_name: str | None = None
    raw_sport: str | None = None
    sub_sport: str | None = None
    sport_name: str | None = None

    with fitdecode.FitReader(str(file_path)) as fit:
        for frame in fit:
            if not isinstance(frame, fitdecode.FitDataMessage):
                continue
            if frame.name == "file_id":
                man = frame.get_value("manufacturer", fallback=None)
                prod = frame.get_value("product_name", fallback=None) or frame.get_value("garmin_product", fallback=None)
                parts = [str(x) for x in (man, prod) if x]
                if parts:
                    device_name = " ".join(parts)
            elif frame.name == "device_info" and not device_name:
                man = frame.get_value("manufacturer", fallback=None)
                prod = frame.get_value("product_name", fallback=None)
                parts = [str(x) for x in (man, prod) if x]
                if parts:
                    device_name = " ".join(parts)
            elif frame.name == "sport":
                sn = str(frame.get_value("name", fallback="") or "").strip()
                if sn:
                    sport_name = sn
                if not raw_sport:
                    raw_sport = str(frame.get_value("sport", fallback="") or "")
                if not sub_sport:
                    sub_sport = str(frame.get_value("sub_sport", fallback="") or "")
            elif frame.name == "session":
                raw_sport = str(frame.get_value("sport", fallback="") or "") or raw_sport
                sub_sport = str(frame.get_value("sub_sport", fallback="") or "") or sub_sport
            elif frame.name == "record":
                ts = frame.get_value("timestamp", fallback=None)
                if ts is None:
                    continue
                if isinstance(ts, datetime):
                    ts_sec = int(ts.replace(tzinfo=timezone.utc).timestamp()) if ts.tzinfo is None else int(ts.timestamp())
                else:
                    continue

                lat_raw = frame.get_value("position_lat", fallback=None)
                lng_raw = frame.get_value("position_long", fallback=None)
                lat = _safe_float(lat_raw) * SEMICIRCLES_TO_DEG if lat_raw is not None else np.nan
                lng = _safe_float(lng_raw) * SEMICIRCLES_TO_DEG if lng_raw is not None else np.nan

                alt = frame.get_value("enhanced_altitude", fallback=None)
                if alt is None:
                    alt = frame.get_value("altitude", fallback=None)
                spd = frame.get_value("enhanced_speed", fallback=None)
                if spd is None:
                    spd = frame.get_value("speed", fallback=None)

                lr_raw = frame.get_value("left_right_balance", fallback=None)
                lr_val = np.nan
                if isinstance(lr_raw, (int, float)):
                    lr_val = float(int(lr_raw) & 0x7F)

                records.append(
                    {
                        "timestamp": ts_sec,
                        "lat": lat,
                        "lng": lng,
                        "altitude": _safe_float(alt),
                        "distance": _safe_float(frame.get_value("distance", fallback=None)),
                        "speed": _safe_float(spd),
                        "power": _safe_float(frame.get_value("power", fallback=None)),
                        "heart_rate": _safe_float(frame.get_value("heart_rate", fallback=None)),
                        "cadence": _safe_float(frame.get_value("cadence", fallback=None)),
                        "lr_balance": lr_val,
                        "temperature": _safe_float(frame.get_value("temperature", fallback=None)),
                    }
                )

    df = pd.DataFrame(records)
    if df.empty:
        raise ValueError("FIT 文件中未找到有效的采样点 (record)")

    df = _resample_to_1hz(df)
    has_gps = not (df["lat"].isna().all() or df["lng"].isna().all())
    sport_type, activity_type = classify_activity_type(
        raw_sport=raw_sport,
        sub_sport=sub_sport,
        sport_name=sport_name,
        device_name=device_name,
        has_gps=has_gps,
    )

    start_dt = datetime.fromtimestamp(int(df["timestamp"].iloc[0]), tz=timezone.utc).replace(tzinfo=None)
    return df, {
        "device_name": device_name or "Unknown Device",
        "sport_type": sport_type,
        "activity_type": activity_type,
        "start_time": start_dt,
    }


def parse_gpx_file(file_path: Path) -> tuple[pd.DataFrame, dict[str, Any]]:
    tree = ET.parse(str(file_path))
    root = tree.getroot()
    creator = root.attrib.get("creator", "GPX Device")

    def _strip(tag: str) -> str:
        return tag.split("}", 1)[-1]

    records: list[dict[str, Any]] = []
    title_from_gpx: str | None = None
    gpx_type: str | None = None

    for elem in root.iter():
        tag = _strip(elem.tag)
        if tag == "name" and title_from_gpx is None and elem.text:
            title_from_gpx = elem.text.strip()
        elif tag == "type" and gpx_type is None and elem.text:
            gpx_type = elem.text.strip()
        if tag != "trkpt":
            continue
        lat = float(elem.attrib["lat"]) if "lat" in elem.attrib else np.nan
        lng = float(elem.attrib["lon"]) if "lon" in elem.attrib else np.nan
        alt = np.nan
        ts_sec: int | None = None
        power = np.nan
        hr = np.nan
        cad = np.nan
        temp = np.nan

        for child in elem.iter():
            ctag = _strip(child.tag).lower()
            if not child.text:
                continue
            txt = child.text.strip()
            if ctag == "ele":
                alt = float(txt)
            elif ctag == "time":
                try:
                    dt = datetime.fromisoformat(txt.replace("Z", "+00:00"))
                    ts_sec = int(dt.timestamp())
                except ValueError:
                    pass
            elif ctag in ("power", "watts"):
                power = float(txt)
            elif ctag in ("hr", "heartrate"):
                hr = float(txt)
            elif ctag in ("cad", "cadence"):
                cad = float(txt)
            elif ctag in ("atemp", "temp"):
                temp = float(txt)

        if ts_sec is None:
            ts_sec = (records[-1]["timestamp"] + 1) if records else int(datetime.now(timezone.utc).timestamp())

        records.append(
            {
                "timestamp": ts_sec,
                "lat": lat,
                "lng": lng,
                "altitude": alt,
                "distance": np.nan,
                "speed": np.nan,
                "power": power,
                "heart_rate": hr,
                "cadence": cad,
                "lr_balance": np.nan,
                "temperature": temp,
            }
        )

    df = pd.DataFrame(records)
    if df.empty:
        raise ValueError("GPX 文件中未找到有效的轨迹点 (trkpt)")

    df = _resample_to_1hz(df)
    has_gps = not (df["lat"].isna().all() or df["lng"].isna().all())
    sport_type, activity_type = classify_activity_type(
        raw_sport=gpx_type or "cycling",
        title=title_from_gpx,
        device_name=creator,
        has_gps=has_gps,
    )
    start_dt = datetime.fromtimestamp(int(df["timestamp"].iloc[0]), tz=timezone.utc).replace(tzinfo=None)
    return df, {
        "device_name": creator,
        "sport_type": sport_type,
        "activity_type": activity_type,
        "start_time": start_dt,
        "title": title_from_gpx,
    }


def parse_activity_file(file_path: Path) -> tuple[pd.DataFrame, dict[str, Any]]:
    ext = file_path.suffix.lower()
    if ext == ".fit":
        return parse_fit_file(file_path)
    if ext == ".gpx":
        return parse_gpx_file(file_path)
    raise ValueError(f"暂不支持的文件格式: {ext}（目前支持 .fit / .gpx）")
