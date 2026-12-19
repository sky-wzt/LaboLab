# Labolab 产品总需求文档 (Master PRD v2.0)

* **项目名称**：Labolab (Your Cycling Data Laboratory)
* **文档版本**：v2.0 (Personal Local Edition — 架构与工程细节定稿)
* **部署形态**：纯个人本地部署（Self-Hosted / Local-First，单机或家庭 NAS Docker 一键运行，响应式 Web 端访问）
* **商业模式**：非营利、零订阅费、100% 数据主权与本地隐私安全

---

## 0. v1.9 → v2.0 关键细节定稿摘要

本版本基于工程评审，敲定了以下 9 项核心技术与业务边界：
1. **前端技术栈锁定**：`React + Vite + TypeScript + TailwindCSS + shadcn/ui`（与 `react-grid-layout` 原生契合）。
2. **`.fit` 读写分离方案**：解析采用 `fitdecode` / `garmin-fit-sdk`，写入采用 `fit-tool` + 自研轻量 Workout/Activity 编码校验层，确保码表与第三方软件兼容。
3. **Trainer 首要运行终端**：以 **Windows / macOS 桌面端 Chrome / Edge**（`localhost` 原生支持 Web Bluetooth）为首要零配置场景；局域网/Android Chrome 通过可选 Caddy 自签名 HTTPS 或 Tailscale HTTPS 支持（明确标注 iOS/iPadOS Safari 限制）。
4. **无功率与多运动兼容**：无功率计骑行自动降级计算 `hrTSS`（基于 LTHR）；跑步等非骑行活动支持归档与 `hrTSS` 计算；PMC 曲线支持 **`仅骑行 / 全运动`** 视图切换。
5. **坐标系防误纠偏策略**：默认信任标准 WGS-84，仅对命中已知国内 App/设备白名单的来源自动执行 GCJ-02 → WGS-84 转换，并在单次详情页提供可逆的“一键火星坐标反纠偏 / 还原”操作。
6. **双源融合与去重机制**：后台自动检测 `±10 分钟` 窗口内的重叠活动，在 `Data` 列表高亮提示“发现双录，一键智能融合”，由用户确认后执行；原文件 `SHA-256` 独立归档于 `ingested_files` 表防止重复入库。
7. **车库零件动态聚合**：零件里程与使用时长改为基于 `installed_date ~ retired_date` 期间所属车辆活动的**实时动态聚合 + `initial_offset`**，彻底杜绝改车/删记录/融合导致的脏数据。
8. **地理双层对比**：同时支持整场**经典路线聚类（Route Cluster）**与自动提取山头的**爬坡段聚类（Climb Segment）**，两者均支持历史排行与幽灵对比（Time Gap）。
9. **工具箱内置模块化注册表**：首批 5 款工具采用前后端内置模块化注册表统一构建，用户预设持久化至 `plugin_kv_store`，免去运行时动态加载外部脚本的复杂度。

---

## 1. 产品愿景与核心痛点

### 1.1 现状痛点
1. **设备多源割裂**：日常通勤/跑步使用智能手表（Apple Watch / 高驰 / 华为），户外拉练与室内骑行台使用专业码表（Garmin / 迈金 / iGPSPORT / Wahoo），数据分散在封闭生态中，总里程与体能负荷无法统一。
2. **双录重复与传感器缺失**：同时开启码表（记录功率、踏频）与手表（记录心率）时，同步至第三方平台会产生两条重复记录，且无法将两者的优势传感器数据自动合并。
3. **专业分析工具门槛高或昂贵**：免费软件（Strava 基础版、码表 App）仅展示均速、均功等表层数据；专业软件（TrainingPeaks、WKO5）按年订阅费用高昂，且界面复杂或仅限特定桌面平台。
4. **训练与复盘脱节**：课表制作（`.zwo`/`.fit`）、室内骑行台控制（ERG 控台）与户外赛后复盘分散在不同软件中，缺乏一体化的本地数据工作站。

### 1.2 产品定位
**Labolab** 是一个运行在个人本地环境中的**跨平台骑行数据中枢、智能骑行台控台与运动生理学分析工作站**。实现“一次配置、自动归档、室内直连、深度拆解、永久拥有”。

---

## 2. 全局导航架构与 9 大核心模块全景

系统采用暗黑极客风侧边栏导航（对标 Linear / Intervals.icu 信息密度），自上而下划分为三大功能分组、共 **9 个一级核心模块**（每个模块均配有独立子需求文档）：

