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


def test_cycling_subtypes_and_reclassify(client: TestClient):
    from app.engine.fit_parser import classify_activity_type

    assert classify_activity_type(raw_sport="cycling", sub_sport="road", has_gps=True) == ("cycling", "road_cycling")
    assert classify_activity_type(raw_sport="cycling", sub_sport="mountain", has_gps=True) == ("cycling", "mountain_biking")
    assert classify_activity_type(raw_sport="cycling", sub_sport="gravel_cycling", has_gps=True) == ("cycling", "gravel_cycling")
    assert classify_activity_type(raw_sport="cycling", sub_sport="indoor_cycling", has_gps=False) == ("cycling", "indoor_trainer")
    assert classify_activity_type(raw_sport="VirtualRide", device_name="Zwift", has_gps=True) == ("cycling", "virtual_ride")
    assert classify_activity_type(raw_sport="Ride", title="周一通勤上班", has_gps=True, is_commute=True) == ("cycling", "commute_cycling")
    assert classify_activity_type(raw_sport="Ride", title="林道山地越野", has_gps=True) == ("cycling", "mountain_biking")
    assert classify_activity_type(raw_sport="EBikeRide", has_gps=True) == ("cycling", "ebike_ride")

    start_dt = datetime(2026, 6, 1, 7, 0, 0, tzinfo=timezone.utc)
    fit_bytes = _make_synthetic_fit(start_dt, duration_sec=240)
    up = client.post("/api/activities/upload", files=[("files", ("sub_test.fit", fit_bytes, "application/octet-stream"))])
    assert up.status_code == 200
    act_id = up.json()["results"][0]["activity_id"]

    # Manual PATCH subtype + filter + facets
    p = client.patch(f"/api/activities/{act_id}", json={"activity_type": "mountain_biking"})
    assert p.status_code == 200

    res = client.get("/api/activities?activity_type=mountain_biking").json()
    assert len(res["activities"]) == 1
    assert res["activities"][0]["activity_type"] == "mountain_biking"
    assert res["activities"][0]["sport_type"] == "cycling"
    assert any(f["value"] == "mountain_biking" and f["count"] == 1 for f in res["facets"]["activity_types"])

    # Reclassify endpoint should succeed cleanly
    rc = client.post("/api/activities/reclassify")
    assert rc.status_code == 200
    assert rc.json()["total"] == 1


def test_dual_source_fusion_merge_unmerge_and_batch(client: TestClient):
    # Upload two overlapping activities 90 seconds apart (FIT with power + GPX with HR)
    t0 = datetime(2026, 7, 1, 7, 0, 0, tzinfo=timezone.utc)
    fit_bytes = _make_synthetic_fit(t0, duration_sec=240)
    gpx_bytes = _make_synthetic_gpx(t0 + timedelta(seconds=90), duration_sec=240)

    r_fit = client.post("/api/activities/upload", files=[("files", ("bike_comp.fit", fit_bytes, "application/octet-stream"))])
    r_gpx = client.post("/api/activities/upload", files=[("files", ("watch_rec.gpx", gpx_bytes, "application/gpx+xml"))])
    id_a = r_fit.json()["results"][0]["activity_id"]
    id_b = r_gpx.json()["results"][0]["activity_id"]

    # Detect overlap pair
    ov = client.get("/api/activities/overlaps").json()
    assert ov["count"] == 1
    pair = ov["pairs"][0]
    assert {pair["activity_a"]["id"], pair["activity_b"]["id"]} == {id_a, id_b}
    assert pair["recommended"]["power_source"] == id_a

    # Merge single pair
    mg = client.post(
        "/api/activities/merge",
        json={
            "activity_a_id": id_a,
            "activity_b_id": id_b,
            "power_source": id_a,
            "hr_source": id_b,
            "title": "合肥市 融合骑行",
            "activity_type": "road_cycling",
        },
    )
    assert mg.status_code == 200
    fused_id = mg.json()["activity_id"]

    # Active list should now have only 1 fused activity and 0 overlaps
    lst = client.get("/api/activities").json()
    assert len(lst["activities"]) == 1
    assert lst["activities"][0]["id"] == fused_id
    assert lst["activities"][0]["title"] == "合肥市 融合骑行"
    assert lst["overlap_alerts"] == []

    # Fused detail should have merged_from metadata and fused streams
    det = client.get(f"/api/activities/{fused_id}").json()
    assert det["merged_from"]["source_ids"] == [id_a, id_b]
    assert det["avg_power"] is not None and det["avg_power"] > 150

    # Re-uploading original FIT should still be deduplicated (ingest_status='merged')
    dup = client.post("/api/activities/upload", files=[("files", ("bike_comp_again.fit", fit_bytes, "application/octet-stream"))])
    assert dup.json()["results"][0]["status"] == "duplicate"

    # Unmerge should reversibly restore both original activities
    unm = client.post(f"/api/activities/{fused_id}/unmerge")
    assert unm.status_code == 200
    assert set(unm.json()["restored_ids"]) == {id_a, id_b}
    assert client.get("/api/activities/overlaps").json()["count"] == 1

    # Batch smart merge should merge the restored pair in one click
    bm = client.post("/api/activities/merge-batch", json={})
    assert bm.status_code == 200
    assert bm.json()["merged_count"] == 1
    assert client.get("/api/activities/overlaps").json()["count"] == 0


