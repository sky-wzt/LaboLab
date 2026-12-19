# 模块 03 需求文档：Data (数据中枢与单/多次骑行实验室)

* **模块编号**：03
* **导航标识**：`Data` / `数据`
* **模块定位**：全系统的数据入口与核心分析工作台，涵盖后台自动摄入清洗、半自动双源融合、活动管理总表、单次骑行深度实验室、多次横向对比及战报/数据导出。

---

## 1. 核心功能需求

### F3.1 后台数据摄入、多运动兼容与双源融合清洗引擎
* **多渠道导入**：
  * **目录监听 (Watchdog)**：后台守护进程实时监控 `/data/inbox/` 目录（支持 iCloud/坚果云/Syncthing 同步目录），发现新 `.fit` / `.gpx` / `.tcx` 文件后 5 秒内自动解析入库，源文件归档至 `/data/raw/YYYY/MM/`。
  * **Web 端批量拖拽上传**：支持页面直接拖入多份文件，实时显示解析进度。
  * **开源同步脚本桥接**：预留 CLI 接口挂载 Garmin/Strava/迈金个人导出脚本定时拉取数据。
* **独立文件指纹去重 (`ingested_files`)**：
  * 所有入库文件均计算 `SHA-256` 并登记至独立的 `ingested_files` 表。即使原记录后续被双源融合替换或被用户软删除，其哈希仍保留在去重表中，彻底避免 Watchdog 或重复导入再次建档。
* **坐标系防误纠偏策略（GCJ-02 → WGS-84）**：
  * **默认信任标准 WGS-84**：不做盲目地理围栏自动纠偏，避免 Garmin / Wahoo / 迈金 / iGPSPORT 等标准 GPS 码表轨迹发生偏移。
  * **白名单自动转换 + 可逆手动开关**：仅当文件元数据命中 `Settings` 中配置的“国内火星坐标 App/设备白名单”时自动执行 GCJ-02 → WGS-84 转换；同时在单次详情页提供**“一键火星坐标反纠偏 / 还原”**按钮（基于不可变原始归档重新生成 Parquet 坐标并更新 `coord_corrected` 状态），支持随时可逆修正。
* **无功率计与多运动兼容 (Power TSS / hrTSS)**：
  * 骑行活动存在功率流时，计算标准 `NP / IF / Power TSS`（`tss_source = 'power'`）。
  * 骑行无功率计、或手表导入的**跑步 (`running`) / 其他运动 (`other`)** 活动，若有心率流且 `Settings` 已配置 `LTHR`（及 `RHR`/`MaxHR`），自动降级计算 **`hrTSS`**（`tss_source = 'hr'`），确保日常通勤与交叉训练负荷不丢失。
* **半自动双设备传感器融合 (Semi-Auto Merge Engine)**：
  * **后台自动检测与高亮提示**：新活动入库后，自动检索同类型且开始时间在 `±10 分钟` 窗口内（可在 `Settings` 调整）的重叠活动。发现疑似双录（如 `Garmin 码表记录功率` + `Apple Watch 记录心率`）时，在 `Data` 列表顶部与对应活动卡片高亮提示**“发现双录，一键智能融合”**，同时保留列表手动勾选两条记录发起融合的入口。
  * **用户确认后执行融合**：自动按设备优先级确定主轴（允许用户预览并切换主副源），计算互相关时间偏移（对齐表头秒级误差），将副源心率等缺失传感器按 1Hz 线性插值填充至主序列，使用 `fit-tool` 生成合并后的标准 `.fit` 归档，重新计算 `EF` 与 `Pa:Hr`，并将两条原活动标记为 `merged`（不再计入总里程、PMC 与车库聚合），原文件哈希保留在 `ingested_files` 中。

### F3.2 活动管理总表 (Activity List)
* 支持按年份、月份、运动类型（户外骑行 / 室内骑行台 / 比赛 / 跑步 / 其他）、关联车辆、关键词及 TSS 区间过滤；顶部展示待确认的“双录合并提示条”。
* 每行高密度展示：日期、运动类型图标、标题、关联车辆、距离、爬升、移动时间、均功 / NP、IF、TSS（带功率/`hrTSS` 来源标记）、效率因子 (EF) 及计划达标状态。

### F3.3 单次骑行深度实验室 (Single-Ride Lab)
* **核心指标头牌**：距离、移动时间、均速、累计爬升、Avg Power、标准化功率 (NP)、强度系数 (IF)、TSS（及来源标记）、变异性指数 ($VI = NP / \text{AvgP}$)、效率因子 ($EF = NP / \text{AvgHR}$)、有氧解耦率 ($Pa:Hr$，对比前后半程 EF 衰退百分比)。
* **多轴联动图表与“任意区间框选分析”**：
  * X 轴支持切换`时间`或`距离`；Y 轴支持自由叠加**功率（1s/3s/10s/30s 平滑切换）、心率、海拔、速度、踏频、W' Balance 能量槽**（采用 Skiba 微分模型 1Hz 递推，若未设 `CP` 则回退使用当天 `FTP` 快照）。若关联了日历课表，底层渲染计划功率阶梯半透明阴影。
  * **LTTB 动态降采样 + 框选高精聚合**：全局视图抽稀至 1,500 点保证 60fps；鼠标拖拽框选任意片段（如某段爬坡），侧边栏实时向后端请求该区间的 **1Hz 原始点位**（PyArrow 毫秒级读取 Parquet）并刷新局部指标：**区间均功、NP、功体比 (W/kg)、平均爬升速度 (VAM, m/h)、平均坡度 (%)、均心率**。
