# 模块 09 需求文档：Settings (生理基准与系统设置)

* **模块编号**：09
* **导航标识**：`Settings` / `设置`
* **模块定位**：全系统的生理学基准参数中心与本地部署运维控制台。

---

## 1. 核心功能需求

### F9.1 随时间演变的生理基准档案 (Effective-Dated Physiological Profile)
* **历史快照机制**：支持录入并维护带有 `effective_date`（生效日期）的生理参数记录，确保重算历史数据时准确匹配当天的体能基准，而非全部套用最新值。
* **管理参数**：
  * **体重 (`weight_kg`)**、**静息心率 (`rhr`)**、**最大心率 (`max_hr`)**、**乳酸阈值心率 (`lthr`，用于无功率活动的 `hrTSS` 计算)**。
  * **功能阈值功率 (`ftp_w`)**、**临界功率 (`cp_w`)**、**无氧做功储备 (`w_prime_j`)**。
* **区间百分比自定义**：支持自定义功率 7 区间（Coggan 模型）与心率 5 区间的百分比边界。

### F9.2 本地数据目录、地图与摄入策略配置
* **文件路径配置**：查看与配置本地自动监听文件夹路径（`inbox_dir`）、原始归档路径（`raw_dir`）及离线矢量底图 `.pmtiles` 文件路径。
* **GCJ-02 坐标系白名单配置**：维护已知导出火星坐标的国内 App/设备来源白名单（如行者、黑鸟、Keep 等自定义关键字匹配规则），命中白名单时入库自动执行 GCJ-02 → WGS-84 纠偏，未命中则默认信任标准 WGS-84。
* **双源融合检测策略设置**：配置默认主设备优先级（如 `Garmin > Wahoo > 迈金 > iGPSPORT > Apple Watch`）及双录重叠活动检测时间窗口阈值（默认 `±10 分钟`），用于后台自动发现重叠记录并在 `Data` 列表高亮提示一键融合。

### F9.3 本地运维与数据管理
* **全量指标重算 (`Rebuild All Metrics`)**：当用户补录了半年前的 FTP / LTHR 变化记录、修改区间边界或更新算法后，一键后台基于不可变原始归档重新计算所有历史活动的 NP/IF/TSS（含 `hrTSS`）、W' Balance、自动爬坡与山头聚类及 PMC 曲线。
* **存储占用监控与全量备份**：实时显示 SQLite 数据库体积、Parquet 时序目录体积与原始归档体积，支持一键打包下载 `./labolab_data/` 全量快照压缩包。

---

## 2. 数据结构规范

### 2.1 SQLite 表结构：`physiological_profiles` & `system_settings`
```sql
CREATE TABLE physiological_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    effective_date DATE NOT NULL UNIQUE,
    weight_kg REAL NOT NULL,
    ftp_w REAL NOT NULL,
    cp_w REAL,
    w_prime_j REAL DEFAULT 20000,
    max_hr INTEGER,
    lthr INTEGER,
    rhr INTEGER,
    power_zones_json TEXT, -- 自定义7区间上限百分比 [55, 75, 90, 105, 120, 150, 999]
    hr_zones_json TEXT,    -- 自定义5区间上限百分比 [68, 83, 94, 105, 999]
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE system_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```
