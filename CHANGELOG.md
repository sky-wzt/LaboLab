# Changelog

All notable changes to **Labolab** are documented in this file.

## [0.2.0] - 2026-12-19

### Added
- **03 · Data Analysis Workbench (Intervals.icu-style)**:
  - Synchronized multi-lane telemetry charts (Power / W' Balance / HR / Cadence / Altitude) with Time & Distance X-axis toggle and 1s / 3s / 10s / 30s smoothing.
  - Drag-to-brush 1Hz exact slice statistics, auto-detected `WORK` / `RECOVERY` intervals table (click to highlight), activity MMP vs 90-day & All-Time Best with PR badges, 7-zone Power & 5-zone HR distribution charts, and two-way sync editing back to Intervals.icu.
- **04 · Fitness & Wellness**:
  - Zoomable PMC curve (CTL / ATL / TSB) with 30-day dashed projection, weekly 7-zone minutes/percentage breakdown, multi-window MMP (`W` / `W/kg`), and 4-axis Rider Phenotype Radar + eFTP.
  - Adaptive HRV trend with 6 layer toggles, Garmin Body Battery peak/valley floating capsules + stress overlay, and 4-stage Sleep stacked bar chart.
- **05 · Geo Heatmap & Annual Poster Studio**:
  - Full-history MapLibre interactive route heatmap with spotlight highlight and 3-mode GPS coordinate rectification (`wgs84` / `gcj02_to_wgs84` / `wgs84_to_gcj02`).
  - Climb Archive leaderboard and Annual Report with Route Matrix / Collage art poster generator (5 palettes, transparent PNG export, adjustable handwritten watermark).
- **01 · Overview**:
  - 14-day fused Recovery card (Body Battery floating peak/valley capsules + HRV mini trend) and one-click unified Garmin + Intervals.icu cloud sync.

### Fixed
- Handled `None` sensor dropouts (`0xFFFF`) in Garmin `.fit` files during parsing so affected rides (e.g., Dec 2026 activities) import cleanly.
- Eliminated SQLite `database is locked` self-deadlock during Garmin multi-day wellness sync.

---

## [0.1.1] - 2026-12-19

### Added
- Native Windows Electron desktop shell (`Labolab.exe`) with frameless dark titlebar, splash screen, official brand icon, and Chromium locale pruning.
- Official **Garmin Connect Personal API** (`cn` / `global`) & **Intervals.icu API** integration with AES-256-GCM local encrypted credential vault.
- In-app one-click auto-updater (`electron-updater` backed by GitHub Releases) in `09 · Settings`.
- Reversible 3-mode GPS coordinate rectification (`wgs84` / `gcj02_to_wgs84` / `wgs84_to_gcj02`).

---

## [0.1.0] - 2026-12-19

### Added
- Initial Local-First cycling laboratory architecture (FastAPI + SQLite + PyArrow Parquet + React/Vite/Tailwind/ECharts/MapLibre).
- `01 · Overview`, `02 · Calendar` (Mon–Sun planner, Workout DSL parser & visual builder, `.fit` / `.zwo` export), `03 · Data` (`.fit`/`.gpx` ingestion with SHA-256 deduplication & watchdog inbox), and `09 · Settings` (effective-dated physiological profiles).
- Web / Docker deployment scripts (`packaging/start-web.bat`, `packaging/Dockerfile`, `packaging/docker-compose.yml`).
