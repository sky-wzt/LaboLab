from __future__ import annotations

import io
import os
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import fitdecode
import pytest
from fastapi.testclient import TestClient
from fit_tool.fit_file_builder import FitFileBuilder
from fit_tool.profile.messages.file_id_message import FileIdMessage
from fit_tool.profile.messages.record_message import RecordMessage
from fit_tool.profile.messages.session_message import SessionMessage
from fit_tool.profile.profile_type import FileType, Manufacturer, Sport


def _make_synthetic_fit(start_dt: datetime, duration_sec: int = 300) -> bytes:
    builder = FitFileBuilder(auto_define=True)
    fid = FileIdMessage()
    fid.type = FileType.ACTIVITY
    fid.manufacturer = Manufacturer.GARMIN.value
    fid.product = 1
    fid.time_created = int(start_dt.timestamp() * 1000)
    builder.add(fid)

    base_lat = 40.0600
    base_lng = 116.1000
    dist = 0.0
    alt = 100.0
    for s in range(duration_sec):
        rec = RecordMessage()
        rec.timestamp = int((start_dt + timedelta(seconds=s)).timestamp() * 1000)
        rec.position_lat = base_lat + s * 0.00005
        rec.position_long = base_lng + s * 0.00004
        dist += 7.0
        alt += 0.35  # steady climb (~5% grade, >100m gain)
        rec.distance = dist
        rec.altitude = alt
        rec.speed = 7.0
        rec.power = 260 if (s % 60) < 40 else 180
        rec.heart_rate = 152 + (s % 10)
        rec.cadence = 88
        builder.add(rec)

    sess = SessionMessage()
    sess.sport = Sport.CYCLING
    sess.total_elapsed_time = float(duration_sec)
    sess.total_timer_time = float(duration_sec)
    sess.total_distance = dist
    builder.add(sess)

    return builder.build().to_bytes()


def _make_synthetic_gpx(start_dt: datetime, duration_sec: int = 120) -> bytes:
    pts = []
    for s in range(duration_sec):
        t = (start_dt + timedelta(seconds=s)).strftime("%Y-%m-%dT%H:%M:%SZ")
        lat = 39.98 + s * 0.00006
        lng = 116.32 + s * 0.00005
        ele = 50.0 + s * 0.1
        pts.append(
            f'<trkpt lat="{lat:.6f}" lon="{lng:.6f}"><ele>{ele:.1f}</ele><time>{t}</time>'
            f'<extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>145</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>'
        )
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<gpx version="1.1" creator="Xingzhe App" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">'
        '<trk><name>晨练测试 GPX</name><trkseg>' + "".join(pts) + "</trkseg></trk></gpx>"
    )
    return xml.encode("utf-8")


