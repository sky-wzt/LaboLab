"""Workout DSL Parser, Formatter, 1Hz Target Expander & Load Estimator (PRD v2.1).

Strictly distinguishes:
- `ramp 50-70%` or `ramp 150-240W` -> ramp step
- `65-75%` or `200-220W` -> steady target range (center value used for ERG / TSS)
- `115%` or `280W` -> single-value steady target
- `Z1`..`Z7` -> mapped to user's power zones as steady range
- `freeride` -> free ride step
- `@95rpm` / `@90-100rpm` -> optional cadence target
- `"cue text"` -> optional cue text
- Section header ending with `Nx` (e.g. `Main Set 4x` or `4x`) -> single-level repeat block
"""
from __future__ import annotations

import copy
import re
from typing import Any

import numpy as np

from app.engine.metrics import compute_np, compute_power_tss

DURATION_TOKEN_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(h|m|s)", re.IGNORECASE)
REPEAT_HEADER_RE = re.compile(r"^(?:(.*?)\s+)?(\d+)x\s*$", re.IGNORECASE)
CUE_RE = re.compile(r'"([^"]*)"')
CADENCE_RE = re.compile(r"@(\d+)(?:-(\d+))?\s*rpm", re.IGNORECASE)
RAMP_RE = re.compile(r"\bramp\s+(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*(%|w)(?=\s|$)", re.IGNORECASE)
RANGE_RE = re.compile(r"(?<!\S)(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*(%|w)(?=\s|$)", re.IGNORECASE)
SINGLE_RE = re.compile(r"(?<!\S)(\d+(?:\.\d+)?)\s*(%|w)(?=\s|$)", re.IGNORECASE)
ZONE_RE = re.compile(r"\bZ([1-7])\b", re.IGNORECASE)

DEFAULT_ZONE_BOUNDS = [55, 75, 90, 105, 120, 150, 200]


def _parse_duration_sec(token: str) -> int | None:
    matches = DURATION_TOKEN_RE.findall(token)
    if not matches:
        return None
    # Ensure entire token was consumed by duration pairs
    rebuilt = "".join(f"{v}{u}" for v, u in matches)
    if rebuilt.lower() != token.replace(" ", "").lower():
        return None
    total = 0.0
    for val_s, unit in matches:
        val = float(val_s)
        u = unit.lower()
        if u == "h":
            total += val * 3600.0
        elif u == "m":
            total += val * 60.0
        else:
            total += val
    sec = int(round(total))
    return sec if sec > 0 else None


