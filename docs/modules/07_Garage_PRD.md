# 模块 07 需求文档：Garage (电子车库与零件寿命追踪)

* **模块编号**：07
* **导航标识**：`Garage` / `车库`
* **模块定位**：基于“车辆 -> 槽位 -> 零件实例”三层模型的器材全生命周期管理与保养预警系统，采用动态聚合确保数据绝对一致。

---

## 1. 核心功能需求

### F7.1 多车辆档案管理
* 支持创建与维护多台车辆（如：`主力气动公路车`、`爬坡车`、`室内骑行台车`、`砾石车`），记录车架品牌型号、整车重量（供爬坡模拟器与胎压推荐器调用）、购入日期及默认状态。
* **自动关联规则**：新骑行活动入库时，根据 `.fit` 文件内的设备配置档案（或无 GPS / `indoor_trainer` 判定为室内骑行台车）自动关联默认车辆，也支持在 `Data` 列表批量修改归属车辆。

### F7.2 实例化零部件损耗追踪（动态聚合引擎）
* 每台车下可挂载多个自定义保养槽位（如：`链条`、`后外胎`、`前外胎`、`前刹车片`、`后刹车片`、`中轴`、`功率计电池`）。
* **生命周期实例化**：每个零件作为独立实例记录 `安装日期 (installed_date)`、`装车初始偏移量 (initial_offset)`、`退役日期 (retired_date)`、`追踪模式 (按里程 / 按使用小时)` 及 `预警阈值`（如链条 `3000 km`、外胎 `5000 km`、功率计电池 `200 小时`）。
* **动态聚合计算（零脏数据保证）**：
  * 车辆总里程/总时长、以及每个零件实例的实时累计损耗，**均不采用易漂移的增量累加字段**，而是由后端基于 `activities` 表动态实时聚合：
    $$\text{零件累计损耗} = \text{initial\_offset} + \sum_{\substack{\text{gear\_bike\_id} = \text{bike\_id} \\ \text{record\_status} = \text{'active'} \\ \text{installed\_date} \le \text{DATE(start\_time)} \le \text{retired\_date}}} \text{distance\_m 或 moving\_time\_sec}$$
  * 无论用户在 `Data` 模块中事后**修改活动归属车辆、删除活动、还是执行双源活动融合**，车库与首页预警的里程数据均自动精确同步，永远不会出现错账。
* **一键更换与历史归档**：当零件达到预警阈值（`Overview` 与 `Garage` 均高亮提示）时，点击**“更换新配件”**：旧实例自动标记为 `retired` 并写入 `retired_date`（保留其完整服役区间与寿终总里程供日后评估配件耐用度），新实例以当前日期为 `installed_date`、`initial_offset = 0` 自动开始累计。

---

## 2. 数据结构规范

### 2.1 SQLite 表结构：`bikes` & `bike_components`
```sql
CREATE TABLE bikes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    bike_type TEXT NOT NULL, -- 'road', 'mtb', 'tt', 'indoor', 'gravel'
    weight_kg REAL DEFAULT 7.5,
    is_default BOOLEAN DEFAULT 0,
    is_retired BOOLEAN DEFAULT 0,
    initial_distance_m REAL DEFAULT 0, -- 车辆录入 Labolab 前的历史初始里程
    initial_moving_sec INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE bike_components (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bike_id INTEGER NOT NULL REFERENCES bikes(id) ON DELETE CASCADE,
    slot_name TEXT NOT NULL, -- '链条', '后外胎', '前刹车片', '功率计电池'
    brand_model TEXT,
    track_mode TEXT NOT NULL DEFAULT 'distance', -- 'distance' (按里程米) 或 'hours' (按使用秒数)
    threshold_value REAL NOT NULL, -- 阈值 (米 或 秒)
    initial_offset REAL NOT NULL DEFAULT 0, -- 装车前已有里程(米)或时长(秒)
    status TEXT NOT NULL DEFAULT 'active', -- 'active' 或 'retired'
    installed_date DATE NOT NULL,
    retired_date DATE, -- 为 NULL 表示服役至今
    notes TEXT
);
CREATE INDEX idx_components_bike_status ON bike_components(bike_id, status);
```
