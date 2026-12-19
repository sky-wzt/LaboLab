"""Coordinate utilities: GCJ-02 <-> WGS-84 conversion, Haversine distance, Douglas-Peucker simplification."""
from __future__ import annotations

import math
from typing import Sequence

import numpy as np

_PI = math.pi
_A = 6378245.0
_EE = 0.00669342162296594323


def _out_of_china(lat: float, lng: float) -> bool:
    return not (72.004 <= lng <= 137.8347 and 0.8293 <= lat <= 55.8271)


def _transform_lat(x: float, y: float) -> float:
    ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * math.sqrt(abs(x))
    ret += (20.0 * math.sin(6.0 * x * _PI) + 20.0 * math.sin(2.0 * x * _PI)) * 2.0 / 3.0
    ret += (20.0 * math.sin(y * _PI) + 40.0 * math.sin(y / 3.0 * _PI)) * 2.0 / 3.0
    ret += (160.0 * math.sin(y / 12.0 * _PI) + 320.0 * math.sin(y * _PI / 30.0)) * 2.0 / 3.0
    return ret


def _transform_lng(x: float, y: float) -> float:
    ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * math.sqrt(abs(x))
    ret += (20.0 * math.sin(6.0 * x * _PI) + 20.0 * math.sin(2.0 * x * _PI)) * 2.0 / 3.0
    ret += (20.0 * math.sin(x * _PI) + 40.0 * math.sin(x / 3.0 * _PI)) * 2.0 / 3.0
    ret += (150.0 * math.sin(x / 12.0 * _PI) + 300.0 * math.sin(x / 30.0 * _PI)) * 2.0 / 3.0
    return ret


def wgs84_to_gcj02(lat: float, lng: float) -> tuple[float, float]:
    if _out_of_china(lat, lng):
        return lat, lng
    dlat = _transform_lat(lng - 105.0, lat - 35.0)
    dlng = _transform_lng(lng - 105.0, lat - 35.0)
    radlat = lat / 180.0 * _PI
    magic = math.sin(radlat)
    magic = 1.0 - _EE * magic * magic
    sqrtmagic = math.sqrt(magic)
    dlat = (dlat * 180.0) / ((_A * (1.0 - _EE)) / (magic * sqrtmagic) * _PI)
    dlng = (dlng * 180.0) / (_A / sqrtmagic * math.cos(radlat) * _PI)
    return lat + dlat, lng + dlng


def gcj02_to_wgs84(lat: float, lng: float) -> tuple[float, float]:
    """High-precision iterative GCJ-02 -> WGS-84 conversion (~0.01m accuracy)."""
    if _out_of_china(lat, lng):
        return lat, lng
    w_lat, w_lng = lat, lng
    for _ in range(3):
        g_lat, g_lng = wgs84_to_gcj02(w_lat, w_lng)
        w_lat += lat - g_lat
        w_lng += lng - g_lng
    return w_lat, w_lng


def convert_arrays_gcj02_to_wgs84(
    lats: np.ndarray, lngs: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    out_lat = lats.copy()
    out_lng = lngs.copy()
    valid = ~(np.isnan(lats) | np.isnan(lngs))
    for i in np.where(valid)[0]:
        out_lat[i], out_lng[i] = gcj02_to_wgs84(float(lats[i]), float(lngs[i]))
    return out_lat, out_lng


def convert_arrays_wgs84_to_gcj02(
    lats: np.ndarray, lngs: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    """Reverse rectification for tools like sync-igpsport that double-offset WGS-84."""
    out_lat = lats.copy()
    out_lng = lngs.copy()
    valid = ~(np.isnan(lats) | np.isnan(lngs))
    for i in np.where(valid)[0]:
        out_lat[i], out_lng[i] = wgs84_to_gcj02(float(lats[i]), float(lngs[i]))
    return out_lat, out_lng


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def simplify_polyline(points: Sequence[tuple[float, float]], epsilon: float = 0.00012, max_points: int = 400) -> list[list[float]]:
    """Douglas-Peucker simplification returning [[lng, lat], ...] for GeoJSON/MapLibre."""
    if len(points) <= 2:
        return [[round(lng, 6), round(lat, 6)] for lat, lng in points]

    # Pre-stride huge arrays so recursion stays fast
    pts = list(points)
    if len(pts) > 5000:
        step = max(1, len(pts) // 2500)
        pts = pts[::step] + [pts[-1]]

    def _perp_dist(pt: tuple[float, float], start: tuple[float, float], end: tuple[float, float]) -> float:
        x0, y0 = pt
        x1, y1 = start
        x2, y2 = end
        dx, dy = x2 - x1, y2 - y1
        if dx == 0 and dy == 0:
            return math.hypot(x0 - x1, y0 - y1)
        return abs(dy * x0 - dx * y0 + x2 * y1 - y2 * x1) / math.hypot(dx, dy)

    def _dp(arr: list[tuple[float, float]], eps: float) -> list[tuple[float, float]]:
        if len(arr) <= 2:
            return arr
        max_d = 0.0
        idx = 0
        for i in range(1, len(arr) - 1):
            d = _perp_dist(arr[i], arr[0], arr[-1])
            if d > max_d:
                max_d = d
                idx = i
        if max_d > eps:
            left = _dp(arr[: idx + 1], eps)
            right = _dp(arr[idx:], eps)
            return left[:-1] + right
        return [arr[0], arr[-1]]

    simplified = _dp(pts, epsilon)
    if len(simplified) > max_points:
        step = max(1, len(simplified) // max_points)
        simplified = simplified[::step] + [simplified[-1]]

    return [[round(lng, 6), round(lat, 6)] for lat, lng in simplified]