def parse_dsl(
    dsl_text: str,
    power_zones: list[float] | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Parse DSL text into standard `steps_json` schema. Returns (schema_dict, errors)."""
    zones = list(power_zones or DEFAULT_ZONE_BOUNDS)
    if len(zones) < 7:
        zones = DEFAULT_ZONE_BOUNDS

    root_steps: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []
    current_repeat: dict[str, Any] | None = None
    step_counter = 0

    def _flush_repeat() -> None:
        nonlocal current_repeat
        if current_repeat is not None:
            if current_repeat["steps"]:
                root_steps.append(current_repeat)
            current_repeat = None

    lines = (dsl_text or "").splitlines()
    for line_no, raw_line in enumerate(lines, start=1):
        line = raw_line.strip()
        if not line or line.startswith("#") or line.startswith("//"):
            _flush_repeat()
            continue

        if not line.startswith("-"):
            _flush_repeat()
            m_rep = REPEAT_HEADER_RE.match(line)
            if m_rep:
                rep_name = (m_rep.group(1) or "Intervals").strip()
                rep_count = int(m_rep.group(2))
                if rep_count < 1 or rep_count > 100:
                    errors.append({"line": line_no, "message": f"重复次数 {rep_count}x 超出范围 (1~100)"})
                else:
                    step_counter += 1
                    current_repeat = {
                        "id": f"r{step_counter}",
                        "kind": "repeat",
                        "repeat_count": rep_count,
                        "name": rep_name,
                        "steps": [],
                    }
            # Otherwise treat as plain section header comment (e.g., Warmup / Cooldown)
            continue

        # Parse step line starting with '-'
        body = line[1:].strip()
        if not body:
            errors.append({"line": line_no, "message": "空步骤行"})
            continue

        cue: str | None = None
        m_cue = CUE_RE.search(body)
        if m_cue:
            cue = m_cue.group(1).strip()
            body = (body[: m_cue.start()] + " " + body[m_cue.end() :]).strip()

        cad_low: int | None = None
        cad_high: int | None = None
        m_cad = CADENCE_RE.search(body)
        if m_cad:
            cad_low = int(m_cad.group(1))
            cad_high = int(m_cad.group(2)) if m_cad.group(2) else cad_low
            body = (body[: m_cad.start()] + " " + body[m_cad.end() :]).strip()

        parts = body.split()
        if not parts:
            errors.append({"line": line_no, "message": "缺少时长与目标强度"})
            continue

        dur_sec = _parse_duration_sec(parts[0])
        if dur_sec is None:
            errors.append({"line": line_no, "message": f"无法解析时长: '{parts[0]}'（示例: 10m, 30s, 1h15m）"})
            continue

        target_str = " ".join(parts[1:]).strip()
        if not target_str:
            errors.append({"line": line_no, "message": "缺少目标强度（如 75%、ramp 50-70%、freeride）"})
            continue

        step_counter += 1
        step_id = f"s{step_counter}"
        step: dict[str, Any] | None = None

        if "freeride" in target_str.lower():
            step = {"id": step_id, "kind": "freeride", "duration_sec": dur_sec}
        elif m_ramp := RAMP_RE.search(target_str):
            u = "pct_ftp" if m_ramp.group(3) == "%" else "watts"
            step = {
                "id": step_id,
                "kind": "ramp",
                "duration_sec": dur_sec,
                "target_unit": u,
                "power_start": float(m_ramp.group(1)),
                "power_end": float(m_ramp.group(2)),
            }
        elif m_rng := RANGE_RE.search(target_str):
            u = "pct_ftp" if m_rng.group(3) == "%" else "watts"
            lo, hi = float(m_rng.group(1)), float(m_rng.group(2))
            if lo > hi:
                lo, hi = hi, lo
            step = {
                "id": step_id,
                "kind": "steady",
                "duration_sec": dur_sec,
                "target_unit": u,
                "power_low": lo,
                "power_high": hi,
            }
        elif m_sgl := SINGLE_RE.search(target_str):
            u = "pct_ftp" if m_sgl.group(2) == "%" else "watts"
            v = float(m_sgl.group(1))
            step = {
                "id": step_id,
                "kind": "steady",
                "duration_sec": dur_sec,
                "target_unit": u,
                "power_low": v,
                "power_high": v,
            }
        elif m_z := ZONE_RE.search(target_str):
            z_idx = int(m_z.group(1)) - 1
            lo = 40.0 if z_idx == 0 else float(zones[z_idx - 1])
            hi = min(float(zones[z_idx]), 180.0)
            step = {
                "id": step_id,
                "kind": "steady",
                "duration_sec": dur_sec,
                "target_unit": "pct_ftp",
                "power_low": lo,
                "power_high": hi,
            }
        else:
            errors.append({"line": line_no, "message": f"无法解析目标强度: '{target_str}'"})
            continue

        if cad_low is not None:
            step["cadence_low"] = cad_low
            step["cadence_high"] = cad_high
        if cue:
            step["cue"] = cue

        if current_repeat is not None:
            current_repeat["steps"].append(step)
        else:
            root_steps.append(step)

    _flush_repeat()
    return {"version": 1, "steps": root_steps}, errors


def _format_dur(sec: int) -> str:
    if sec >= 3600 and sec % 3600 == 0:
        return f"{sec // 3600}h"
    if sec >= 3600 and sec % 60 == 0:
        return f"{sec // 3600}h{(sec % 3600) // 60}m"
    if sec >= 60 and sec % 60 == 0:
        return f"{sec // 60}m"
    if sec > 60:
        return f"{sec // 60}m{sec % 60}s"
    return f"{sec}s"


def _fmt_num(v: float) -> str:
    return str(int(round(v))) if abs(v - round(v)) < 1e-6 else f"{v:.1f}"


def _format_single_step(step: dict[str, Any]) -> str:
    dur = _format_dur(int(step["duration_sec"]))
    kind = step["kind"]
    unit = "%" if step.get("target_unit", "pct_ftp") == "pct_ftp" else "W"
    if kind == "freeride":
        tgt = "freeride"
    elif kind == "ramp":
        tgt = f"ramp {_fmt_num(step['power_start'])}-{_fmt_num(step['power_end'])}{unit}"
    else:
        lo, hi = float(step["power_low"]), float(step["power_high"])
        tgt = f"{_fmt_num(lo)}{unit}" if abs(lo - hi) < 1e-6 else f"{_fmt_num(lo)}-{_fmt_num(hi)}{unit}"

    cad = ""
    if step.get("cadence_low") is not None:
        cl, ch = int(step["cadence_low"]), int(step.get("cadence_high") or step["cadence_low"])
        cad = f" @{cl}rpm" if cl == ch else f" @{cl}-{ch}rpm"

    cue = f' "{step["cue"]}"' if step.get("cue") else ""
    return f"- {dur} {tgt}{cad}{cue}"


def format_dsl(steps_doc: dict[str, Any]) -> str:
    lines: list[str] = []
    for item in steps_doc.get("steps", []):
        if item.get("kind") == "repeat":
            if lines:
                lines.append("")
            name = item.get("name") or "Intervals"
            lines.append(f"{name} {int(item.get('repeat_count', 1))}x")
            for sub in item.get("steps", []):
                lines.append(_format_single_step(sub))
            lines.append("")
        else:
            lines.append(_format_single_step(item))
    return "\n".join(lines).strip()


def scale_steps_intensity(steps_doc: dict[str, Any], scale: float) -> dict[str, Any]:
    """Scale workout power targets by `scale` (e.g. 1.05 for +5% intensity)."""
    doc = copy.deepcopy(steps_doc)
    if abs(scale - 1.0) < 1e-6:
        return doc

    def _scale_step(s: dict[str, Any]) -> None:
        if s.get("kind") == "repeat":
            for sub in s.get("steps", []):
                _scale_step(sub)
        elif s.get("kind") == "ramp":
            s["power_start"] = round(float(s["power_start"]) * scale, 1)
            s["power_end"] = round(float(s["power_end"]) * scale, 1)
        elif s.get("kind") == "steady":
            s["power_low"] = round(float(s["power_low"]) * scale, 1)
            s["power_high"] = round(float(s["power_high"]) * scale, 1)

    for item in doc.get("steps", []):
        _scale_step(item)
    return doc


def expand_steps_1hz(steps_doc: dict[str, Any], ftp_w: float) -> tuple[np.ndarray, list[dict[str, Any]]]:
    """Expand steps_json into 1Hz target watts array + flattened visual blocks."""
    watts_chunks: list[np.ndarray] = []
    flat_blocks: list[dict[str, Any]] = []
    cursor_sec = 0

    def _to_watts(val: float, unit: str) -> float:
        return (val / 100.0) * ftp_w if unit == "pct_ftp" else val

    def _emit_step(s: dict[str, Any]) -> None:
        nonlocal cursor_sec
        dur = max(1, int(s.get("duration_sec", 60)))
        kind = s.get("kind", "steady")
        unit = s.get("target_unit", "pct_ftp")
        if kind == "freeride":
            w_start = w_end = 0.55 * ftp_w
            arr = np.full(dur, w_start, dtype=np.float64)
            pct_start = pct_end = 55.0
        elif kind == "ramp":
            w_start = _to_watts(float(s["power_start"]), unit)
            w_end = _to_watts(float(s["power_end"]), unit)
            arr = np.linspace(w_start, w_end, dur, dtype=np.float64)
            pct_start = (w_start / ftp_w) * 100.0 if ftp_w > 0 else 0.0
            pct_end = (w_end / ftp_w) * 100.0 if ftp_w > 0 else 0.0
        else:
            lo = float(s.get("power_low", 65.0))
            hi = float(s.get("power_high", lo))
            mid = (lo + hi) / 2.0
            w_start = w_end = _to_watts(mid, unit)
            arr = np.full(dur, w_start, dtype=np.float64)
            pct_start = pct_end = (w_start / ftp_w) * 100.0 if ftp_w > 0 else 0.0

        watts_chunks.append(arr)
        flat_blocks.append(
            {
                "start_sec": cursor_sec,
                "end_sec": cursor_sec + dur,
                "duration_sec": dur,
                "kind": kind,
                "watts_start": round(w_start, 1),
                "watts_end": round(w_end, 1),
                "pct_start": round(pct_start, 1),
                "pct_end": round(pct_end, 1),
                "cadence_low": s.get("cadence_low"),
                "cadence_high": s.get("cadence_high"),
                "cue": s.get("cue"),
            }
        )
        cursor_sec += dur

    for item in steps_doc.get("steps", []):
        if item.get("kind") == "repeat":
            count = max(1, int(item.get("repeat_count", 1)))
            for _ in range(count):
                for sub in item.get("steps", []):
                    _emit_step(sub)
        else:
            _emit_step(item)

    if not watts_chunks:
        return np.array([], dtype=np.float64), []
    return np.concatenate(watts_chunks), flat_blocks


def estimate_workout_load(steps_doc: dict[str, Any], ftp_w: float) -> dict[str, Any]:
    watts_1hz, blocks = expand_steps_1hz(steps_doc, ftp_w)
    dur_sec = int(len(watts_1hz))
    if dur_sec == 0:
        return {
            "duration_sec": 0,
            "estimated_np": 0.0,
            "estimated_if": 0.0,
            "estimated_tss": 0.0,
            "blocks": [],
        }
    np_val = compute_np(watts_1hz) or 0.0
    if_val, tss_val = compute_power_tss(np_val, dur_sec, ftp_w)
    return {
        "duration_sec": dur_sec,
        "estimated_np": round(np_val, 1),
        "estimated_if": round(if_val or 0.0, 3),
        "estimated_tss": round(tss_val or 0.0, 1),
        "blocks": blocks,
    }
