# 模块 08 需求文档：Toolbox (模块化骑行工具箱)

* **模块编号**：08
* **导航标识**：`Toolbox` / `工具箱`
* **模块定位**：采用内置模块化注册表架构的实用骑行物理计算器与文件诊断工具集，兼顾工程简洁性与清晰的可扩展规范。

---

## 1. 核心功能需求

### F8.1 内置模块化注册表与扩展规范 (Built-in Modular Registry)
* **网格卡片工作台**：以卡片形式展示已启用的小工具，支持搜索、分类过滤及一键置顶至 `Overview` 首页。
* **清晰轻量的扩展架构（非运行时外部脚本热加载）**：
  * **前端注册表 (`src/features/toolbox/registry.ts`)**：每个工具作为独立 React 模块注册元信息（`id`、名称、分类、图标、组件入口及是否支持首页微件渲染），与主应用统一 TypeScript 类型校验并由 Vite 构建打包，彻底规避运行时加载外部 JS 的安全与打包复杂度。
  * **后端路由模块**：需后端计算能力的工具（如 `fit_doctor`）在 FastAPI 中挂载独立子路由 `/api/toolbox/<tool_id>/...`。
  * **统一键值持久化**：用户常用预设（如常用轮组规格、常用能量胶参数）统一持久化至 SQLite 的 `plugin_kv_store` 键值表，不污染主数据库结构。

### F8.2 首批 5 款内置核心工具规格
1. **齿比、踏频与速度矩阵计算器 (`gear_ratio`)**：
   * 输入牙盘齿数（如 `52/36T`）、飞轮齿数（如 `11-30T` 12速）及轮径胎宽（如 `700x28c`）。
   * 输出完整**齿比速度矩阵热力图**，自动标红警告极斜链条禁区（Cross-chaining），拖动踏频滑块（`60 ~ 120 rpm`）实时刷新各档位巡航速度与爬坡齿比（Gain Ratio）。
2. **胎压智能推荐器 (`tire_pressure`)**：
   * 输入人车总重（可一键读取 `Settings` 最新体重 + `Garage` 车重）、轮圈内宽、轮胎实测宽度、内胎类型（丁基胶 / TPU / 真空胎）及路面状况（平滑柏油 / 粗糙路面 / 砾石 / 湿地），按前后轮负重分配模型输出前后轮推荐胎压（`PSI` & `Bar`）。
3. **爬坡功率与完赛时间模拟器 (`climb_simulator`)**：
   * 输入爬坡距离、平均坡度、海拔高度（自动修正空气密度）、人车总重与风阻系数（CdA）。支持直接从 `Geo` 爬坡数据库/山头分段一键导入历史山头参数。
   * 基于经典功率平衡方程 $P = (F_{gravity} + F_{rolling} + F_{aero}) \cdot v$ 双向求解：**给定目标功率算登顶耗时**，或**给定目标耗时反推所需均功与 W/kg**。
4. **能量补给与碳水计算器 (`nutrition_planner`)**：
   * 根据计划骑行时长、预估强度 (IF) 与环境温度，计算每小时建议碳水化合物（`g/h`）、补水量（`ml/h`）与钠含量（`mg/h`），自动换算成“能量胶支数 + 水壶冲剂包数”。
5. **`.fit` 文件底层诊断与修复工具 (`fit_doctor`)**：
   * 调用后端 Python 引擎（`fitdecode` 解析 + `fit-tool` 重封包校验）对异常 `.fit` 文件执行无损修复与清洗：支持**剔除功率计抽风尖峰（Cap > 1500W）**、**首尾异常漂移点裁剪**、**时间戳整体平移（修复时区错误）**及**剥离 GPS 隐私坐标**，导出修复后的标准 `.fit` 文件。

---

## 2. 数据结构规范

### 2.1 SQLite 表结构：`plugin_kv_store`
```sql
CREATE TABLE plugin_kv_store (
    plugin_id TEXT NOT NULL,
    key_name TEXT NOT NULL,
    value_json TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (plugin_id, key_name)
);
```
