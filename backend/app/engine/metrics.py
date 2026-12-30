"""Cycling exercise physiology algorithms:
- Normalized Power (NP), IF, Power TSS, hrTSS (LTHR-based), VI, EF, Pa:Hr
- W' Balance (Skiba 2015 differential model, 1Hz)
- Mean Maximal Power (MMP) across standard durations
- Power 7-zone & HR 5-zone distributions
- Automatic climb detection
- LTTB downsampling for 60fps chart rendering
"""
from __future__ import annotations

import json
import math
from typing import Any

import numpy as np
import pandas as pd

MMP_DURATIONS = [1, 5, 10, 15, 30, 60, 120, 180, 300, 480, 600, 900, 1200, 1800, 2700, 3600, 5400, 7200]


def estimate_eftp_morton(
    mmp: dict[str, float],
    min_duration_sec: int = 180,
    ftp_fallback: float = 250.0,
    source_window: str = "90d",
) -> dict[str, Any]:
    """Intervals.icu-inspired multi-duration Morton 3-Parameter CP / eFTP estimator.

    Uses the Morton 3-parameter hyperbolic model:
        P(t) = CP + W' / (t + k),  where k = W' / (Pmax - CP)

    To avoid low-intensity endurance rides dragging down least-squares fits, we:
    1. Evaluate every measured MMP point with duration t >= min_duration_sec (and <= 3600s)
       using the calibrated Morton single-effort inverse factor:
           P(t) / eFTP = 1 + tau_w / (t + k_ref)
       with tau_w = 64s, k_ref = 15s (matches classic 20m * 0.95, 8m * 0.89, 5m * 0.83, 3m * 0.75).
       For t >= 3600s, measured 1h power is also accepted directly as an eFTP floor.
    2. Select the maximum implied eFTP across all eligible durations (envelope principle,
       same as Intervals.icu eFTP detection) and record which duration/power triggered it.
    3. Estimate rider-specific W' (J) and Pmax (W) from short-to-medium maximal points
       (1s-300s) above the estimated CP so the full Morton 3-parameter model curve can be
       plotted alongside the measured MMP curve.
    """
    min_d = max(60, min(3600, int(min_duration_sec)))
    # Parse numeric (duration_sec, watts) pairs
    pts: list[tuple[int, float]] = []
    for k_str, val in (mmp or {}).items():
        try:
            d = int(k_str)
            w = float(val)
            if d > 0 and w > 0:
                pts.append((d, w))
        except Exception:
            continue
    pts.sort(key=lambda x: x[0])

    # Eligible points for eFTP detection: t >= min_d and t <= 3600 (or longest available if all > 3600)
    eligible = [(d, w) for d, w in pts if min_d <= d <= 3600]
    if not eligible:
        # Fallback to any point >= min_d (e.g. 5400s/7200s) or longest point >= 60s
        eligible = [(d, w) for d, w in pts if d >= min_d] or [(d, w) for d, w in pts if d >= 60]

    tau_w = 64.0
    k_ref = 15.0

    if not eligible:
        eftp_val = round(float(ftp_fallback), 1)
        return {
            "eftp": eftp_val,
            "cp": eftp_val,
            "w_prime_j": 18000.0,
            "pmax": round(eftp_val * 3.5, 1),
            "min_duration_sec": min_d,
            "source_duration_sec": None,
            "source_power_w": None,
            "source_window": "fallback",
            "candidates": [],
            "model_curve": {},
        }

    candidates: list[dict[str, Any]] = []
    best_eftp = 0.0
    best_dur = eligible[0][0]
    best_pow = eligible[0][1]

    for d, w in eligible:
        factor = 1.0 + tau_w / (float(d) + k_ref)
        implied = w / factor
        if d >= 3600:
            # Sustained >= 1h effort is a direct physiological floor for FTP
            implied = max(implied, w)
        implied_r = round(implied, 1)
        candidates.append({"duration_sec": d, "power_w": round(w, 1), "implied_eftp": implied_r})
        if implied > best_eftp:
            best_eftp = implied
            best_dur = d
            best_pow = w

    cp = round(best_eftp, 1)

    # Estimate Pmax from 1s / 5s peak (fallback to 3.5 * CP)
    p1 = next((w for d, w in pts if d == 1), 0.0)
    p5 = next((w for d, w in pts if d == 5), 0.0)
    pmax = max(p1, p5 * 1.12, cp * 2.2)
    pmax = round(pmax, 1)

    # Estimate W' from short-to-medium maximal points (30s..300s) using Morton 3-P upper envelope:
    # P(t) = CP + W' / (t + W' / (Pmax - CP))  =>  W' = (P(t) - CP) * t / (1 - (P(t) - CP) / (Pmax - CP))
    w_prime_estimates: list[float] = []
    denom_pmax = max(50.0, pmax - cp)
    for d, w in pts:
        if 30 <= d <= 300 and w > cp + 5.0:
            dp = w - cp
            ratio = dp / denom_pmax
            if ratio < 0.88:
                wp = (dp * float(d)) / (1.0 - ratio)
                if 6000.0 <= wp <= 45000.0:
                    w_prime_estimates.append(wp)

    if w_prime_estimates:
        # Use 80th percentile / max-leaning envelope so sub-maximal points don't collapse W'
        w_prime_estimates.sort()
        idx = min(len(w_prime_estimates) - 1, int(len(w_prime_estimates) * 0.8))
        w_prime_j = round(w_prime_estimates[idx], 0)
    else:
        w_prime_j = round(max(10000.0, min(32000.0, cp * tau_w)), 0)

    k_morton = w_prime_j / max(50.0, pmax - cp)

    # Generate Morton 3-parameter theoretical curve across standard MMP durations
    model_curve: dict[str, float] = {}
    for d in MMP_DURATIONS:
        # Slight aerobic drift attenuation beyond 60m (>3600s) for realistic long-duration curve
        if d <= 3600:
            p_pred = cp + w_prime_j / (float(d) + k_morton)
        else:
            hours = float(d) / 3600.0
            drift = max(0.78, 1.0 - 0.06 * math.log(hours))
            p_pred = (cp + w_prime_j / (float(d) + k_morton)) * drift
        model_curve[str(d)] = round(p_pred, 1)

    return {
        "eftp": cp,
        "cp": cp,
        "w_prime_j": w_prime_j,
        "pmax": pmax,
        "min_duration_sec": min_d,
        "source_duration_sec": best_dur,
        "source_power_w": round(best_pow, 1),
        "source_window": source_window,
        "candidates": candidates,
        "model_curve": model_curve,
    }


def compute_np(power_1hz: np.ndarray) -> float | None:
    valid = power_1hz[~np.isnan(power_1hz)]
    if len(valid) < 30:
        return float(np.mean(valid)) if len(valid) > 0 else None
    p = np.nan_to_num(power_1hz, nan=0.0).astype(np.float64)
    kernel = np.ones(30, dtype=np.float64) / 30.0
    rolling = np.convolve(p, kernel, mode="valid")
    np_val = float(np.mean(np.power(rolling, 4.0)) ** 0.25)
    return round(np_val, 2)