def test_record_trainer_session(client: TestClient):
    samples = [
        {
            "elapsed_sec": i,
            "power": 210.0 + (i % 10),
            "heart_rate": 148.0 + (i % 5),
            "cadence": 88.0,
            "speed_mps": 9.2,
            "distance_m": i * 9.2,
        }
        for i in range(60)
    ]
    r = client.post(
        "/api/activities/record-trainer",
        json={
            "title": "Wahoo ERG 实测",
            "device_name": "KICKR CORE + TICKR",
            "activity_type": "indoor_trainer",
            "samples": samples,
        },
    )
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "saved"
    assert body["normalized_power"] > 200
    assert body["avg_hr"] >= 148
    det = client.get(f"/api/activities/{body['activity_id']}").json()
    assert det["activity_type"] == "indoor_trainer"
    assert det["sport_type"] == "cycling"


def test_garage_bikes_wear_and_replace(client: TestClient):
    # First call auto-seeds default road bike with 10 exploded slots
    g = client.get("/api/garage/bikes").json()
    assert len(g["bikes"]) == 1
    bike = g["bikes"][0]
    assert len(bike["components"]) == 10
    chain = next(c for c in bike["components"] if c["slot_name"] == "chain")

    # Add historical offset & verify wear percentage calculation
    p = client.patch(
        f"/api/garage/components/{chain['id']}",
        json={"brand_model": "Shimano Dura-Ace CN-M9100", "initial_offset": 2700.0, "threshold_value": 3000.0},
    )
    assert p.status_code == 200
    g2 = client.get("/api/garage/bikes").json()
    chain2 = next(c for c in g2["bikes"][0]["components"] if c["slot_name"] == "chain")
    assert chain2["used_km"] >= 2700.0
    assert chain2["wear_pct"] >= 90.0
    assert chain2["health"] == "critical"

    # Replace chain -> old retired, new starts at 0 km
    rep = client.post(
        f"/api/garage/components/{chain['id']}/replace",
        json={"brand_model": "KMC DLC12", "threshold_value": 3500.0},
    )
    assert rep.status_code == 200
    g3 = client.get("/api/garage/bikes").json()
    assert len(g3["bikes"][0]["retired_components"]) == 1
    chain3 = next(c for c in g3["bikes"][0]["components"] if c["slot_name"] == "chain")
    assert chain3["brand_model"] == "KMC DLC12"
    assert chain3["used_km"] == 0.0


def test_toolbox_fit_doctor(client: TestClient):
    start_dt = datetime(2026, 8, 1, 6, 30, 0, tzinfo=timezone.utc)
    fit_bytes = _make_synthetic_fit(start_dt, duration_sec=180)
    r = client.post(
        "/api/toolbox/fit-doctor",
        files=[("file", ("doctor_test.fit", fit_bytes, "application/octet-stream"))],
    )
    assert r.status_code == 200
    body = r.json()
    assert body["crc_ok"] is True
    assert body["resampled_1hz_count"] >= 180
    assert body["coverage"]["power"] > 90.0
    assert len(body["issues"]) >= 1


