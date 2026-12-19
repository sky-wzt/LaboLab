# Changelog

All notable changes to **Labolab** are documented in this file.

## [0.1.1] - 2026-12-19

### Added
- **03 · 数据分析工作台（Intervals.icu 风格）**：
  - 多泳道同步遥测图（功率 / W' Balance / 心率 / 踏频 / 海拔）、时间/距离 X 轴切换、1s/3s/10s/30s 平滑、框选任意区间 1Hz 精确切片、自动间歇段落检测（`WORK`/`RECOVERY`）、单次骑行 MMP 对比 90 天 & 历史最佳（PR 徽章）、功率 7 区间与心率 5 区间分布、双向回写 Intervals.icu。
  - 单次骑行轨迹升级为高德城市肌理底图（支持黑金高定 / 简约灰 / 卫星实景 + 街道标注开关）。
- **04 · 体能与恢复分析（Fitness & Wellness）**：
  - 可缩放 PMC 曲线 + 未来 30 天预测虚线、周度 7 区间堆叠图、多窗口 MMP（`W` / `W/kg`）、四维车手类型雷达图 + eFTP。
  - 自适应 HRV 趋势（6 图层开关）、Garmin 身体电量峰值/低谷悬浮胶囊 + 压力图、睡眠 4 阶段堆叠柱状图。
- **05 · 轨迹热力图与年度海报工坊（Geo）**：
  - 完整融合高德国内极速底图（7 套 City-Map 城市肌理调色 + 街道标注开关）与 Strava 256 色阶像素热力叠加引擎（7 套热力色带 + 热力/线条切换 + 亮度/透明度滑块 + 偏好持久化）。
  - 侧边栏迷你 SVG 轨迹缩略图、搜索排序、悬停高亮预览、流动虚线聚光灯 + 绿起/红终呼吸光晕 + 三态 GPS 坐标纠偏。
  - 爬坡排行榜、年度报告及 Route Matrix / 艺术轨迹海报工坊。
- **01 · 概览页 & 云端同步**：
  - 14 天融合恢复卡片、官方 Garmin Connect Personal API（国区/国际）+ Intervals.icu API 一键同步、AES-256-GCM 本地加密凭证库。
- **桌面端与自动更新**：
  - Electron 原生桌面外壳、官方品牌图标、语言包精简、内置 `electron-updater` 一键自动更新。

### Fixed
- 修复 Garmin `.fit` 文件传感器缺失值（`None`）导致活动解析跳过的问题。
- 修复 Garmin 同步期间 SQLite `database is locked` 自锁问题。

---

## [0.1.0] - 2026-12-19

### Added
- 初版 Local-First 骑行数据实验室架构（FastAPI + SQLite + PyArrow Parquet + React/Vite/Tailwind/ECharts）。
- `01 · Overview`、`02 · Calendar`（周/月计划、Workout DSL 编辑器与 `.fit`/`.zwo` 导出）、`03 · Data`、与 `09 · Settings`。
