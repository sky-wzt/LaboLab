# 模块 01 需求文档：Overview (自定义总览工作台)

* **模块编号**：01
* **导航标识**：`Overview` / `总览`（系统默认首屏入口）
* **模块定位**：高度可定制的个人骑行数据驾驶舱，聚合全系统核心指标与快捷操作入口。

---

## 1. 核心功能需求

### F1.1 12 列自由网格画布 (Grid Canvas Engine)
* **响应式网格布局**：基于 React 12 列栅格系统（`react-grid-layout` + `shadcn/ui` 卡片体系），支持桌面端宽屏多栏高密度排布与移动端单列自适应折叠。
* **双模式切换**：
  * **锁定模式（默认）**：屏蔽卡片拖拽与缩放手柄，防止日常浏览和触屏滑动时误触打乱布局。
  * **编辑模式 (`Edit Layout`)**：点击右上角编辑开关激活，显示背景网格辅助线；每张卡片右上角显示配置齿轮与移除按钮，右下角显示拖拽缩放手柄（支持自由调整宽 `w` 与高 `h`）。
* **微件仓库抽屉 (Widget Drawer)**：编辑模式下可呼出侧边微件库，按所属模块分类展示所有可用微件，点击或拖拽即可添加到当前画布。

### F1.2 多工作区预设管理 (Workspace Presets)
* 支持创建、重命名、复制、删除多套独立布局方案，并在页面顶部以 Tab 栏一键切换，例如：
  * `日常训练视图`：今日课表 + 本周 TSS 进度 + PMC 状态 + 近期活动列表。
  * `赛前减量视图`：A 级赛事倒计时 + TSB 竞技状态预测 + 爬坡能力雷达 + 器材检查清单。
  * `年度盘点视图`：年度总距离/总爬升 KPI + 全局热力图缩略 + 历史最佳 MMP 突破榜。

### F1.3 跨模块标准化微件库 (Widget Catalog)
| 来源模块 | 微件 ID | 微件名称 | 推荐尺寸 | 核心展示内容与配置项 |
| :--- | :--- | :--- | :--- | :--- |
| **Data** | `kpi_summary` | 核心里程碑 KPI 卡 | `3x1` / `4x1` | 可选时间窗（本周/本月/今年/全周期）及运动范围（仅骑行/全运动），展示总距离、总爬升、总耗时、累计 TSS 及环比涨跌。 |
| **Data** | `recent_rides` | 近期骑行速览 | `4x2` / `6x2` | 展示最近 1~5 场活动的迷你轨迹轮廓、NP（或均心率）、均速、TSS（标注功率/hrTSS 来源），点击直达单次实验室；若存在待合并双录活动同步显示提醒徽标。 |
| **Data** | `quick_dropzone` | 快捷文件投递箱 | `3x1` | 常驻小型拖拽上传区，首页直接拖入 `.fit`/`.gpx`/`.tcx` 文件触发后台解析入库。 |
| **Calendar** | `upcoming_workouts` | 今日与未来课表 | `4x2` | 展示今日计划课表功率阶梯缩略图；若为室内课表，附带 **`启动骑行台执行`** 一键直达按钮（透传 `calendar_item_id` 精确绑定）。 |
| **Calendar** | `weekly_compliance` | 本周训练负荷进度 | `4x1` | 环形/横向双进度条对比“本周已完成 TSS / 计划总 TSS”与“已完成时长 / 计划时长”。 |
| **Calendar** | `race_countdown` | 目标赛事倒计时 | `3x1` | 显示距离下一个 A/B 级目标赛事的剩余天数及当前 CTL 体能准备度评估。 |
| **Fitness** | `mini_pmc` | 迷你 PMC 状态看板 | `6x2` / `8x3` | 展示近 60 天 + 未来 14 天预测的 CTL/ATL/TSB 趋势图及当前 TSB 红绿灯状态建议；微件配置支持选择 `仅骑行` 或 `全运动` 口径。 |
| **Fitness** | `power_radar` | 能力雷达与 eFTP | `4x2` | 显示当前有效 eFTP、功体比 (W/kg) 及 5s/1m/5m/20m 四维能力雷达图。 |
| **Geo** | `mini_heatmap` | 足迹热力图橱窗 | `4x2` / `6x3` | 嵌入可交互缩放的迷你个人全球热力图，点击全屏跳转至地理中心。 |
| **Garage** | `gear_alerts` | 器材健康度预警 | `4x2` | 基于动态聚合实时计算，列出当前寿命消耗超过 80% 的易损件进度条（如 `主链条 92%`），支持一键跳转更换保养。 |
| **Toolbox** | `pinned_tool` | 置顶快捷工具卡 | `4x2` | 将工具箱内置模块中常用计算器（如“胎压推荐”或“齿比查询”）直接嵌入首页实时操作。 |
| **通用** | `markdown_note` | 个人训练便签 | `3x1` / `4x1` | 支持 Markdown 文本，用于记录本阶段训练目标、目标体重或车架 Fit 参数（座高/前伸量）。 |

---

## 2. 数据结构与接口规范

### 2.1 SQLite 表结构：`dashboard_layouts`
```sql
CREATE TABLE dashboard_layouts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_name TEXT NOT NULL UNIQUE,
    is_default BOOLEAN NOT NULL DEFAULT 0,
    layout_json TEXT NOT NULL, -- JSON数组: [{"i":"w1","type":"mini_pmc","x":0,"y":0,"w":8,"h":3,"config":{"sport_scope":"cycling"}}]
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

### 2.2 批量聚合查询接口
* **`POST /api/overview/batch`**：接收当前工作区所有微件的 `{ widget_id, widget_type, config }` 列表，后端并发聚合各模块数据后在单次 HTTP 响应中打包返回，避免首屏并发请求风暴。
