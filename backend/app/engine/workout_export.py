"""Workout Exporters:
1. `.zwo` (Zwift XML) exporter
2. `.fit` Workout exporter via `fit-tool` with configurable ±% FTP tolerance band,
   ramp step splitting for bike computer compatibility, and round-trip validation via `fitdecode`.
"""
from __future__ import annotations

import io
import math
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from typing import Any

import fitdecode
from fit_tool.fit_file_builder import FitFileBuilder
from fit_tool.profile.messages.file_id_message import FileIdMessage
from fit_tool.profile.messages.workout_message import WorkoutMessage
from fit_tool.profile.messages.workout_step_message import WorkoutStepMessage
from fit_tool.profile.profile_type import (
    FileType,
    Intensity,
    Manufacturer,
    Sport,
    WorkoutStepDuration,
    WorkoutStepTarget,
)


def _to_pct_ftp(val: float, unit: str, ftp_w: float) -> float:
    if unit == "pct_ftp":
        return val / 100.0
    return (val / ftp_w) if ftp_w > 0 else 0.65


def export_zwo_bytes(
    title: str,
    steps_doc: dict[str, Any],
    ftp_w: float,
    description: str = "",
) -> bytes:
    root = ET.Element("workout_file")
    ET.SubElement(root, "author").text = "Labolab"
    ET.SubElement(root, "name").text = title
    ET.SubElement(root, "description").text = description or f"Exported from Labolab (FTP {int(round(ftp_w))}W)"
    ET.SubElement(root, "sportType").text = "bike"
    workout_el = ET.SubElement(root, "workout")

    def _add_cue(el: ET.Element, cue: str | None) -> None:
        if cue:
            ET.SubElement(el, "textevent", {"timeoffset": "0", "message": cue})

    def _add_cadence(attrs: dict[str, str], s: dict[str, Any]) -> None:
        if s.get("cadence_low") is not None:
            lo = int(s["cadence_low"])
            hi = int(s.get("cadence_high") or lo)
            attrs["Cadence"] = str(int(round((lo + hi) / 2)))

    def _emit_step(s: dict[str, Any]) -> None:
        dur = str(int(s.get("duration_sec", 60)))
        kind = s.get("kind", "steady")
        unit = s.get("target_unit", "pct_ftp")
        if kind == "freeride":
            el = ET.SubElement(workout_el, "FreeRide", {"Duration": dur, "FlatRoad": "1"})
            _add_cue(el, s.get("cue"))
        elif kind == "ramp":
            p_start = _to_pct_ftp(float(s["power_start"]), unit, ftp_w)
            p_end = _to_pct_ftp(float(s["power_end"]), unit, ftp_w)
            tag = "Warmup" if p_end >= p_start else "Cooldown"
            attrs = {"Duration": dur, "PowerLow": f"{p_start:.3f}", "PowerHigh": f"{p_end:.3f}"}
            _add_cadence(attrs, s)
            el = ET.SubElement(workout_el, tag, attrs)
            _add_cue(el, s.get("cue"))
        else:
            lo = float(s.get("power_low", 65.0))
            hi = float(s.get("power_high", lo))
            p = _to_pct_ftp((lo + hi) / 2.0, unit, ftp_w)
            attrs = {"Duration": dur, "Power": f"{p:.3f}"}
            _add_cadence(attrs, s)
            el = ET.SubElement(workout_el, "SteadyState", attrs)
            _add_cue(el, s.get("cue"))

    for item in steps_doc.get("steps", []):
        if item.get("kind") == "repeat":
            subs = item.get("steps", [])
            rep = int(item.get("repeat_count", 1))
            if (
                len(subs) == 2
                and subs[0].get("kind") == "steady"
                and subs[1].get("kind") == "steady"
            ):
                on_s, off_s = subs[0], subs[1]
                on_p = _to_pct_ftp(
                    (float(on_s["power_low"]) + float(on_s["power_high"])) / 2.0,
                    on_s.get("target_unit", "pct_ftp"),
                    ftp_w,
                )
                off_p = _to_pct_ftp(
                    (float(off_s["power_low"]) + float(off_s["power_high"])) / 2.0,
                    off_s.get("target_unit", "pct_ftp"),
                    ftp_w,
                )
                attrs = {
                    "Repeat": str(rep),
                    "OnDuration": str(int(on_s["duration_sec"])),
                    "OffDuration": str(int(off_s["duration_sec"])),
                    "OnPower": f"{on_p:.3f}",
                    "OffPower": f"{off_p:.3f}",
                }
                if on_s.get("cadence_low") is not None:
                    attrs["Cadence"] = str(int(on_s["cadence_low"]))
                if off_s.get("cadence_low") is not None:
                    attrs["CadenceResting"] = str(int(off_s["cadence_low"]))
                el = ET.SubElement(workout_el, "IntervalsT", attrs)
                _add_cue(el, on_s.get("cue"))
            else:
                for _ in range(rep):
                    for sub in subs:
                        _emit_step(sub)
        else:
            _emit_step(item)

    ET.indent(root, space="  ")
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)


def _watts_to_fit_custom_power(watts: float) -> int:
    """FIT specification: custom power values >= 1000 represent absolute watts + 1000."""
    return int(round(max(0.0, watts))) + 1000