def test_toolbox_route_combine(client: TestClient):
    t1 = datetime(2026, 8, 2, 7, 0, 0, tzinfo=timezone.utc)
    t2 = datetime(2026, 8, 2, 9, 0, 0, tzinfo=timezone.utc)
    gpx1 = _make_synthetic_gpx(t1, duration_sec=120)
    gpx2 = _make_synthetic_gpx(t2, duration_sec=120)

    # 1. Preview
    r_prev = client.post(
        "/api/toolbox/route-combine",
        files=[
            ("files", ("part1.gpx", gpx1, "application/gpx+xml")),
            ("files", ("part2.gpx", gpx2, "application/gpx+xml")),
        ],
        data={"title": "环巢湖拼接路线", "mode": "stitch_continuous", "action": "preview"},
    )
    assert r_prev.status_code == 200
    prev = r_prev.json()
    assert prev["segment_count"] == 2
    assert prev["summary"]["duration_sec"] >= 230

    # 2. Export Strava GPX
    r_gpx = client.post(
        "/api/toolbox/route-combine",
        files=[
            ("files", ("part1.gpx", gpx1, "application/gpx+xml")),
            ("files", ("part2.gpx", gpx2, "application/gpx+xml")),
        ],
        data={"title": "环巢湖拼接路线", "mode": "stitch_continuous", "action": "export_gpx"},
    )
    assert r_gpx.status_code == 200
    assert b"<gpx" in r_gpx.content and b"<trkpt" in r_gpx.content

    # 3. Direct Ingest into Labolab
    r_ing = client.post(
        "/api/toolbox/route-combine",
        files=[
            ("files", ("part1.gpx", gpx1, "application/gpx+xml")),
            ("files", ("part2.gpx", gpx2, "application/gpx+xml")),
        ],
        data={"title": "环巢湖拼接路线", "mode": "stitch_continuous", "action": "ingest"},
    )
    assert r_ing.status_code == 200
    assert r_ing.json()["status"] == "ingested"


def test_v020_activity_deep_analytics_intervals_clean_and_extract(client: TestClient):
    start_dt = datetime(2026, 9, 10, 7, 0, 0, tzinfo=timezone.utc)
    # 720s synthetic ride with work/recovery & power/HR/cadence
    fit_bytes = _make_synthetic_fit(start_dt, duration_sec=720)
    up = client.post(
        "/api/activities/upload",
        files=[("files", ("deep_test.fit", fit_bytes, "application/octet-stream"))],
    )
    assert up.status_code == 200
    act_id = up.json()["results"][0]["activity_id"]

    # 1. Deep analysis v2
    an = client.get(f"/api/activities/{act_id}/analysis?exclude_warmup_pct=0.05")
    assert an.status_code == 200
    body = an.json()
    assert len(body["power_histogram"]) > 0
    assert len(body["hr_histogram"]) > 0
    assert len(body["cumulative_hr"]) > 0
    assert body["decoupling_detail"]["available"] is True
    assert body["quadrant"]["available"] is True
    assert "coasting_pct" in body["extended_metrics"]
    assert "tid_type" in body["extended_metrics"]

    # 2. Save custom intervals & verify persistence, then reset
    sv = client.put(
        f"/api/activities/{act_id}/intervals",
        json={
            "intervals": [
                {"type": "WORK", "label": "热身", "start_sec": 0, "end_sec": 299},
                {"type": "WORK", "label": "主间歇", "start_sec": 300, "end_sec": 719},
            ]
        },
    )
    assert sv.status_code == 200
    assert sv.json()["count"] == 2
    an2 = client.get(f"/api/activities/{act_id}/analysis").json()
    assert an2["is_custom_intervals"] is True
    assert an2["intervals"][1]["label"] == "主间歇"

    # 3. Reverse-extract workout to library
    ex = client.post(f"/api/activities/{act_id}/extract-workout", json={"title": "实测反提取课表"})
    assert ex.status_code == 200
    assert ex.json()["id"] > 0
    assert "主间歇" in ex.json()["dsl_text"]

    # 4. Clean spike / ignore parts
    cl = client.post(
        f"/api/activities/{act_id}/clean",
        json={
            "fix_power_spikes": True,
            "max_power_w": 1200,
            "ignore_parts": [{"start_sec": 10, "end_sec": 20, "channels": ["power"]}],
        },
    )
    assert cl.status_code == 200
    assert cl.json()["stats"]["ignored_seconds"] >= 10