@pytest.fixture()
def client(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("LABOLAB_DATA_DIR", str(tmp_path / "labolab_data"))
    from app.deps import reset_db_instance

    reset_db_instance()
    from app.main import create_app

    app = create_app()
    with TestClient(app) as c:
        yield c
    reset_db_instance()


def test_health_and_seeds(client: TestClient):
    from app.config import APP_VERSION

    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["version"] == APP_VERSION

    # Test AES-256-GCM vault credential storage
    sg = client.put("/api/integrations/garmin", json={"region": "cn", "personal_api_key": "GCDC_test_key"})
    assert sg.status_code == 200
    assert sg.json()["encrypted"] == "AES-256-GCM"
    si = client.put("/api/integrations/icu", json={"athlete_id": "i999", "api_key": "icu_secret_key"})
    assert si.status_code == 200
    st = client.get("/api/integrations/status").json()
    assert st["garmin"]["configured"] is True and st["garmin"]["region"] == "cn"
    assert st["icu"]["configured"] is True and st["icu"]["athlete_id"] == "i999"

    workouts = client.get("/api/workouts").json()
    assert len(workouts) == 12
    assert any("Sweet Spot" in w["title"] for w in workouts)


def test_fit_upload_dedup_slice_and_gcj02(client: TestClient):
    start_dt = datetime(2026, 5, 10, 7, 30, 0, tzinfo=timezone.utc)
    fit_bytes = _make_synthetic_fit(start_dt, duration_sec=360)

    r1 = client.post("/api/activities/upload", files=[("files", ("ride1.fit", fit_bytes, "application/octet-stream"))])
    assert r1.status_code == 200
    res1 = r1.json()["results"][0]
    assert res1["status"] == "ingested"
    act_id = res1["activity_id"]

    # Duplicate upload should be caught by ingested_files
    r2 = client.post("/api/activities/upload", files=[("files", ("ride1_copy.fit", fit_bytes, "application/octet-stream"))])
    assert r2.json()["results"][0]["status"] == "duplicate"

    # Detail & streams & 1Hz brush slice
    detail = client.get(f"/api/activities/{act_id}").json()
    assert detail["tss_source"] == "power"
    assert detail["normalized_power"] > 200
    assert detail["coord_corrected"] == 0
    assert len(detail["climbs"]) >= 1

    streams = client.get(f"/api/activities/{act_id}/streams?max_points=200").json()
    assert streams["count"] == 200

    sl = client.get(f"/api/activities/{act_id}/slice?start_sec=60&end_sec=240").json()
    assert sl["duration_sec"] == 181
    assert sl["avg_power"] > 200
    assert sl["vam"] > 500

    # Reversible 3-mode GPS rectification (gcj02_to_wgs84, wgs84_to_gcj02, wgs84)
    lat_before = detail["start_lat"]
    t_on = client.post(f"/api/activities/{act_id}/gcj02", json={"coord_mode": "gcj02_to_wgs84"})
    assert t_on.status_code == 200
    detail_on = client.get(f"/api/activities/{act_id}").json()
    assert detail_on["coord_mode"] == "gcj02_to_wgs84"
    assert abs(detail_on["start_lat"] - lat_before) > 0.0005

    t_rev = client.post(f"/api/activities/{act_id}/gcj02", json={"coord_mode": "wgs84_to_gcj02"})
    assert t_rev.status_code == 200
    detail_rev = client.get(f"/api/activities/{act_id}").json()
    assert detail_rev["coord_mode"] == "wgs84_to_gcj02"
    assert (detail_rev["start_lat"] - lat_before) * (detail_on["start_lat"] - lat_before) < 0

    t_off = client.post(f"/api/activities/{act_id}/gcj02", json={"coord_mode": "wgs84"})
    assert t_off.status_code == 200
    detail_off = client.get(f"/api/activities/{act_id}").json()
    assert abs(detail_off["start_lat"] - lat_before) < 1e-5

    # v0.2.0: ICU-style single-ride analysis, Fitness, and Geo APIs
    analysis = client.get(f"/api/activities/{act_id}/analysis").json()
    assert len(analysis["intervals"]) >= 1
    assert "60" in analysis["power_curve"]["activity_mmp"]

    fit_sum = client.get("/api/fitness/summary?days=90&sport_scope=cycling").json()
    assert len(fit_sum["pmc_series"]) >= 30
    assert fit_sum["phenotype"]["archetype"]

    fit_well = client.get("/api/fitness/wellness?days=30").json()
    assert "readiness" in fit_well

    geo_routes = client.get("/api/geo/routes").json()
    assert geo_routes["count"] == 1
    geo_climbs = client.get("/api/geo/climbs").json()
    assert len(geo_climbs["climbs"]) >= 1
    annual = client.get("/api/geo/annual-report?year=2026").json()
    assert annual["summary"]["ride_count"] == 1


def test_gpx_whitelist_and_hrtss(client: TestClient):
    start_dt = datetime(2026, 5, 11, 8, 0, 0, tzinfo=timezone.utc)
    gpx_bytes = _make_synthetic_gpx(start_dt, duration_sec=180)
    r = client.post("/api/activities/upload", files=[("files", ("xingzhe_ride.gpx", gpx_bytes, "application/gpx+xml"))])
    res = r.json()["results"][0]
    assert res["status"] == "ingested"
    detail = client.get(f"/api/activities/{res['activity_id']}").json()
    assert detail["coord_corrected"] == 1  # Matched Xingzhe whitelist
    assert detail["tss_source"] == "hr"
    assert detail["tss"] > 0


def test_dsl_calendar_copy_and_exporters(client: TestClient):
    dsl = 'Warmup\n- 10m ramp 50-70%\n\nMain 3x\n- 4m 115% @95rpm "顶住"\n- 3m 50%\n\nCooldown\n- 5m 55-60%'
    p = client.post("/api/workouts/parse-dsl", json={"dsl_text": dsl}).json()
    assert p["errors"] == []
    assert p["duration_sec"] == 600 + 3 * (240 + 180) + 300
    assert p["estimated_tss"] > 30
    # Verify ramp vs steady range distinction
    steps = p["steps_json"]["steps"]
    assert steps[0]["kind"] == "ramp"
    assert steps[2]["kind"] == "steady" and steps[2]["power_low"] == 55 and steps[2]["power_high"] == 60

    # Export ZWO
    zwo = client.post("/api/workouts/export/zwo", json={"title": "VO2 Test", "dsl_text": dsl})
    assert zwo.status_code == 200
    assert b"<IntervalsT" in zwo.content and b"<Warmup" in zwo.content

    # Export FIT Workout & validate binary with fitdecode
    fit_resp = client.post("/api/workouts/export/fit", json={"title": "VO2 Test", "dsl_text": dsl, "tolerance_pct": 3})
    assert fit_resp.status_code == 200
    names = []
    with fitdecode.FitReader(io.BytesIO(fit_resp.content)) as reader:
        for frame in reader:
            if isinstance(frame, fitdecode.FitDataMessage):
                names.append(frame.name)
    assert "workout" in names and "workout_step" in names

    # Calendar create & copy week with intensity scale
    monday = date(2026, 5, 11)
    next_monday = monday + timedelta(days=7)
    c1 = client.post(
        "/api/calendar/items",
        json={"target_date": monday.isoformat(), "item_type": "workout", "title": "周一 VO2", "dsl_text": dsl},
    )
    assert c1.status_code == 200
    orig_tss = c1.json()["planned_tss"]

    cp = client.post(
        "/api/calendar/weeks/copy",
        json={
            "source_week_start": monday.isoformat(),
            "target_week_start": next_monday.isoformat(),
            "intensity_scale": 1.05,
        },
    )
    assert cp.status_code == 200
    assert cp.json()["copied_count"] == 1

    cal = client.get(
        f"/api/calendar/range?start={monday.isoformat()}&end={(next_monday + timedelta(days=6)).isoformat()}"
    ).json()
    assert len(cal["items"]) == 2
    assert cal["items"][1]["planned_tss"] > orig_tss
    assert len(cal["weekly_rollups"]) == 2


def test_morton_eftp_min_duration_and_persistence(client: TestClient):
    from app.engine.metrics import estimate_eftp_morton

    sample_mmp = {
        "5": 920.0,
        "60": 480.0,
        "180": 365.0,
        "300": 325.0,
        "600": 285.0,
        "1200": 260.0,
        "3600": 210.0,
    }
    r_3m = estimate_eftp_morton(sample_mmp, min_duration_sec=180)
    r_20m = estimate_eftp_morton(sample_mmp, min_duration_sec=1200)
    assert r_3m["source_duration_sec"] == 180
    assert r_3m["eftp"] > r_20m["eftp"]
    assert r_20m["source_duration_sec"] == 1200
    assert 240.0 <= r_20m["eftp"] <= 255.0
    assert "300" in r_3m["model_curve"] and r_3m["w_prime_j"] > 0

    # Persist custom min duration in system_settings and verify /api/fitness/summary respects it
    p = client.patch("/api/settings/system", json={"settings": {"eftp_min_duration_sec": 300}})
    assert p.status_code == 200
    s_default = client.get("/api/fitness/summary").json()
    assert s_default["eftp_detail"]["min_duration_sec"] == 300
    s_override = client.get("/api/fitness/summary?eftp_min_duration=480").json()
    assert s_override["eftp_detail"]["min_duration_sec"] == 480