def compute_power_tss(np_val: float | None, duration_sec: int, ftp_w: float) -> tuple[float | None, float | None]:
    if np_val is None or ftp_w <= 0 or duration_sec <= 0:
        return None, None
    if_val = np_val / ftp_w
    tss_val = (duration_sec * np_val * if_val) / (ftp_w * 3600.0) * 100.0
    return round(if_val, 3), round(tss_val, 1)


def compute_hrtss(
    hr_1hz: np.ndarray,
    duration_sec: int,
    lthr: int | None,
    rhr: int | None = 52,
    max_hr: int | None = 190,
) -> float | None:
    """Estimate hrTSS using Banister TRIMP normalized to 1 hour at LTHR = 100 TSS."""
    valid = hr_1hz[~np.isnan(hr_1hz)]
    if len(valid) < 30 or not lthr or lthr <= 0:
        return None
    r = float(rhr or 52)
    m = float(max(max_hr or 190, lthr + 10))
    if m <= r:
        return None

    hr_reserve = np.clip((valid - r) / (m - r), 0.0, 1.0)
    lthr_reserve = max(0.05, min(1.0, (float(lthr) - r) / (m - r)))
    # 1Hz TRIMP
    trimp_actual = float(np.sum((1.0 / 60.0) * hr_reserve * 0.64 * np.exp(1.92 * hr_reserve)))
    trimp_1h_lthr = 60.0 * lthr_reserve * 0.64 * math.exp(1.92 * lthr_reserve)
    if trimp_1h_lthr <= 0:
        return None
    return round((trimp_actual / trimp_1h_lthr) * 100.0, 1)


def compute_w_prime_bal(power_1hz: np.ndarray, cp_w: float, w_prime_j: float = 20000.0) -> np.ndarray:
    """Skiba (2015) differential W' balance model at 1Hz."""
    n = len(power_1hz)
    out = np.full(n, float(w_prime_j), dtype=np.float32)
    if cp_w <= 0 or w_prime_j <= 0:
        return out
    bal = float(w_prime_j)
    p_clean = np.nan_to_num(power_1hz, nan=0.0)
    for i in range(n):
        p = float(p_clean[i])
        if p > cp_w:
            bal -= (p - cp_w)
        else:
            bal += (cp_w - p) * (w_prime_j - bal) / w_prime_j
        if bal > w_prime_j:
            bal = w_prime_j
        elif bal < 0.0:
            bal = 0.0
        out[i] = bal
    return out


def compute_mmp(power_1hz: np.ndarray) -> dict[str, float]:
    if power_1hz is None or len(power_1hz) == 0 or np.all(np.isnan(power_1hz)):
        return {}
    p = np.nan_to_num(power_1hz, nan=0.0).astype(np.float64)
    n = len(p)
    csum = np.concatenate(([0.0], np.cumsum(p)))
    result: dict[str, float] = {}
    for d in MMP_DURATIONS:
        if n >= d:
            window_means = (csum[d:] - csum[:-d]) / float(d)
            result[str(d)] = round(float(np.max(window_means)), 1)
    return result


def compute_zones(
    power_1hz: np.ndarray,
    hr_1hz: np.ndarray,
    ftp_w: float,
    lthr: int | None,
    power_zone_bounds: list[float],
    hr_zone_bounds: list[float],
) -> dict[str, list[int]]:
    p_counts = [0] * len(power_zone_bounds)
    if ftp_w > 0 and power_1hz is not None:
        valid_p = power_1hz[~np.isnan(power_1hz)]
        if len(valid_p) > 0:
            pcts = (valid_p / ftp_w) * 100.0
            for idx, upper in enumerate(power_zone_bounds):
                lower = 0.0 if idx == 0 else power_zone_bounds[idx - 1]
                if idx == 0:
                    p_counts[idx] = int(np.sum(pcts < upper))
                else:
                    p_counts[idx] = int(np.sum((pcts >= lower) & (pcts < upper)))

    h_counts = [0] * len(hr_zone_bounds)
    if lthr and lthr > 0 and hr_1hz is not None:
        valid_h = hr_1hz[~np.isnan(hr_1hz)]
        if len(valid_h) > 0:
            pcts = (valid_h / float(lthr)) * 100.0
            for idx, upper in enumerate(hr_zone_bounds):
                lower = 0.0 if idx == 0 else hr_zone_bounds[idx - 1]
                if idx == 0:
                    h_counts[idx] = int(np.sum(pcts < upper))
                else:
                    h_counts[idx] = int(np.sum((pcts >= lower) & (pcts < upper)))

    return {"power": p_counts, "hr": h_counts}


def compute_aerobic_decoupling(power_1hz: np.ndarray, hr_1hz: np.ndarray) -> float | None:
    mask = (~np.isnan(power_1hz)) & (~np.isnan(hr_1hz)) & (hr_1hz > 40)
    idx = np.where(mask)[0]
    if len(idx) < 600:
        return None
    mid = len(idx) // 2
    p1, h1 = power_1hz[idx[:mid]], hr_1hz[idx[:mid]]
    p2, h2 = power_1hz[idx[mid:]], hr_1hz[idx[mid:]]
    np1, np2 = compute_np(p1), compute_np(p2)
    hr1, hr2 = float(np.mean(h1)), float(np.mean(h2))
    if not np1 or not np2 or hr1 <= 0 or hr2 <= 0:
        return None
    ef1 = np1 / hr1
    ef2 = np2 / hr2
    if ef1 <= 0:
        return None
    return round(((ef1 - ef2) / ef1) * 100.0, 2)