* **单场轨迹动态染色 & 区间分布**：
  * 迷你地图与图表双向光标联动，轨迹支持按速度/功率/心率/坡度染色；地图角落提供可逆的“GCJ-02 火星坐标纠偏 / 还原”快捷开关。
  * 功率 7 区间与心率 5 区间停留时长柱状图 + 本次 MMP 峰值曲线与历史巅峰对比。
* **右上角快捷导出组 (Action Bar)**：
  * **生成透明水印战报卡**：所见即所得勾选指标与路线轮廓，一键复制 PNG 到剪贴板或下载透明底 PNG / 暗黑极客长图。
  * **标准化数据导出**：导出清洗合并后的标准 `.fit`（由 `fit-tool` + 校验层生成）、`.gpx` 或含完整计算列的 `.csv`。

### F3.4 多次骑行横向对比实验室 (Multi-Ride Comparison)
* **触发方式**：在活动列表勾选 `2 ~ 4` 场历史记录点击“横向对比”，或在单次详情页点击“与历史相似训练对比”。
* **KPI 差异矩阵**：选定一场作为 Baseline，并排展示其余场次的绝对值及涨跌差值（重点对比同功率下的心率下降/EF 提升）。
* **多曲线同轴叠加**：支持按**已用时间对齐**（对比同款间歇课表）、**累计距离对齐**或**完成度 0-100% 对齐**，叠加对比平滑功率、心率与 W' Balance 曲线。
* **区间分布与单次 MMP 并列对比**：直观对比不同场次的功率区间时间分配差异。

---

## 2. 数据结构规范

### 2.1 SQLite 表结构：`ingested_files` & `activities`
```sql
CREATE TABLE ingested_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_hash TEXT NOT NULL UNIQUE,
    original_filename TEXT NOT NULL,
    raw_file_path TEXT NOT NULL,
    activity_id INTEGER REFERENCES activities(id) ON DELETE SET NULL,
    ingest_status TEXT NOT NULL DEFAULT 'active', -- 'active', 'merged_source', 'deleted'
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE activities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_hash TEXT NOT NULL UNIQUE,
    raw_file_path TEXT NOT NULL,
    parquet_file_path TEXT NOT NULL,
    title TEXT NOT NULL,
    sport_type TEXT NOT NULL DEFAULT 'cycling', -- 'cycling', 'running', 'other'
    activity_type TEXT NOT NULL DEFAULT 'outdoor_cycling', -- 'outdoor_cycling', 'indoor_trainer', 'race', 'running', 'other'
    record_status TEXT NOT NULL DEFAULT 'active', -- 'active', 'merged', 'deleted'
    device_name TEXT,
    coord_corrected BOOLEAN NOT NULL DEFAULT 0, -- 是否已执行 GCJ-02 -> WGS-84 纠偏
    merged_from_json TEXT, -- 双源融合时记录原活动 ID 数组，如 "[12, 13]"
    start_time DATETIME NOT NULL,
    elapsed_time_sec INTEGER NOT NULL,
    moving_time_sec INTEGER NOT NULL,
    distance_m REAL NOT NULL DEFAULT 0,
    elevation_gain_m REAL NOT NULL DEFAULT 0,
    elevation_loss_m REAL NOT NULL DEFAULT 0,
    avg_speed_mps REAL DEFAULT 0,
    max_speed_mps REAL DEFAULT 0,
    avg_power REAL,
    normalized_power REAL,
    max_power REAL,
    intensity_factor REAL,
    tss REAL,
    tss_source TEXT NOT NULL DEFAULT 'none', -- 'power', 'hr', 'none'
    variability_index REAL,
    efficiency_factor REAL,
    aerobic_decoupling_pct REAL,
    avg_hr INTEGER,
    max_hr INTEGER,
    avg_cadence INTEGER,
    calories_kj REAL,
    ftp_snapshot REAL, -- 活动当天的生理基准快照
    weight_snapshot REAL,
    gear_bike_id INTEGER REFERENCES bikes(id) ON DELETE SET NULL,
    route_cluster_id INTEGER REFERENCES routes(id) ON DELETE SET NULL,
    start_lat REAL,
    start_lng REAL,
    bbox_min_lat REAL,
    bbox_max_lat REAL,
    bbox_min_lng REAL,
    bbox_max_lng REAL,
    simplified_polyline TEXT, -- Douglas-Peucker 抽稀后的 GeoJSON 坐标串
    mmp_json TEXT, -- 预计算的本场峰值功率字典 {"5": 820, "60": 450, "300": 340, "1200": 295}
    zones_json TEXT, -- 功率7区间与心率5区间停留秒数统计
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_activities_start_time ON activities(start_time);
CREATE INDEX idx_activities_status_sport ON activities(record_status, sport_type);
CREATE INDEX idx_activities_bike_date ON activities(gear_bike_id, start_time);
```

### 2.2 Parquet 1Hz 时序文件规范 (`parquet/YYYY/act_<id>.parquet`)
* `timestamp` (`int64`, Unix 秒级时间戳)
* `elapsed_sec` (`int32`, 相对开始秒数)
* `lat` (`float64`, WGS-84 纬度，可空)
* `lng` (`float64`, WGS-84 经度，可空)
* `altitude` (`float32`, 滤波后海拔米)
* `distance` (`float32`, 累计距离米)
* `speed` (`float32`, 瞬时速度 m/s)
* `power` (`int16`, 瞬时功率 W，可空)
* `heart_rate` (`uint8`, 瞬时心率 bpm，可空)
* `cadence` (`uint8`, 瞬时踏频 rpm，可空)
* `lr_balance` (`float32`, 左腿功率百分比，可空)
* `temperature` (`float32`, 环境温度 °C，可空)
* `w_prime_bal` (`float32`, 实时剩余无氧做功储备 J)