| 导航序号 | 英文标识 | 中文名称 | 所属分组 | 核心职责与子文档索引 |
| :--- | :--- | :--- | :--- | :--- |
| **01** | **Overview** | **总览** | 核心分析与规划组 | *(默认首屏)* 自定义网格驾驶舱，自由拖拽拼装各模块微件与多套训练视图 → 详见 `modules/01_Overview_PRD.md` |
| **02** | **Calendar** | **日历** | 核心分析与规划组 | 月/周训练排期、结构化课表编辑器（`.fit`/`.zwo` 导出）、赛事标注、Plan vs Actual → 详见 `modules/02_Calendar_PRD.md` |
| **03** | **Data** | **数据** | 核心分析与规划组 | 文件监听/上传、半自动双源融合清洗、活动总表、单次实验室、多次横向对比、卡片与导出 → 详见 `modules/03_Data_PRD.md` |
| **04** | **Fitness** | **体能** | 核心分析与规划组 | PMC 体能疲劳曲线（含未来虚线预测与运动过滤）、全周期 MMP 峰值曲线、车手能力雷达 → 详见 `modules/04_Fitness_PRD.md` |
| **05** | **Geo** | **地理** | 核心分析与规划组 | 个人全局骑行热力图、经典路线与同山头爬坡段双层聚类、历史幽灵对比（Time Gap） → 详见 `modules/05_Geo_PRD.md` |
| **06** | **Trainer** | **骑行台** | 硬件实操与工具组 | 桌面端 Chrome/Edge Web Bluetooth 直连控台（FTMS/CPS/HRS）、ERG 执行今日日历课表、练完直接落库 → 详见 `modules/06_Trainer_PRD.md` |
| **07** | **Garage** | **车库** | 硬件实操与工具组 | 多车辆档案、链条/外胎/刹车片等零部件实例化动态里程追踪与保养预警 → 详见 `modules/07_Garage_PRD.md` |
| **08** | **Toolbox** | **工具箱** | 硬件实操与工具组 | 内置模块化注册表工具集（齿比矩阵、胎压推荐、爬坡时间模拟、补给计算、FIT 修复） → 详见 `modules/08_Toolbox_PRD.md` |
| **09** | **Settings** | **设置** | 系统底座 | 随时间演变的生理基准（FTP/CP/W'/LTHR/体重）、本地监听目录、GCJ-02 白名单与离线瓦片地图配置 → 详见 `modules/09_Settings_PRD.md` |

---

## 3. 端到端核心业务数据流 (Data Flow)

1. **数据摄入闭环**：
   * **户外骑行 / 多运动手表记录**：码表/手表文件通过本地目录监听（Watchdog）或 Web 拖拽进入 `Data` 模块 → 查询 `ingested_files` 校验 SHA-256 指纹防重 → 按白名单判断是否执行 GCJ-02 → WGS-84 纠偏 → 计算生理学指标（功率 TSS 优先，无功率降级 `hrTSS`）与自动爬坡分段及山头聚类 → 写入双层数据库 → 自动检测 `±10 分钟` 双录重叠并在列表提示一键智能融合 → 自动匹配 `Calendar` 当日计划课表 → `Garage` 通过动态聚合自动反映车辆与零件里程。
   * **室内训练**：在 `Calendar` 编排课表 → 打开 `Trainer` 模块通过桌面浏览器蓝牙直连智能骑行台（ERG 模式）执行课表 → 训练结束透传 `calendar_item_id`，一键由 `fit-tool` 生成标准 `.fit` 文件并直通上述入库管道，实现精确配对打勾。
2. **分析预测闭环**：
   * 历史活动每日 TSS（功率 TSS / `hrTSS`）与 `Calendar` 未来 30 天计划 TSS 共同驱动 `Fitness` 模块的 PMC 曲线（实线历史 + 虚线预测，支持仅骑行 / 全运动切换）。
   * 各模块核心指标通过聚合接口实时暴露为标准化微件（Widgets），供 `Overview` 驾驶舱自由拼装。

---

## 4. 系统技术架构与存储规范