def _build_power_step(
    index: int,
    duration_sec: int,
    watts_low: float | None,
    watts_high: float | None,
    intensity: Intensity,
    name: str | None = None,
) -> WorkoutStepMessage:
    msg = WorkoutStepMessage()
    msg.message_index = index
    msg.duration_type = WorkoutStepDuration.TIME
    msg.duration_time = float(max(1, duration_sec))
    msg.intensity = intensity
    if name:
        msg.workout_step_name = name[:24]

    if watts_low is None or watts_high is None:
        msg.target_type = WorkoutStepTarget.OPEN
    else:
        msg.target_type = WorkoutStepTarget.POWER
        msg.target_value = 0
        msg.custom_target_power_low = _watts_to_fit_custom_power(watts_low)
        msg.custom_target_power_high = _watts_to_fit_custom_power(watts_high)
    return msg


def export_fit_workout_bytes(
    title: str,
    steps_doc: dict[str, Any],
    ftp_w: float,
    tolerance_pct: float = 3.0,
    ramp_mode: str = "split_steps",
) -> bytes:
    """Generate a bike-computer compatible `.fit` Workout binary and validate via `fitdecode`."""
    fit_steps: list[WorkoutStepMessage] = []
    tol_watts = max(3.0, ftp_w * (max(0.0, tolerance_pct) / 100.0))

    def _to_w(v: float, u: str) -> float:
        return (v / 100.0) * ftp_w if u == "pct_ftp" else v

    def _append_step(s: dict[str, Any], default_intensity: Intensity = Intensity.ACTIVE) -> None:
        dur = max(1, int(s.get("duration_sec", 60)))
        kind = s.get("kind", "steady")
        unit = s.get("target_unit", "pct_ftp")
        cue = s.get("cue")

        if kind == "freeride":
            fit_steps.append(_build_power_step(len(fit_steps), dur, None, None, Intensity.ACTIVE, cue or "Free Ride"))
            return

        if kind == "ramp":
            w_start = _to_w(float(s["power_start"]), unit)
            w_end = _to_w(float(s["power_end"]), unit)
            inten = Intensity.WARMUP if w_end >= w_start else Intensity.COOLDOWN
            if ramp_mode == "split_steps" and dur >= 240:
                n_chunks = max(2, min(6, int(math.ceil(dur / 150.0))))
                chunk_dur = max(1, dur // n_chunks)
                rem = dur - chunk_dur * n_chunks
                for idx in range(n_chunks):
                    frac = (idx + 0.5) / n_chunks
                    w_mid = w_start + (w_end - w_start) * frac
                    d_i = chunk_dur + (rem if idx == n_chunks - 1 else 0)
                    fit_steps.append(
                        _build_power_step(
                            len(fit_steps),
                            d_i,
                            max(0.0, w_mid - tol_watts),
                            w_mid + tol_watts,
                            inten,
                            f"{'Warmup' if inten == Intensity.WARMUP else 'Cooldown'} {idx + 1}/{n_chunks}",
                        )
                    )
            else:
                lo_w, hi_w = min(w_start, w_end), max(w_start, w_end)
                fit_steps.append(_build_power_step(len(fit_steps), dur, lo_w, hi_w, inten, cue))
            return

        # Steady step
        lo_w = _to_w(float(s.get("power_low", 65.0)), unit)
        hi_w = _to_w(float(s.get("power_high", lo_w)), unit)
        if abs(hi_w - lo_w) < 1.0:
            lo_w = max(0.0, lo_w - tol_watts)
            hi_w = hi_w + tol_watts
        inten = Intensity.RECOVERY if ((lo_w + hi_w) / 2.0) < 0.62 * ftp_w else default_intensity
        fit_steps.append(_build_power_step(len(fit_steps), dur, lo_w, hi_w, inten, cue))

    for item in steps_doc.get("steps", []):
        if item.get("kind") == "repeat":
            subs = item.get("steps", [])
            rep = max(1, int(item.get("repeat_count", 1)))
            if not subs:
                continue
            start_idx = len(fit_steps)
            for sub in subs:
                _append_step(sub, Intensity.ACTIVE)
            if rep > 1:
                rep_msg = WorkoutStepMessage()
                rep_msg.message_index = len(fit_steps)
                rep_msg.duration_type = WorkoutStepDuration.REPEAT_UNTIL_STEPS_CMPLT
                rep_msg.duration_step = start_idx
                rep_msg.target_type = WorkoutStepTarget.OPEN
                rep_msg.repeat_steps = rep
                fit_steps.append(rep_msg)
        else:
            _append_step(item, Intensity.ACTIVE)

    builder = FitFileBuilder(auto_define=True, min_string_size=24)

    file_id = FileIdMessage()
    file_id.type = FileType.WORKOUT
    file_id.manufacturer = Manufacturer.DEVELOPMENT.value
    file_id.product = 1
    file_id.time_created = int(datetime.now(timezone.utc).timestamp() * 1000)
    file_id.serial_number = 20260101
    builder.add(file_id)

    workout_msg = WorkoutMessage()
    workout_msg.workout_name = title[:32]
    workout_msg.sport = Sport.CYCLING
    workout_msg.num_valid_steps = len(fit_steps)
    builder.add(workout_msg)

    for st in fit_steps:
        builder.add(st)

    fit_file = builder.build()
    raw_bytes = fit_file.to_bytes()

    # Lightweight validation round-trip via fitdecode
    step_count = 0
    with fitdecode.FitReader(io.BytesIO(raw_bytes)) as reader:
        for frame in reader:
            if isinstance(frame, fitdecode.FitDataMessage) and frame.name == "workout_step":
                step_count += 1
    if step_count != len(fit_steps):
        raise RuntimeError(f"FIT Workout 校验失败: 预期 {len(fit_steps)} 步，实际读回 {step_count} 步")

    return raw_bytes
