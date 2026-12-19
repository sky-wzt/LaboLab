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