### 4.1 轻量零运维技术栈
* **前端**：`React 18+` + `Vite` + `TypeScript` + `TailwindCSS` + `shadcn/ui` + `TanStack Query` + `Zustand` + `ECharts`（多轴高精度联动图）+ `MapLibre GL`（含 `pmtiles` 协议支持）+ `react-grid-layout`（总览自由网格）+ `Web Bluetooth API`（蓝牙控台）。
* **后端**：`Python 3.11+` (`FastAPI` + `SQLAlchemy` / `SQLite`) + **`.fit` 读写分离引擎**（`fitdecode` / `garmin-fit-sdk` 负责高兼容读取；`fit-tool` + 自研轻量 Workout/Activity 编码校验层负责写入）+ `numpy` / `pandas` / `pyarrow` / `scipy`（运动生理学与信号滤波计算）+ `duckdb`（跨活动大批量分析与全量重算）+ `watchdog`（文件系统实时监听）。
* **运行上下文与反向代理**：
  * **本机桌面运行（首选）**：访问 `http://localhost:<port>` 即可原生满足浏览器 Web Bluetooth 安全上下文，零证书配置。
  * **局域网 / NAS Docker 部署（可选增强）**：内置 Caddy 自动签发局域网自签名 HTTPS 证书（或配合 Tailscale HTTPS），支持局域网其他桌面端或 Android Chrome 访问蓝牙控台。

### 4.2 双层本地存储设计
所有数据严格收敛在单一挂载根目录 `./labolab_data/` 下，拷贝该文件夹即可完成冷备份或跨设备迁移：

| 存储层级 | 技术选型 | 存储内容 | 核心优势 |
| :--- | :--- | :--- | :--- |
| **元数据与业务层** | **SQLite** (`db/labolab.db`) | 活动汇总、已摄入文件去重表、时间轴生理基准、日历与课表、路线/山头聚类与爬坡段、车库零件实例、总览布局、工具键值配置。 | 单文件事务安全，支持复杂关系查询、动态聚合与秒级统计。 |
| **1Hz 时序流层** | **Parquet** (`parquet/YYYY/*.parquet`) + **PyArrow / DuckDB** | 每秒 1Hz 采样的原始传感器序列（时间戳、经纬度、海拔、功率、心率、踏频、左右平衡、温度、W' Balance）。 | 列式高压缩存储（体积约为原始 `.fit` 的 1/5）；单活动用 PyArrow 毫秒级切片读取，跨活动全量分析由 DuckDB 驱动。 |
| **原始文件归档** | 本地文件系统 (`raw/YYYY/MM/`) | 原始 `.fit` / `.gpx` / `.tcx` 文件及双源合并、骑行台生成的标准 `.fit` 文件。 | 原始数据不可篡改，支持算法升级或纠偏开关切换后无损重算（Re-process）。 |

---

## 5. 非功能性指标 (NFR)
* **单文件入库性能**：4 小时（约 14,400 个采样点）`.fit` 文件解析、指标计算、爬坡与山头识别及双层落库耗时 `< 1.5s`。
* **图表渲染性能**：单次详情页与 4 场多次对比图采用 LTTB 降采样至 1,500 点保证 60fps 交互；鼠标框选局部区间时动态加载 1Hz 原始点位，响应 `< 300ms`。
* **全局热力图性能**：基于入库时预生成的 Douglas-Peucker 抽稀轨迹，500+ 条历史轨迹全量叠加渲染首屏加载 `< 1.0s`。

---

## 6. 渐进式开发里程碑 (10 周路线图)
* **M1 (Week 1-2) 数据底座与解析引擎**：SQLite 全量建表（含 `ingested_files`、`climb_segments`）、Parquet 读写封装、`.fit` 解析与核心算法（NP/IF/TSS/hrTSS/W' 微分模型/自动爬坡）、`Settings` 生理基准与白名单配置。
* **M2 (Week 3-4) Data 数据中枢与单/多次实验室**：Watchdog 自动入库、半自动双源融合提示与合并引擎、可逆 GCJ-02 纠偏、单次多轴框选分析、多次横向对比、水印卡片与 `.fit`/`.gpx`/`.csv` 导出。
* **M3 (Week 5-6) Calendar 训练日历与 Fitness 体能模型**：月/周日历看板、文本 DSL / 积木课表编辑器（`.fit` 校验导出 / `.zwo` 导出）、PMC 曲线（含未来预测与仅骑行/全运动切换）与全周期 MMP。
* **M4 (Week 7-8) Trainer 骑行台控台与 Overview 自定义总览**：桌面端 Web Bluetooth FTMS/CPS/HRS 直连控台、ERG 执行 HUD 与精准日历绑定、12 列自由拖拽总览驾驶舱。
* **M5 (Week 9-10) Geo 地理中心、Garage 车库、Toolbox 工具箱与 Docker 打包**：MapLibre 全局热力图（含 `.pmtiles` Range 支持）、整场路线与同山头双层幽灵对比、动态聚合零件追踪、5 款内置模块化工具及 `docker-compose.yml` 一键部署。
