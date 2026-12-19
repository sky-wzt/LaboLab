"""Seed 12 classic built-in cycling workouts on first launch (PRD v2.1)."""
from __future__ import annotations

import json

from app.db.database import Database
from app.engine.workout_dsl import estimate_workout_load, parse_dsl

BUILTIN_WORKOUTS: list[tuple[str, str, str]] = [
    (
        "Active Recovery 45m",
        "recovery",
        "Warmup\n- 10m ramp 45-55% \"轻松踩踏唤醒\"\n\nSteady\n- 30m 50-55% @90rpm \"保持极低张力\"\n\nCooldown\n- 5m ramp 55-45%",
    ),
    (
        "Z2 Endurance 60m",
        "endurance",
        "Warmup\n- 10m ramp 50-65% \"渐进热身\"\n\nMain Set\n- 45m 65-72% @88rpm \"稳态有氧耐力\"\n\nCooldown\n- 5m ramp 65-50%",
    ),
    (
        "Z2 Endurance 90m",
        "endurance",
        "Warmup\n- 10m ramp 50-68%\n\nMain Set\n- 75m 65-72% @88rpm \"注意每30分钟补水补碳\"\n\nCooldown\n- 5m ramp 65-48%",
    ),
    (
        "Tempo 3x15m",
        "tempo",
        "Warmup\n- 10m ramp 50-75%\n\nTempo Intervals 3x\n- 15m 82% @85rpm \"稳定节奏巡航\"\n- 5m 55% \"放松恢复\"\n\nCooldown\n- 5m ramp 60-45%",
    ),
    (
        "Sweet Spot 2x20m",
        "sweetspot",
        "Warmup\n- 10m ramp 50-75% \"充分热身\"\n- 3m 85%\n- 2m 55%\n\nSweet Spot 2x\n- 20m 88-92% @90rpm \"甜区高性价比有氧强化\"\n- 5m 55% \"完全放松\"\n\nCooldown\n- 5m ramp 60-45%",
    ),
    (
        "Sweet Spot 3x15m",
        "sweetspot",
        "Warmup\n- 10m ramp 50-75%\n\nSweet Spot 3x\n- 15m 90% @90rpm \"保持踏频稳定\"\n- 4m 55%\n\nCooldown\n- 5m ramp 60-45%",
    ),
    (
        "Threshold 2x20m FTP",
        "threshold",
        "Warmup\n- 12m ramp 50-80%\n- 3m 55%\n\nThreshold 2x\n- 20m 100% @90rpm \"乳酸阈值巡航，控制呼吸\"\n- 5m 55% \"积极恢复\"\n\nCooldown\n- 5m ramp 60-45%",
    ),
    (
        "Over-Unders 3x12m",
        "threshold",
        "Warmup\n- 10m ramp 50-75%\n\nSet 1 3x\n- 2m 105% \"超阈值拉升\"\n- 2m 92% \"阈值下清除乳酸\"\n\nRecovery\n- 5m 50%\n\nSet 2 3x\n- 2m 105%\n- 2m 92%\n\nRecovery\n- 5m 50%\n\nSet 3 3x\n- 2m 105%\n- 2m 92%\n\nCooldown\n- 5m ramp 60-45%",
    ),
    (
        "VO2Max 4x4m",
        "vo2max",
        "Warmup\n- 10m ramp 50-75% \"循序渐进热身\"\n- 2m 90%\n- 3m 55%\n\nVO2Max 4x\n- 4m 115% @95rpm \"高踏频顶住，拉满摄氧\"\n- 3m 50% \"深度恢复准备下一组\"\n\nCooldown\n- 6m ramp 60-45%",
    ),
    (
        "VO2Max Gorby 5x5m",
        "vo2max",
        "Warmup\n- 10m ramp 50-75%\n- 3m 55%\n\nGorby 5x\n- 5m 110% @95rpm \"经典高强度间歇\"\n- 5m 55% \"充分恢复\"\n\nCooldown\n- 5m ramp 60-45%",
    ),
    (
        "Micro-Intervals 30/30s (2x10)",
        "sprint",
        "Warmup\n- 10m ramp 50-75%\n\nBlock 1 10x\n- 30s 125% @100rpm \"快踩爆发\"\n- 30s 55% \"立即回落\"\n\nRest\n- 5m 50%\n\nBlock 2 10x\n- 30s 125% @100rpm\n- 30s 55%\n\nCooldown\n- 5m ramp 60-45%",
    ),
    (
        "20-Min FTP Test",
        "test",
        "Warmup\n- 10m ramp 50-70%\n- 5m 110% \"开肺预耗无氧\"\n- 10m 55% \"完全恢复准备测试\"\n\nFTP Test\n- 20m freeride \"20分钟全力均匀输出，均值×0.95估算FTP\"\n\nCooldown\n- 10m ramp 55-45%",
    ),
]


def seed_builtin_workouts(db: Database) -> None:
    profile = db.get_effective_profile()
    ftp_w = float(profile.get("ftp_w") or 250.0)
    with db.connect() as conn:
        cnt = conn.execute("SELECT COUNT(*) AS c FROM workouts_library WHERE is_builtin = 1").fetchone()["c"]
        if cnt > 0:
            return
        for title, category, dsl in BUILTIN_WORKOUTS:
            steps_doc, _ = parse_dsl(dsl)
            est = estimate_workout_load(steps_doc, ftp_w)
            conn.execute(
                """
                INSERT INTO workouts_library
                (title, category, is_builtin, dsl_text, steps_json, duration_sec, estimated_np, estimated_if, estimated_tss)
                VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)
                """,
                (
                    title,
                    category,
                    dsl,
                    json.dumps(steps_doc, ensure_ascii=False),
                    est["duration_sec"],
                    est["estimated_np"],
                    est["estimated_if"],
                    est["estimated_tss"],
                ),
            )