def test_v020_calendar_events_dual_ftp_seasons_and_wellness_checkin(client: TestClient):
    # 1. Dual FTP (outdoor + indoor)
    pr = client.post(
        "/api/settings/profiles",
        json={
            "effective_date": "2026-09-01",
            "weight_kg": 66.5,
            "ftp_w": 270,
            "indoor_ftp_w": 255,
            "lthr": 174,
            "max_hr": 192,
            "rhr": 49,
        },
    )
    assert pr.status_code == 200
    profs = client.get("/api/settings/profiles").json()
    assert profs[0]["indoor_ftp_w"] == 255

    # 2. Custom seasons
    ss = client.put(
        "/api/settings/seasons",
        json={"seasons": [{"name": "2026 秋季冲刺", "start": "2026-09-01", "end": "2026-11-30"}]},
    )
    assert ss.status_code == 200
    assert client.get("/api/settings/seasons").json()["seasons"][0]["name"] == "2026 秋季冲刺"

    # 3. Extended calendar events (race, sick, target) + wellness check-in
    c1 = client.post(
        "/api/calendar/items",
        json={"target_date": "2026-09-14", "item_type": "target", "title": "周负荷目标", "planned_tss": 450, "planned_duration_sec": 28800, "distance_target_km": 220},
    )
    assert c1.status_code == 200
    c2 = client.post(
        "/api/calendar/items",
        json={"target_date": "2026-09-16", "item_type": "sick", "title": "轻微感冒"},
    )
    assert c2.status_code == 200

    wc = client.put(
        "/api/fitness/wellness/2026-09-15",
        json={"weight_kg": 66.2, "resting_hr": 50, "hrv_ms": 72.5, "fatigue": 2, "soreness": 1, "mood": 1, "notes": "腿感轻快"},
    )
    assert wc.status_code == 200
    assert wc.json()["wellness"]["hrv_ms"] == 72.5

    cal = client.get("/api/calendar/range?start=2026-09-14&end=2026-09-20&sport_scope=cycling").json()
    assert "2026-09-15" in cal["wellness_by_date"]
    assert cal["weekly_rollups"][0]["target_tss"] == 450.0


def test_v020_power_curves_totals_and_compare(client: TestClient):
    t1 = datetime(2026, 9, 1, 7, 0, 0, tzinfo=timezone.utc)
    t2 = datetime(2026, 9, 8, 7, 0, 0, tzinfo=timezone.utc)
    b1 = _make_synthetic_fit(t1, duration_sec=600)
    b2 = _make_synthetic_fit(t2, duration_sec=600)
    id1 = client.post("/api/activities/upload", files=[("files", ("cmp1.fit", b1, "application/octet-stream"))]).json()["results"][0]["activity_id"]
    id2 = client.post("/api/activities/upload", files=[("files", ("cmp2.fit", b2, "application/octet-stream"))]).json()["results"][0]["activity_id"]

    # Multi-period & fatigued power curves
    pc = client.get("/api/fitness/power-curves?preload_kj=0&scope=all")
    assert pc.status_code == 200
    assert len(pc.json()["curves"]) >= 5
    assert pc.json()["coggan_profile"]["tier"] != ""

    pc_fat = client.get("/api/fitness/power-curves?preload_kj=50&scope=all")
    assert pc_fat.status_code == 200

    # Totals + TID + monthly stats
    tot = client.get("/api/analytics/totals?start=2026-09-01&end=2026-09-30").json()
    assert tot["summary"]["activity_count"] == 2
    assert len(tot["monthly"]) == 1
    assert "tid_type" in tot["tid"]

    # Period compare
    cp = client.get("/api/analytics/compare-periods?start_a=2026-09-01&end_a=2026-09-30&start_b=2025-09-01&end_b=2025-09-30").json()
    assert cp["period_a"]["activity_count"] == 2

    # 2-activity overlay compare
    ca = client.post("/api/analytics/compare-activities", json={"activity_ids": [id1, id2], "axis": "time"}).json()
    assert len(ca["activities"]) == 2
    assert len(ca["activities"][0]["streams"]["power"]) > 10