def detect_climbs(df: pd.DataFrame, weight_kg: float) -> list[dict[str, Any]]:
    """Detect climbs with gain >= 50m, distance >= 500m, avg grade >= 3.0%."""
    if df.empty or df["altitude"].isna().all() or df["distance"].isna().all():
        return []
    alt = df["altitude"].interpolate(limit_direction="both").to_numpy(dtype=np.float64)
    dist = df["distance"].interpolate(limit_direction="both").to_numpy(dtype=np.float64)
    if len(alt) < 60 or (dist[-1] - dist[0]) < 500:
        return []

    # Smooth altitude with 15s moving average
    k = min(15, len(alt))
    smooth_alt = np.convolve(alt, np.ones(k) / k, mode="same")

    climbs: list[dict[str, Any]] = []
    n = len(smooth_alt)
    i = 0
    while i < n - 30:
        # Look for sustained positive grade
        if smooth_alt[min(i + 15, n - 1)] - smooth_alt[i] > 1.5:
            start = i
            peak_idx = i
            peak_alt = smooth_alt[i]
            j = i + 1
            while j < n:
                if smooth_alt[j] >= peak_alt:
                    peak_alt = smooth_alt[j]
                    peak_idx = j
                # Allow short descent tolerance of 15m or 250m flat
                elif (peak_alt - smooth_alt[j]) > 15.0:
                    break
                j += 1
            end = peak_idx
            gain = float(smooth_alt[end] - smooth_alt[start])
            d_m = float(dist[end] - dist[start])
            dur = int(end - start)
            if gain >= 50.0 and d_m >= 500.0 and dur >= 30:
                avg_grade = (gain / d_m) * 100.0
                if avg_grade >= 3.0:
                    seg = df.iloc[start : end + 1]
                    # Estimate max grade over 100m chunks
                    max_grade = avg_grade
                    step_pts = max(10, dur // 15)
                    for m in range(start, end - step_pts, step_pts):
                        dd = float(dist[m + step_pts] - dist[m])
                        if dd >= 30:
                            g = ((smooth_alt[m + step_pts] - smooth_alt[m]) / dd) * 100.0
                            if g > max_grade and g < 35.0:
                                max_grade = g
                    avg_p = float(seg["power"].dropna().mean()) if not seg["power"].dropna().empty else None
                    avg_hr = int(round(seg["heart_rate"].dropna().mean())) if not seg["heart_rate"].dropna().empty else None
                    vam = round((gain / dur) * 3600.0, 1)
                    climbs.append(
                        {
                            "start_sec": int(df["elapsed_sec"].iloc[start]),
                            "end_sec": int(df["elapsed_sec"].iloc[end]),
                            "distance_m": round(d_m, 1),
                            "elevation_gain_m": round(gain, 1),
                            "avg_grade_pct": round(avg_grade, 2),
                            "max_grade_pct": round(max_grade, 2),
                            "avg_power": round(avg_p, 1) if avg_p is not None else None,
                            "w_per_kg": round(avg_p / weight_kg, 2) if (avg_p is not None and weight_kg > 0) else None,
                            "vam": vam,
                            "avg_hr": avg_hr,
                            "start_lat": float(df["lat"].iloc[start]) if not pd.isna(df["lat"].iloc[start]) else None,
                            "start_lng": float(df["lng"].iloc[start]) if not pd.isna(df["lng"].iloc[start]) else None,
                            "end_lat": float(df["lat"].iloc[end]) if not pd.isna(df["lat"].iloc[end]) else None,
                            "end_lng": float(df["lng"].iloc[end]) if not pd.isna(df["lng"].iloc[end]) else None,
                        }
                    )
            i = max(end + 1, i + 15)
        else:
            i += 5
    return climbs


def lttb_indices(x: np.ndarray, y: np.ndarray, threshold: int = 1500) -> np.ndarray:
    """Largest-Triangle-Three-Buckets downsampling returning selected indices."""
    n = len(x)
    if threshold >= n or threshold <= 2:
        return np.arange(n, dtype=np.int64)
    y_clean = np.nan_to_num(y, nan=0.0).astype(np.float64)
    x_clean = x.astype(np.float64)
    sampled = np.zeros(threshold, dtype=np.int64)
    sampled[0] = 0
    sampled[-1] = n - 1
    every = (n - 2) / (threshold - 2)
    a = 0
    for i in range(threshold - 2):
        avg_range_start = int(math.floor((i + 1) * every)) + 1
        avg_range_end = min(int(math.floor((i + 2) * every)) + 1, n)
        avg_x = float(np.mean(x_clean[avg_range_start:avg_range_end]))
        avg_y = float(np.mean(y_clean[avg_range_start:avg_range_end]))

        range_offs = int(math.floor(i * every)) + 1
        range_to = int(math.floor((i + 1) * every)) + 1
        ax, ay = x_clean[a], y_clean[a]
        xs = x_clean[range_offs:range_to]
        ys = y_clean[range_offs:range_to]
        areas = np.abs((ax - avg_x) * (ys - ay) - (ax - xs) * (avg_y - ay))
        best = int(np.argmax(areas)) + range_offs
        sampled[i + 1] = best
        a = best
    return sampled


def summarize_activity(
    df: pd.DataFrame,
    profile: dict[str, Any],
    sport_type: str = "cycling",
) -> dict[str, Any]:
    """Compute all summary metrics for a 1Hz activity DataFrame."""
    ftp_w = float(profile.get("ftp_w") or 250.0)
    cp_w = float(profile.get("cp_w") or ftp_w)
    w_prime_j = float(profile.get("w_prime_j") or 20000.0)
    weight_kg = float(profile.get("weight_kg") or 68.0)
    lthr = profile.get("lthr")
    rhr = profile.get("rhr")
    max_hr_cfg = profile.get("max_hr")
    p_zones = json.loads(profile.get("power_zones_json") or "[55,75,90,105,120,150,999]")
    h_zones = json.loads(profile.get("hr_zones_json") or "[68,83,94,105,999]")

    elapsed_sec = int(df["elapsed_sec"].iloc[-1] - df["elapsed_sec"].iloc[0] + 1) if len(df) > 0 else 0
    speed_arr = df["speed"].to_numpy(dtype=np.float64)
    power_arr = df["power"].to_numpy(dtype=np.float64)
    hr_arr = df["heart_rate"].to_numpy(dtype=np.float64)
    cad_arr = df["cadence"].to_numpy(dtype=np.float64)

    moving_mask = (np.nan_to_num(speed_arr, nan=0.0) > 0.5) | (np.nan_to_num(power_arr, nan=0.0) > 5.0)
    moving_sec = int(np.sum(moving_mask))
    if moving_sec == 0:
        moving_sec = elapsed_sec

    dist_m = float(df["distance"].dropna().iloc[-1]) if not df["distance"].dropna().empty else 0.0

    # Elevation gain / loss with 3m hysteresis
    gain_m, loss_m = 0.0, 0.0
    alt_valid = df["altitude"].dropna().to_numpy(dtype=np.float64)
    if len(alt_valid) > 5:
        k = min(7, len(alt_valid))
        sm = np.convolve(alt_valid, np.ones(k) / k, mode="valid")
        ref = sm[0]
        for v in sm[1:]:
            diff = v - ref
            if diff >= 2.0:
                gain_m += diff
                ref = v
            elif diff <= -2.0:
                loss_m += -diff
                ref = v

    avg_speed = (dist_m / moving_sec) if moving_sec > 0 else 0.0
    max_speed = float(np.nanmax(speed_arr)) if not np.all(np.isnan(speed_arr)) else 0.0

    has_power = not np.all(np.isnan(power_arr)) and float(np.nanmax(power_arr)) > 0
    avg_power = round(float(np.nanmean(power_arr)), 1) if has_power else None
    max_power = round(float(np.nanmax(power_arr)), 1) if has_power else None
    np_val = compute_np(power_arr) if has_power else None

    tss_source = "none"
    if_val: float | None = None
    tss_val: float | None = None
    if has_power and np_val is not None:
        if_val, tss_val = compute_power_tss(np_val, moving_sec, ftp_w)
        tss_source = "power"
    else:
        hrtss = compute_hrtss(hr_arr, moving_sec, lthr, rhr, max_hr_cfg)
        if hrtss is not None:
            tss_val = hrtss
            tss_source = "hr"

    has_hr = not np.all(np.isnan(hr_arr)) and float(np.nanmax(hr_arr)) > 0
    avg_hr = int(round(float(np.nanmean(hr_arr)))) if has_hr else None
    max_hr = int(round(float(np.nanmax(hr_arr)))) if has_hr else None

    valid_cad = cad_arr[(~np.isnan(cad_arr)) & (cad_arr > 0)]
    avg_cadence = int(round(float(np.mean(valid_cad)))) if len(valid_cad) > 0 else None

    vi = round(np_val / avg_power, 3) if (np_val and avg_power and avg_power > 0) else None
    ef = round(np_val / avg_hr, 3) if (np_val and avg_hr and avg_hr > 0) else None
    decoupling = compute_aerobic_decoupling(power_arr, hr_arr) if (has_power and has_hr) else None
    calories_kj = round(float(np.nansum(power_arr)) / 1000.0, 1) if has_power else None

    w_bal = compute_w_prime_bal(power_arr, cp_w, w_prime_j) if has_power else np.full(len(df), w_prime_j, dtype=np.float32)
    df["w_prime_bal"] = w_bal

    mmp = compute_mmp(power_arr) if (has_power and sport_type == "cycling") else {}
    zones = compute_zones(power_arr, hr_arr, ftp_w, lthr, p_zones, h_zones)
    climbs = detect_climbs(df, weight_kg)

    return {
        "elapsed_time_sec": elapsed_sec,
        "moving_time_sec": moving_sec,
        "distance_m": round(dist_m, 1),
        "elevation_gain_m": round(gain_m, 1),
        "elevation_loss_m": round(loss_m, 1),
        "avg_speed_mps": round(avg_speed, 3),
        "max_speed_mps": round(max_speed, 3),
        "avg_power": avg_power,
        "normalized_power": np_val,
        "max_power": max_power,
        "intensity_factor": if_val,
        "tss": tss_val,
        "tss_source": tss_source,
        "variability_index": vi,
        "efficiency_factor": ef,
        "aerobic_decoupling_pct": decoupling,
        "avg_hr": avg_hr,
        "max_hr": max_hr,
        "avg_cadence": avg_cadence,
        "calories_kj": calories_kj,
        "ftp_snapshot": ftp_w,
        "weight_snapshot": weight_kg,
        "mmp": mmp,
        "zones": zones,
        "climbs": climbs,
    }


def detect_intervals(df: pd.DataFrame, ftp_w: float, weight_kg: float) -> list[dict[str, Any]]:
    """Intervals.icu-style automatic WORK / RECOVERY interval detector from 1Hz Parquet."""
    if df.empty or len(df) < 60 or df["power"].isna().all():
        return []
    p_raw = df["power"].fillna(0.0).to_numpy(dtype=np.float64)
    hr_raw = df["heart_rate"].to_numpy(dtype=np.float64)
    cad_raw = df["cadence"].to_numpy(dtype=np.float64)
    elapsed = df["elapsed_sec"].to_numpy(dtype=np.int64)
    dist = df["distance"].ffill().fillna(0.0).to_numpy(dtype=np.float64)
    alt = df["altitude"].interpolate(limit_direction="both").to_numpy(dtype=np.float64)

    # 15s smoothed power to classify WORK (>= 80% FTP) vs RECOVERY
    k = min(15, len(p_raw))
    smooth_p = np.convolve(p_raw, np.ones(k) / k, mode="same")
    threshold = max(100.0, float(ftp_w) * 0.80)
    is_work = smooth_p >= threshold

    # Extract contiguous work runs >= 30s, merging gaps <= 15s
    raw_runs: list[list[int]] = []
    n = len(is_work)
    i = 0
    while i < n:
        if is_work[i]:
            s = i
            while i < n and is_work[i]:
                i += 1
            e = i - 1
            if raw_runs and (s - raw_runs[-1][1]) <= 15:
                raw_runs[-1][1] = e
            else:
                raw_runs.append([s, e])
        else:
            i += 1

    work_runs = [(s, e) for s, e in raw_runs if (e - s + 1) >= 30]
    if not work_runs:
        # Fallback: split steady ride into 10-minute laps (max 12) so user still gets a clean table
        step = max(300, len(df) // 8)
        segments = [("WORK", s, min(n - 1, s + step - 1)) for s in range(0, n, step) if min(n - 1, s + step - 1) - s >= 60]
    else:
        segments: list[tuple[str, int, int]] = []
        cursor = 0
        for s, e in work_runs:
            if s - cursor >= 30:
                segments.append(("RECOVERY", cursor, s - 1))
            segments.append(("WORK", s, e))
            cursor = e + 1
        if n - cursor >= 30:
            segments.append(("RECOVERY", cursor, n - 1))

    out: list[dict[str, Any]] = []
    work_idx = 0
    rec_idx = 0
    for kind, s, e in segments[:40]:
        dur = int(e - s + 1)
        p_seg = p_raw[s : e + 1]
        h_seg = hr_raw[s : e + 1]
        c_seg = cad_raw[s : e + 1]
        avg_p = round(float(np.mean(p_seg)), 1)
        np_p = compute_np(p_seg) or avg_p
        pct_ftp = round((avg_p / ftp_w) * 100.0, 1) if ftp_w > 0 else 0.0
        wkg = round(avg_p / weight_kg, 2) if weight_kg > 0 else None
        avg_hr = int(round(float(np.nanmean(h_seg)))) if not np.all(np.isnan(h_seg)) else None
        max_hr = int(round(float(np.nanmax(h_seg)))) if not np.all(np.isnan(h_seg)) else None
        valid_c = c_seg[(~np.isnan(c_seg)) & (c_seg > 0)]
        avg_cad = int(round(float(np.mean(valid_c)))) if len(valid_c) > 0 else None
        dec = compute_aerobic_decoupling(p_seg, h_seg) if dur >= 300 else None
        d_m = round(float(dist[e] - dist[s]), 1)
        elev_d = round(float(alt[e] - alt[s]), 1) if not (np.isnan(alt[e]) or np.isnan(alt[s])) else 0.0

        if kind == "WORK":
            work_idx += 1
            label = f"发力 #{work_idx}"
        else:
            rec_idx += 1
            label = f"恢复 #{rec_idx}"

        out.append(
            {
                "index": len(out) + 1,
                "type": kind,
                "label": label,
                "start_sec": int(elapsed[s]),
                "end_sec": int(elapsed[e]),
                "duration_sec": dur,
                "distance_m": d_m,
                "elevation_delta_m": elev_d,
                "avg_power": avg_p,
                "normalized_power": round(np_p, 1),
                "pct_ftp": pct_ftp,
                "w_per_kg": wkg,
                "avg_hr": avg_hr,
                "max_hr": max_hr,
                "avg_cadence": avg_cad,
                "decoupling_pct": dec,
            }
        )
    return out


# ---------------------------------------------------------------------------
# v0.2.0 Intervals.icu-grade Deep Analytics & Data Cleaning
# ---------------------------------------------------------------------------

def _power_zone_index(pct_ftp: float) -> int:
    if pct_ftp < 55:
        return 1
    if pct_ftp < 75:
        return 2
    if pct_ftp < 90:
        return 3
    if pct_ftp < 105:
        return 4
    if pct_ftp < 120:
        return 5
    if pct_ftp < 150:
        return 6
    return 7


def classify_tid(power_zone_secs: list[int] | None) -> dict[str, Any]:
    """Seiler 3-zone Training Intensity Distribution (TID) & Polarization Index."""
    if not power_zone_secs or len(power_zone_secs) < 5:
        return {
            "tid_type": "未知",
            "polarization_index": None,
            "s1_pct": 0.0,
            "s2_pct": 0.0,
            "s3_pct": 0.0,
            "s1_sec": 0,
            "s2_sec": 0,
            "s3_sec": 0,
        }
    z = [max(0, int(x or 0)) for x in power_zone_secs]
    while len(z) < 7:
        z.append(0)
    s1 = z[0] + z[1]
    s2 = z[2] + z[3]
    s3 = z[4] + z[5] + z[6]
    tot = s1 + s2 + s3
    if tot <= 0:
        return {
            "tid_type": "未知",
            "polarization_index": None,
            "s1_pct": 0.0,
            "s2_pct": 0.0,
            "s3_pct": 0.0,
            "s1_sec": 0,
            "s2_sec": 0,
            "s3_sec": 0,
        }
    p1 = s1 / tot
    p2 = s2 / tot
    p3 = s3 / tot

    # Treff et al. (2019) Polarization Index: log10((S1 / S2) * S3 * 100)
    if p3 == 0:
        pi = 0.0
    elif p2 == 0:
        pi = round(math.log10(max(1e-6, p1 * p3 * 1000.0)), 2)
    else:
        ratio = (p1 / p2) * p3 * 100.0
        pi = round(math.log10(max(1e-6, ratio)), 2) if ratio > 0 else 0.0

    if p1 >= 0.85 and p3 < 0.05:
        tid = "基础型"
    elif p1 > p3 and p3 > p2 and pi >= 2.0:
        tid = "极化型"
    elif p1 > p2 and p2 >= p3 and p1 >= 0.55:
        tid = "金字塔型"
    elif p2 >= 0.35 and p2 >= p3:
        tid = "阈值型"
    elif p3 >= 0.20:
        tid = "HIIT型"
    else:
        tid = "均匀型"

    return {
        "tid_type": tid,
        "polarization_index": pi,
        "s1_pct": round(p1 * 100.0, 1),
        "s2_pct": round(p2 * 100.0, 1),
        "s3_pct": round(p3 * 100.0, 1),
        "s1_sec": s1,
        "s2_sec": s2,
        "s3_sec": s3,
    }


def compute_skyline(power_1hz: np.ndarray, ftp_w: float, bins: int = 12) -> list[dict[str, Any]]:
    """Compact intensity skyline bars for calendar activity cards."""
    if power_1hz is None or len(power_1hz) == 0 or ftp_w <= 0 or np.all(np.isnan(power_1hz)):
        return []
    p = np.nan_to_num(power_1hz, nan=0.0).astype(np.float64)
    n = len(p)
    k = max(4, min(bins, n // 30 if n >= 120 else 4))
    edges = np.linspace(0, n, k + 1, dtype=int)
    bars: list[dict[str, Any]] = []
    for i in range(k):
        seg = p[edges[i] : edges[i + 1]]
        if len(seg) == 0:
            continue
        avg_p = float(np.mean(seg))
        pct = round((avg_p / ftp_w) * 100.0, 1)
        bars.append({"pct": min(180.0, pct), "zone": _power_zone_index(pct)})
    return bars


def compute_power_histogram(power_1hz: np.ndarray, ftp_w: float, bin_size: int = 10) -> list[dict[str, Any]]:
    if power_1hz is None or len(power_1hz) == 0 or np.all(np.isnan(power_1hz)):
        return []
    valid = power_1hz[(~np.isnan(power_1hz)) & (power_1hz >= 0)]
    if len(valid) == 0:
        return []
    p_cap = float(min(np.percentile(valid, 99.5) + bin_size * 2, 1500.0))
    n_bins = max(5, min(100, int(math.ceil(p_cap / bin_size))))
    counts, edges = np.histogram(valid, bins=n_bins, range=(0.0, n_bins * bin_size))
    total = max(1, int(len(valid)))
    out: list[dict[str, Any]] = []
    for i, c in enumerate(counts):
        lo = int(edges[i])
        hi = int(edges[i + 1])
        mid = (lo + hi) / 2.0
        pct_ftp = (mid / ftp_w * 100.0) if ftp_w > 0 else 0.0
        out.append(
            {
                "min_w": lo,
                "max_w": hi,
                "label": f"{lo}-{hi}",
                "seconds": int(c),
                "pct": round((int(c) / total) * 100.0, 2),
                "zone": _power_zone_index(pct_ftp),
            }
        )
    return out


def compute_hr_histogram(hr_1hz: np.ndarray, lthr: int | None, bin_size: int = 5) -> list[dict[str, Any]]:
    if hr_1hz is None or len(hr_1hz) == 0 or np.all(np.isnan(hr_1hz)):
        return []
    valid = hr_1hz[(~np.isnan(hr_1hz)) & (hr_1hz >= 40) & (hr_1hz <= 230)]
    if len(valid) == 0:
        return []
    lo_hr = int(math.floor(float(np.min(valid)) / bin_size) * bin_size)
    hi_hr = int(math.ceil(float(np.max(valid)) / bin_size) * bin_size)
    if hi_hr <= lo_hr:
        hi_hr = lo_hr + bin_size
    n_bins = max(3, min(40, (hi_hr - lo_hr) // bin_size))
    counts, edges = np.histogram(valid, bins=n_bins, range=(float(lo_hr), float(lo_hr + n_bins * bin_size)))
    total = max(1, int(len(valid)))
    out: list[dict[str, Any]] = []
    for i, c in enumerate(counts):
        lo = int(edges[i])
        hi = int(edges[i + 1])
        mid = (lo + hi) / 2.0
        pct_lthr = (mid / float(lthr) * 100.0) if (lthr and lthr > 0) else 0.0
        zone = 1 if pct_lthr < 68 else (2 if pct_lthr < 83 else (3 if pct_lthr < 94 else (4 if pct_lthr < 105 else 5)))
        out.append(
            {
                "min_hr": lo,
                "max_hr": hi,
                "label": f"{lo}-{hi}",
                "seconds": int(c),
                "pct": round((int(c) / total) * 100.0, 2),
                "zone": zone,
            }
        )
    return out


def compute_cumulative_hr(hr_1hz: np.ndarray) -> list[dict[str, Any]]:
    """Time spent at or above each HR threshold (2 bpm steps) for VO2Max evaluation."""
    if hr_1hz is None or len(hr_1hz) == 0 or np.all(np.isnan(hr_1hz)):
        return []
    valid = hr_1hz[(~np.isnan(hr_1hz)) & (hr_1hz >= 50) & (hr_1hz <= 230)]
    if len(valid) < 30:
        return []
    lo = int(math.floor(float(np.percentile(valid, 5)) / 2.0) * 2)
    hi = int(math.ceil(float(np.max(valid)) / 2.0) * 2)
    out: list[dict[str, Any]] = []
    for hr in range(max(60, lo), min(225, hi) + 1, 2):
        secs = int(np.sum(valid >= hr))
        if secs > 0:
            out.append({"hr": hr, "seconds": secs, "minutes": round(secs / 60.0, 2)})
    return out


def compute_decoupling_detail(
    power_1hz: np.ndarray,
    hr_1hz: np.ndarray,
    exclude_warmup_pct: float = 0.0,
) -> dict[str, Any]:
    """Intervals.icu-style Power/HR decoupling, HR lag, and minute-by-minute 1st vs 2nd half."""
    empty = {
        "available": False,
        "decoupling_pct": None,
        "ef_first": None,
        "ef_second": None,
        "hr_lag_sec": 0,
        "ref_hr": None,
        "power_at_ref_hr": None,
        "first_half": [],
        "second_half": [],
    }
    if power_1hz is None or hr_1hz is None:
        return empty
    mask = (~np.isnan(power_1hz)) & (~np.isnan(hr_1hz)) & (hr_1hz > 40) & (power_1hz >= 0)
    idx = np.where(mask)[0]
    if len(idx) < 360:
        return empty

    trim = int(len(idx) * max(0.0, min(0.25, exclude_warmup_pct)))
    if trim > 0 and len(idx) - 2 * trim >= 300:
        idx = idx[trim : len(idx) - trim]

    p_arr = power_1hz[idx].astype(np.float64)
    h_arr = hr_1hz[idx].astype(np.float64)

    # Estimate HR lag (0..45s) via Pearson correlation between power and shifted HR
    best_lag = 0
    best_corr = -2.0
    p_std = float(np.std(p_arr))
    if p_std > 5.0 and len(p_arr) > 120:
        for lag in range(0, 46, 3):
            p_s = p_arr[: len(p_arr) - lag] if lag > 0 else p_arr
            h_s = h_arr[lag:] if lag > 0 else h_arr
            h_std = float(np.std(h_s))
            if h_std > 1.0:
                corr = float(np.corrcoef(p_s, h_s)[0, 1])
                if not math.isnan(corr) and corr > best_corr:
                    best_corr = corr
                    best_lag = lag

    mid = len(p_arr) // 2
    p1, h1 = p_arr[:mid], h_arr[:mid]
    p2, h2 = p_arr[mid:], h_arr[mid:]
    np1, np2 = compute_np(p1), compute_np(p2)
    hr1, hr2 = float(np.mean(h1)), float(np.mean(h2))
    ef1 = round(np1 / hr1, 3) if (np1 and hr1 > 0) else None
    ef2 = round(np2 / hr2, 3) if (np2 and hr2 > 0) else None
    dec = round(((ef1 - ef2) / ef1) * 100.0, 2) if (ef1 and ef2 and ef1 > 0) else None

    # Minute-by-minute points for 1st vs 2nd half Power vs HR scatter/curve
    def _minute_pts(pa: np.ndarray, ha: np.ndarray, minute_offset: int) -> list[dict[str, Any]]:
        pts: list[dict[str, Any]] = []
        n_mins = len(pa) // 60
        for m in range(n_mins):
            ps = pa[m * 60 : (m + 1) * 60]
            hs = ha[m * 60 : (m + 1) * 60]
            if int(np.sum(ps > 10)) < 30:
                continue
            mp = round(float(np.mean(ps)), 1)
            mh = round(float(np.mean(hs)), 1)
            pts.append({"minute": minute_offset + m + 1, "power": mp, "hr": mh, "ef": round(mp / mh, 3) if mh > 0 else 0.0})
        return pts

    first_pts = _minute_pts(p1, h1, 0)
    second_pts = _minute_pts(p2, h2, len(p1) // 60)

    # Power at median HR (simple linear fit around median HR)
    ref_hr = int(round(float(np.median(h_arr))))
    band = np.abs(h_arr - ref_hr) <= 3.0
    p_at_ref = round(float(np.mean(p_arr[band])), 1) if int(np.sum(band)) >= 20 else None

    return {
        "available": True,
        "decoupling_pct": dec,
        "ef_first": ef1,
        "ef_second": ef2,
        "hr_lag_sec": best_lag,
        "ref_hr": ref_hr,
        "power_at_ref_hr": p_at_ref,
        "first_half": first_pts,
        "second_half": second_pts,
    }


def compute_quadrant_analysis(
    power_1hz: np.ndarray,
    cadence_1hz: np.ndarray,
    ftp_w: float,
    crank_length_m: float = 0.1725,
    ref_cadence: float = 90.0,
) -> dict[str, Any]:
    """Coggan Quadrant Analysis: CPV (m/s) vs AEPF (N) split into Q1..Q4."""
    empty = {
        "available": False,
        "ref_cpv": 0.0,
        "ref_aepf": 0.0,
        "quadrants": {"q1": 0.0, "q2": 0.0, "q3": 0.0, "q4": 0.0},
        "points": [],
    }
    if power_1hz is None or cadence_1hz is None or ftp_w <= 0:
        return empty
    mask = (~np.isnan(power_1hz)) & (~np.isnan(cadence_1hz)) & (power_1hz > 20) & (cadence_1hz >= 30) & (cadence_1hz <= 160)
    p = power_1hz[mask].astype(np.float64)
    c = cadence_1hz[mask].astype(np.float64)
    if len(p) < 30:
        return empty

    # Circumferential Pedal Velocity (m/s) & Average Effective Pedal Force (N)
    cpv = (c / 60.0) * 2.0 * math.pi * crank_length_m
    aepf = p / np.maximum(cpv, 0.1)

    ref_cpv = round((ref_cadence / 60.0) * 2.0 * math.pi * crank_length_m, 3)
    ref_aepf = round(ftp_w / max(ref_cpv, 0.1), 1)

    n = float(len(p))
    q1 = round(float(np.sum((cpv >= ref_cpv) & (aepf >= ref_aepf))) / n * 100.0, 1)  # High Force / High Speed
    q2 = round(float(np.sum((cpv < ref_cpv) & (aepf >= ref_aepf))) / n * 100.0, 1)   # High Force / Low Speed
    q3 = round(float(np.sum((cpv < ref_cpv) & (aepf < ref_aepf))) / n * 100.0, 1)    # Low Force / Low Speed
    q4 = round(float(np.sum((cpv >= ref_cpv) & (aepf < ref_aepf))) / n * 100.0, 1)   # Low Force / High Speed

    # Uniformly subsample up to 480 points for smooth scatter rendering
    step = max(1, len(p) // 480)
    pts = [
        [round(float(cpv[i]), 3), round(float(aepf[i]), 1), int(round(float(p[i]))), int(round(float(c[i])))]
        for i in range(0, len(p), step)
    ][:480]

    return {
        "available": True,
        "ref_cpv": ref_cpv,
        "ref_aepf": ref_aepf,
        "ref_cadence": ref_cadence,
        "quadrants": {"q1": q1, "q2": q2, "q3": q3, "q4": q4},
        "points": pts,
    }


def compute_extended_metrics(
    df: pd.DataFrame,
    ftp_w: float,
    lthr: int | None = None,
    zones: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Intervals.icu-style extended physiological fields from 1Hz Parquet."""
    n = len(df)
    if n == 0:
        return {}
    power = df["power"].to_numpy(dtype=np.float64) if "power" in df.columns else np.full(n, np.nan)
    hr = df["heart_rate"].to_numpy(dtype=np.float64) if "heart_rate" in df.columns else np.full(n, np.nan)
    speed = df["speed"].to_numpy(dtype=np.float64) if "speed" in df.columns else np.full(n, np.nan)
    cad = df["cadence"].to_numpy(dtype=np.float64) if "cadence" in df.columns else np.full(n, np.nan)
    wbal = df["w_prime_bal"].to_numpy(dtype=np.float64) if "w_prime_bal" in df.columns else np.full(n, np.nan)

    moving_mask = (np.nan_to_num(speed, nan=0.0) > 0.5) | (np.nan_to_num(power, nan=0.0) > 5.0)
    moving_sec = max(1, int(np.sum(moving_mask)))

    # Coasting: moving while zero/near-zero pedaling
    has_power = not np.all(np.isnan(power)) and float(np.nanmax(power)) > 0
    has_cad = not np.all(np.isnan(cad)) and float(np.nanmax(cad)) > 0
    if has_power and has_cad:
        coast_mask = moving_mask & (np.nan_to_num(power, nan=0.0) < 10.0) & (np.nan_to_num(cad, nan=0.0) < 10.0)
    elif has_power:
        coast_mask = moving_mask & (np.nan_to_num(power, nan=0.0) < 10.0)
    elif has_cad:
        coast_mask = moving_mask & (np.nan_to_num(cad, nan=0.0) < 10.0)
    else:
        coast_mask = np.zeros(n, dtype=bool)
    coasting_sec = int(np.sum(coast_mask))
    coasting_pct = round(coasting_sec / moving_sec * 100.0, 1)

    # Work above FTP (kJ) & Rothschild-inspired intensity-weighted CHO consumption (g)
    joules_above_ftp_kj: float | None = None
    carbs_used_g: float | None = None
    if has_power and ftp_w > 0:
        p_clean = np.nan_to_num(power, nan=0.0)
        above = np.maximum(0.0, p_clean - ftp_w)
        joules_above_ftp_kj = round(float(np.sum(above)) / 1000.0, 1)
        # CHO fraction scales smoothly with %FTP (from ~30% at Z1 to ~95% at >=FTP)
        rel = np.clip(p_clean / ftp_w, 0.0, 1.5)
        cho_frac = np.clip(0.25 + 0.70 * np.power(rel, 1.35), 0.20, 0.98)
        # Metabolic efficiency ~24% => 1 kJ mechanical ≈ 1 kcal total; 1 g CHO ≈ 4 kcal
        carbs_used_g = round(float(np.sum(p_clean * cho_frac)) / 4000.0, 0)

    # HRRc: largest 60s heart-rate drop from a sustained high-HR point (>= 85% peak HR)
    hrrc: int | None = None
    if not np.all(np.isnan(hr)) and len(hr) > 90:
        hr_clean = pd.Series(hr).interpolate(limit=10).to_numpy(dtype=np.float64)
        peak_hr = float(np.nanmax(hr_clean))
        if peak_hr >= 120:
            thresh_hr = peak_hr * 0.85
            best_drop = 0.0
            for i in range(0, len(hr_clean) - 60):
                if not math.isnan(hr_clean[i]) and hr_clean[i] >= thresh_hr and not math.isnan(hr_clean[i + 60]):
                    drop = hr_clean[i] - hr_clean[i + 60]
                    if drop > best_drop:
                        best_drop = drop
            if best_drop >= 5.0:
                hrrc = int(round(best_drop))

    # W' max depletion
    w_prime_min_j: float | None = None
    w_prime_drop_pct: float | None = None
    if not np.all(np.isnan(wbal)):
        w_max = float(np.nanmax(wbal))
        w_min = float(np.nanmin(wbal))
        if w_max > 0:
            w_prime_min_j = round(w_min, 0)
            w_prime_drop_pct = round(((w_max - w_min) / w_max) * 100.0, 1)

    tid_info = classify_tid((zones or {}).get("power") if isinstance(zones, dict) else None)

    return {
        "coasting_sec": coasting_sec,
        "coasting_pct": coasting_pct,
        "joules_above_ftp_kj": joules_above_ftp_kj,
        "carbs_used_g": carbs_used_g,
        "hrrc": hrrc,
        "w_prime_min_j": w_prime_min_j,
        "w_prime_drop_pct": w_prime_drop_pct,
        "tid_type": tid_info["tid_type"],
        "polarization_index": tid_info["polarization_index"],
        "s1_pct": tid_info["s1_pct"],
        "s2_pct": tid_info["s2_pct"],
        "s3_pct": tid_info["s3_pct"],
    }


def compute_best_interval_chips(intervals: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Intervals.icu-style compact best interval chips (e.g., '3x 5m 268W', '20m 252W')."""
    works = [iv for iv in intervals if iv.get("type") == "WORK" and (iv.get("duration_sec") or 0) >= 20]
    if not works:
        return []

    def _fmt_dur(sec: int) -> str:
        if sec < 90:
            return f"{sec}s"
        m, s = divmod(sec, 60)
        return f"{m}m" if s == 0 else f"{m}m{s:02d}s"

    # Group similar duration (±20%) and power (±12%) efforts
    groups: list[list[dict[str, Any]]] = []
    for iv in works:
        placed = False
        for g in groups:
            ref = g[0]
            dur_ok = abs(iv["duration_sec"] - ref["duration_sec"]) <= max(15, ref["duration_sec"] * 0.2)
            p_ok = abs((iv.get("avg_power") or 0) - (ref.get("avg_power") or 0)) <= max(15, (ref.get("avg_power") or 100) * 0.12)
            if dur_ok and p_ok:
                g.append(iv)
                placed = True
                break
        if not placed:
            groups.append([iv])

    chips: list[dict[str, Any]] = []
    for g in groups:
        cnt = len(g)
        avg_dur = int(round(sum(x["duration_sec"] for x in g) / cnt))
        avg_p = int(round(sum(x.get("avg_power") or 0 for x in g) / cnt))
        score = avg_p * math.sqrt(avg_dur) * (1.0 + 0.15 * (cnt - 1))
        label = f"{cnt}× {_fmt_dur(avg_dur)} {avg_p}W" if cnt > 1 else f"{_fmt_dur(avg_dur)} {avg_p}W"
        chips.append(
            {
                "label": label,
                "count": cnt,
                "duration_sec": avg_dur,
                "avg_power": avg_p,
                "first_index": g[0]["index"],
                "start_sec": g[0]["start_sec"],
                "end_sec": g[0]["end_sec"],
                "_score": score,
            }
        )
    chips.sort(key=lambda x: x["_score"], reverse=True)
    for c in chips:
        c.pop("_score", None)
    return chips[:6]


def compute_fatigued_mmp(power_1hz: np.ndarray, preload_kj: float = 0.0) -> dict[str, float]:
    """Compute MMP only AFTER cumulative mechanical work reaches preload_kj kJ."""
    if power_1hz is None or len(power_1hz) == 0 or np.all(np.isnan(power_1hz)):
        return {}
    if preload_kj <= 0:
        return compute_mmp(power_1hz)
    p_clean = np.nan_to_num(power_1hz, nan=0.0).astype(np.float64)
    cum_kj = np.cumsum(p_clean) / 1000.0
    hits = np.where(cum_kj >= preload_kj)[0]
    if len(hits) == 0:
        return {}
    start_idx = int(hits[0])
    if len(power_1hz) - start_idx < 30:
        return {}
    return compute_mmp(power_1hz[start_idx:])


def compute_coggan_profile(mmp: dict[str, float], weight_kg: float, eftp_detail: dict[str, Any] | None = None) -> dict[str, Any]:
    """Derived Power Profile metrics: MAP, TMAP, TTE, est VO2max, Coggan Cat 1..5 tier."""
    w = max(40.0, float(weight_kg or 68.0))
    p5s = float(mmp.get("5") or 0.0)
    p1m = float(mmp.get("60") or 0.0)
    p5m = float(mmp.get("300") or 0.0)
    p20m = float(mmp.get("1200") or 0.0)
    eftp = float((eftp_detail or {}).get("eftp") or (p20m * 0.95 if p20m > 0 else 0.0))
    w_prime = float((eftp_detail or {}).get("w_prime_j") or 18000.0)

    # ACSM / Hawley-Noakes VO2max estimate from 5m MAP (W/kg): 10.8 * (MAP/kg) + 7
    map_w = round(p5m, 1) if p5m > 0 else (round(eftp / 0.82, 1) if eftp > 0 else 0.0)
    est_vo2max = round(10.8 * (map_w / w) + 7.0, 1) if map_w > 0 else None
    # TMAP: estimated sustainable time at MAP from W' / (MAP - CP)
    tmap_sec = int(round(w_prime / max(15.0, map_w - eftp))) if (map_w > eftp > 0) else None
    # TTE: estimated time to exhaustion at FTP (~40-65m based on 20m/60m ratio)
    p60m = float(mmp.get("3600") or 0.0)
    if eftp > 0 and p60m >= eftp * 0.96:
        tte_min = 60
    elif eftp > 0 and p20m > 0:
        tte_min = int(round(max(30, min(65, 40 + 25 * min(1.0, (p60m / eftp if p60m > 0 else 0.85))))))
    else:
        tte_min = None

    ftp_wkg = round(eftp / w, 2) if eftp > 0 else 0.0
    if ftp_wkg >= 5.3:
        tier = "World Tour / Pro"
    elif ftp_wkg >= 4.6:
        tier = "Cat 1 精英"
    elif ftp_wkg >= 4.0:
        tier = "Cat 2 进阶竞速"
    elif ftp_wkg >= 3.4:
        tier = "Cat 3 业余强腿"
    elif ftp_wkg >= 2.7:
        tier = "Cat 4 活跃车手"
    elif ftp_wkg > 0:
        tier = "Cat 5 进阶起步"
    else:
        tier = "暂无数据"

    # Normalized percentile (0..100) vs amateur cycling population benchmarks
    def _pct(val_wkg: float, lo: float, hi: float) -> float:
        if val_wkg <= 0:
            return 0.0
        return round(max(1.0, min(99.0, ((val_wkg - lo) / (hi - lo)) * 90.0 + 5.0)), 1)

    return {
        "map_w": map_w or None,
        "tmap_sec": tmap_sec,
        "tte_min": tte_min,
        "est_vo2max": est_vo2max,
        "ftp_wkg": ftp_wkg,
        "tier": tier,
        "percentiles": {
            "5s": _pct(p5s / w, 8.0, 21.0),
            "1m": _pct(p1m / w, 4.0, 10.5),
            "5m": _pct(p5m / w, 2.3, 6.4),
            "eftp": _pct(ftp_wkg, 1.8, 5.4),
        },
    }


def clean_activity_streams(
    df: pd.DataFrame,
    fix_power_spikes: bool = False,
    max_power_w: float | None = None,
    fix_hr_spikes: bool = False,
    max_hr_bpm: int | None = None,
    ignore_parts: list[dict[str, Any]] | None = None,
    crop_range: tuple[int, int] | None = None,
) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Clean spikes, mask ignored intervals, or crop elapsed time range on 1Hz DataFrame."""
    out = df.copy()
    stats = {"power_spikes_fixed": 0, "hr_spikes_fixed": 0, "ignored_seconds": 0, "cropped": False}

    if crop_range is not None and len(out) > 0:
        s_sec, e_sec = int(crop_range[0]), int(crop_range[1])
        if e_sec > s_sec:
            out = out[(out["elapsed_sec"] >= s_sec) & (out["elapsed_sec"] <= e_sec)].copy()
            if len(out) > 0:
                base_sec = int(out["elapsed_sec"].iloc[0])
                out["elapsed_sec"] = out["elapsed_sec"] - base_sec
                if "distance" in out.columns and not out["distance"].dropna().empty:
                    base_d = float(out["distance"].dropna().iloc[0])
                    out["distance"] = np.maximum(0.0, out["distance"] - base_d)
                stats["cropped"] = True

    if fix_power_spikes and "power" in out.columns and not out["power"].isna().all():
        p = out["power"].astype(float)
        roll_med = p.rolling(window=11, center=True, min_periods=1).median()
        cap = float(max_power_w) if (max_power_w and max_power_w > 0) else max(1400.0, float(np.nanpercentile(p, 99.5)) * 1.45)
        spike_mask = (p > cap) | ((p > 600) & (p > roll_med * 3.0 + 350.0))
        cnt = int(spike_mask.sum())
        if cnt > 0:
            p_fixed = p.mask(spike_mask).interpolate(limit=10).fillna(roll_med)
            out["power"] = p_fixed.astype(np.float32)
            stats["power_spikes_fixed"] = cnt

    if fix_hr_spikes and "heart_rate" in out.columns and not out["heart_rate"].isna().all():
        h = out["heart_rate"].astype(float)
        roll_med = h.rolling(window=11, center=True, min_periods=1).median()
        cap_hr = float(max_hr_bpm) if (max_hr_bpm and max_hr_bpm > 0) else 220.0
        spike_mask = (h > cap_hr) | (h < 35) | (np.abs(h - roll_med) > 35.0)
        cnt = int(spike_mask.sum())
        if cnt > 0:
            h_fixed = h.mask(spike_mask).interpolate(limit=10).fillna(roll_med)
            out["heart_rate"] = h_fixed.astype(np.float32)
            stats["hr_spikes_fixed"] = cnt

    if ignore_parts:
        for part in ignore_parts:
            try:
                ps = int(part["start_sec"])
                pe = int(part["end_sec"])
                channels = part.get("channels") or ["power", "heart_rate"]
            except Exception:
                continue
            m = (out["elapsed_sec"] >= ps) & (out["elapsed_sec"] <= pe)
            stats["ignored_seconds"] += int(m.sum())
            for ch in channels:
                if ch in out.columns:
                    out.loc[m, ch] = np.nan

    return out.reset_index(drop=True), stats
