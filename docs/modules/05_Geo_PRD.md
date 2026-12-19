# 模块 05 需求文档：Geo (地图轨迹与地理空间中心)

* **模块编号**：05
* **导航标识**：`Geo` / `地理`
* **模块定位**：基于空间维度的骑行足迹可视化、经典路线与同山头爬坡段双层历史表现对比及爬坡档案库。

---

## 1. 核心功能需求

### F5.1 个人全局骑行热力图 (Personal Heatmap)
* **全量轨迹叠加渲染**：基于 MapLibre GL 在全屏地图上叠加渲染所有 `record_status = 'active'` 历史活动的轨迹（直接读取 `activities.simplified_polyline` 抽稀坐标）。
* **热力发光视觉特效**：采用叠加混合模式（Additive Blending），单次骑行呈青蓝色，高频重复路段（5次、20次以上）逐级呈现亮金黄色至炽白色，支持缩放至街道级细节。
* **多维筛选与离线底图支持**：
  * 支持按**年份**、**运动类型**、**车辆类型**（公路车 vs 山地车）过滤足迹。
  * 支持在 `Settings` 中挂载本地 `.pmtiles` / `.mbtiles` 离线矢量瓦片包；后端静态文件接口原生支持 HTTP `Range` (`206 Partial Content`) 请求，前端配合 MapLibre `pmtiles` 协议实现纯内网/无外网环境下高清地形等高线与路网秒开。

### F5.2 双层聚类与历史幽灵对比 (Route Cluster & Climb Segment Ghost Replay)
系统提供**整场路线**与**经典爬坡段**两层空间对比能力：
1. **整场经典路线聚类 (`Route Cluster`)**：
   * 新活动入库时，通过起终点坐标（误差 `< 200m`）及轨迹关键采样点 Hausdorff 距离相似度算法，自动将重复骑行的整场路线归类至同一 `Route Cluster`（支持用户手动重命名路线，如 `周末妙峰山拉练线`）。
   * 展示该路线所有历史刷圈/拉练记录排行榜（按用时、NP 或 EF 排序）。
2. **同山头爬坡段聚类 (`Climb Segment`)**：
   * 对自动提取的 `climbs` 爬坡段，按山脚起点与山顶终点空间距离（默认 `< 150m`）及爬升/距离相似度自动归类至同一 `Climb Segment`（支持用户自定义山头名称，如 `妙峰山牌楼-金顶`）。
   * 即使属于不同总长度的大环线，只要经过同一座山头，都会自动汇入该山头的历史刷坡排行榜（按用时、VAM、W/kg 或均功排序）。
3. **双层幽灵对比 (Ghost Replay & Time Gap)**：
   * 无论在 `Route Cluster` 还是 `Climb Segment` 排行榜中，均支持勾选任意两次历史记录（例如 `历史最佳 PR` vs `本次骑行`）。
   * 后端截取对应区间的 1Hz 时序流，按累计距离每 `10m` 重采样对齐，前端绘制**实时时间差曲线 (Time Gap)** 及海拔坡度背景，并在地图上同步播放双光标幽灵位置，直观复盘拉爆或拉扯点位。

### F5.3 爬坡数据库排行榜 (Climb Archive)
* **自动爬坡提取**：入库时自动扫描海拔滤波序列，将满足“累计爬升 $\ge 50\,\text{m}$、距离 $\ge 500\,\text{m}$、平均坡度 $\ge 3.0\%$”的连续爬坡段（含短下坡容差合并）提取入库，并自动关联或新建 `Climb Segment`。
* **多维山头榜单**：支持按**最大爬升、平均坡度、最大坡度、最佳 VAM（垂直爬升速度 m/h）、最佳功体比 (W/kg)** 排序，点击任意记录直接定位至地图山头、同山头历史对比或对应骑行详情。

### F5.4 GPX 路书预览与坡度分析 (GPX Route Planner)
* 支持导入外部比赛或探路 `.gpx` 文件，自动渲染**坡度分级色带**（`0-3%` 绿、`3-6%` 黄、`6-10%` 橙、`>10%` 红）及海拔剖面，并可一键发送至 `Toolbox` 爬坡模拟器估算完赛时间。

---

## 2. 数据结构规范

### 2.1 SQLite 表结构：`routes`、`climb_segments` & `climbs`
```sql
CREATE TABLE routes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    distance_m REAL NOT NULL,
    elevation_gain_m REAL NOT NULL,
    start_lat REAL NOT NULL,
    start_lng REAL NOT NULL,
    reference_geojson TEXT NOT NULL,
    ride_count INTEGER DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE climb_segments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    distance_m REAL NOT NULL,
    elevation_gain_m REAL NOT NULL,
    avg_grade_pct REAL NOT NULL,
    start_lat REAL NOT NULL,
    start_lng REAL NOT NULL,
    end_lat REAL NOT NULL,
    end_lng REAL NOT NULL,
    reference_geojson TEXT,
    attempt_count INTEGER DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE climbs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
    climb_segment_id INTEGER REFERENCES climb_segments(id) ON DELETE SET NULL,
    start_sec INTEGER NOT NULL,
    end_sec INTEGER NOT NULL,
    distance_m REAL NOT NULL,
    elevation_gain_m REAL NOT NULL,
    avg_grade_pct REAL NOT NULL,
    max_grade_pct REAL NOT NULL,
    avg_power REAL,
    w_per_kg REAL,
    vam REAL, -- 垂直爬升速度 (米/小时)
    avg_hr INTEGER,
    start_lat REAL,
    start_lng REAL,
    end_lat REAL,
    end_lng REAL
);
CREATE INDEX idx_climbs_vam ON climbs(vam DESC);
CREATE INDEX idx_climbs_segment ON climbs(climb_segment_id);
```
