# 模块 02 需求文档：Calendar (训练日历与课表规划中心)

* **模块编号**：02
* **导航标识**：`Calendar` / `日历`
* **文档版本**：v2.1（开发就绪级详细规格）
* **模块定位**：连接“训练计划编写 -> 码表/骑行台执行 -> 实际完赛匹配 -> 未来体能预测”的训练排期中枢。

---

## 1. 核心功能需求

### F2.1 多维日历看板与周度负荷汇总
* **视图模式与时间边界**：
  * 支持**月视图（全局周期排期）**与**周视图（精细课表编排与执行细节）**一键切换。
  * 训练周默认以**周一为一周起始日（Mon–Sun）**，确保周汇总 TSS 与 Ramp Rate 计算边界严格一致。
  * 顶部提供运动范围开关（`仅骑行` / `全运动`），用于控制非骑行活动（如手表跑步）是否计入周汇总 TSS 统计；日历格子中所有活动均以不同运动图标清晰区分。
* **卡片状态机与视觉编码**：
  1. **待执行计划（虚线边框卡片）**：展示训练类型色条（`VO2Max` / `阈值` / `甜区` / `Z2耐力` / `恢复`）、迷你功率阶梯缩略图、目标时长与预估 TSS。若为今日或未来课表，提供快捷按钮**“启动骑行台”**（透传 `calendar_item_id` 直达 `Trainer`）。
  2. **未配对实际活动（实心卡片）**：展示运动图标、实际标题、移动时长、距离、实际 TSS（带功率/`hrTSS` 角标）与 NP（或均心率）。
  3. **已配对合并卡片（Plan vs. Actual 融合态）**：
     * 一旦某条计划课表与实际活动完成配对，日历网格中**合并为单张实心卡片**，避免同日卡片膨胀。
     * 主视图展示实际完成的标题、时长、距离、实际 TSS 与 NP，卡片顶部（或右上角）渲染**达标度色条与百分比徽标**（基于 `实际 TSS / 计划 TSS`：`85%~115%` 绿色达标、`< 85%` 黄色欠练、`> 115%` 橙/红色超负荷）。
     * **悬停（Hover Popover）**即时浮现 Plan vs. Actual 双列对比摘要（计划 vs 实际时长、TSS、IF、NP）；**点击**打开右侧详情抽屉，可查看计划与实际功率叠加预览、执行“解绑/重新配对”或一键跳转至 `Data` 单次实验室。
* **同日多事件堆叠规则**：
  * 同一日期格子内按固定视觉优先级自上而下排列：**`A/B/C 级赛事徽章` → `状态/伤病备注胶囊` → `计划/已配对课表卡片` → `其余实际活动卡片`**。
  * 月视图单格最多直接展开 3 张活动/计划卡片，超出部分折叠为 `+N 项` 气泡，点击展开当日完整抽屉；周视图默认全量展开。
* **交互式拖拽与整周批量操作**：
  * **单卡拖拽改期**：支持在日历网格中拖拽未完成的计划卡片跨日改期，松手后即时持久化并触发 `Fitness` 模块未来 PMC 预测曲线重算。
  * **模板拖入（深拷贝快照）**：从右侧可折叠的“课表模板库抽屉”直接拖拽模板至任意日期，自动生成独立的 `calendar_items` 快照（修改日历中某天的课表不会反向污染原模板）。
  * **整周计划复用**：每周汇总栏右上角提供操作菜单：
    * **复制本周计划到指定周**：将本周所有 `item_type = 'workout'` 的计划按星期偏移量批量复制到下一周或任意目标周，支持弹窗设置**整体强度微调系数**（如 `95%` 减量周或 `105%` 渐进超负荷周，自动缩放各步骤 `%FTP` 并重算预估 TSS）。
    * **清空本周未完成计划**：一键删除本周尚未绑定实际活动的计划课表（带二次确认）。
* **周汇总侧边栏 (Weekly Roll-up)**：
  * 每周最右侧固定汇总列，展示：**计划 vs 实际总时长、计划 vs 实际总 TSS（含完成率进度条）、总爬升、本周 Ramp Rate**（定义：`本周日 CTL - 上周日 CTL`，超过 `+7.0 点/周` 时高亮橙红色过度训练风险提示）。

---

### F2.2 结构化功率课表编辑器 (Structured Workout Builder)
* **双模双向同步编辑**：
  * 左侧/上方提供**可视化积木编排**与**极客文本 DSL 编辑器**双 Tab（或分栏实时联动），任意一侧修改即时同步至统一中间结构 `steps_json`，并实时刷新交互式功率阶梯预览图。
* **Workout DSL 完整文法规范（类 Intervals.icu，严格消除歧义）**：
  * **结构分层**：空行或非 `-` 开头的行作为段落标题；标题末尾带 `Nx`（如 `Main Set 4x` 或独立行 `4x`）表示该段落内后续所有 `-` 步骤作为一个**单层重复组**循环 `N` 次（禁止嵌套重复，保证 100% 兼容码表 `.fit` 与 `.zwo` 规范）。
  * **步骤行文法**：
    ```text
    - <duration> <target> [@<cadence>rpm] ["<cue>"]
    ```
  * **字段解析规则**：
    1. `<duration>`：支持 `s`（秒）、`m`（分）、`h`（小时）及组合写法，如 `30s`、`4m`、`1m30s`、`1.5m`、`1h15m`。
    2. `<target>`（严格区分斜坡与稳态区间）：
       * **单值相对功率**：`115%`（表示 `115% FTP`）。
       * **单值绝对功率**：`280W`（固定瓦数，不随 FTP 变化）。
       * **稳态目标区间**：`65-75%` 或 `200-220W`（表示稳态目标范围，ERG 控台与负荷估算取中心值 `70%` / `210W`，导出码表直接写入该上下限）。
       * **渐进斜坡**：显式带 `ramp` 前缀，如 `ramp 50-70%`（热身爬升）或 `ramp 60-45%`（冷身下降），支持 `ramp 150-240W`。
       * **功率区间简写**：`Z1` ~ `Z7`（自动映射到 `Settings` 中用户自定义的功率 7 区间上下限，按稳态区间处理）。
       * **自由骑行**：`freeride`（无目标功率锁定；ERG 控台自动切换至 Slope/自由阻力模式；预估 TSS 默认按 `55% FTP` 估算或可手填）。
    3. `@<cadence>rpm`（可选）：目标踏频，如 `@95rpm` 或范围 `@90-100rpm`。
    4. `"<cue>"`（可选）：步骤开始时在 `Trainer` HUD 弹出或写入 `.zwo` `<textevent>` 的提示文本。
  * **标准 DSL 示例**：
    ```text
    Warmup
    - 10m ramp 50-70% @85rpm "循序渐进热身"
    - 3m 65-75% "稳态过渡"

    Main Set 4x
    - 4m 115% @95rpm "保持高踏频，核心收紧"
    - 3m 50% "完全放松恢复"

    Free Ride
    - 5m freeride "自由摇车放松"

    Cooldown
    - 5m ramp 60-45% "降心率冷身"
    ```
* **实时负荷预估（与单次实验室同源）**：
  * 编辑器底部实时计算**总时长、预估 NP、预估 IF、预估 TSS**。
  * 算法：将 `steps_json` 展开为 1Hz 目标功率数组（`%FTP` 换算基准：**日历未来日期及模板库**采用当前最新 `FTP`；**日历历史日期**采用该日期生效的 `physiological_profiles.ftp_w` 快照），直接套用标准 30 秒滚动平均四次方根公式计算 NP / IF / TSS，确保计划与实际算法 100% 一致。
* **多格式导出规范**：
  1. **`.fit` Workout 文件导出**：
     * 由后端 `fit-tool` + 轻量 Workout 编码校验器生成，包含标准 `file_id`（`type = workout`）、`workout` 与 `workout_step` 消息。
     * **功率容差带防报警机制**：针对单值目标（如 `115%` 或 `280W`），导出时自动附加可配置容差带（默认 `±3% FTP`，可在导出弹窗临时调整或于 `Settings` 设为全局默认），写入 `custom_target_power_low` / `custom_target_power_high`，防止 Garmin / 迈金 / iGPSPORT 码表在户外骑行时因功率微小波动频繁滴滴报警。
     * **斜坡（`ramp`）码表兼容处理**：由于部分码表不支持原生斜坡功率目标，导出时支持将长斜坡自动按 2~3 分钟切分为递增/递减阶梯步（默认），或合并为单步区间目标（导出弹窗可选）。
     * **重复组编码**：按 FIT 规范写入 `duration_type = repeat_until_steps_cmplt` 指向起始步索引。
  2. **`.zwo` 文件导出**：
     * 生成标准 Zwift XML，精确映射 `ramp`（升坡 `<Warmup>` / 降坡 `<Cooldown>`）、`steady`（`<SteadyState>`）、两步重复组（`<IntervalsT>`，其余重复组展开为标准步骤）、`freeride`（`<FreeRide>`），并将 `"cue"` 写入 `<textevent timeoffset="0" message="..."/>`。
* **首次启动内置经典课表模板库（12 节预置种子）**：
  * 系统首次初始化数据库时自动写入 12 节开箱即用的经典课表（可自由编辑、复制或删除）：
    1. `Active Recovery 45m`（恢复：`45m` 50–55%）
    2. `Z2 Endurance 60m`（耐力：`60m` 65–72%）
    3. `Z2 Endurance 90m`（耐力：`90m` 65–72%）
    4. `Tempo 3x15m`（节奏：`3x` 15m 82% / 5m 55%）
    5. `Sweet Spot 2x20m`（甜区：`2x` 20m 88–92% / 5m 55%）
    6. `Sweet Spot 3x15m`（甜区：`3x` 15m 90% / 4m 55%）
    7. `Threshold 2x20m FTP`（阈值：`2x` 20m 100% / 5m 55%）
    8. `Over-Unders 3x12m`（阈值上下摇摆：`3x` 3×(2m 105% + 2m 92%) / 5m 50%）
    9. `VO2Max 4x4m`（最大摄氧：`4x` 4m 115% / 3m 50%）
    10. `VO2Max Gorby 5x5m`（最大摄氧：`5x` 5m 110% / 5m 55%）
    11. `Micro-Intervals 30/30s (2x10)`（间歇冲刺：`2` 组 10×(30s 125% + 30s 55%)）
    12. `20-Min FTP Test`（能力测试：热身 + 5m 110% 开肺 + 10m 55% + 20m `freeride` 全力输出 + 冷身）

---

### F2.3 周期标注、赛事倒计时与身体状态备注
* **训练周期标签 (Training Blocks)**：日历顶部时间轴支持拉出跨多天的阶段横幅（如 `基础有氧期 Base`、`强化期 Build`、`赛前减量期 Taper`），自定义主题色并在 `Fitness` PMC 图表同步展示。
* **关键赛事标记 (A/B/C Priority Races)**：标记目标比赛日、优先级与预期目标距离/爬升，自动计算倒计时天数并同步至 `Overview` 倒计时微件与 `Fitness` PMC 时间轴。
* **状态与事件备注 (Wellness & Notes)**：支持在某日添加 `生病/感冒 (sick)`、`出差停练 (travel)`、`肌肉酸痛 (fatigue)`、`器材调试 (gear)` 标签与文字备注，用于复盘解释训练中断或心率异常原因。

---

### F2.4 精确与自动配对状态机 (Exact & Auto-Pairing)
1. **精确绑定（室内训练优先）**：从 `Calendar` 或 `Overview` 点击“启动骑行台执行”时，向 `Trainer` 透传 `calendar_item_id`；训练结束调用 `/api/activities/from-trainer` 落库时直接将该活动的 `id` 写入对应 `calendar_items.linked_activity_id`，跳过启发式猜测。
2. **自动启发式配对（外部导入）**：通过 Watchdog 或上传入库的新骑行活动（`sport_type = 'cycling'` 且 `record_status = 'active'`），自动查找同一自然日内 `item_type = 'workout'` 且 `linked_activity_id IS NULL` 的计划课表；若存在多个未绑定计划，优先匹配 `|moving_time_sec - planned_duration_sec|` 最小的一条自动绑定。
3. **手动覆盖与解绑**：支持在日历界面将一个未配对的实际活动直接拖拽到当日计划卡片上完成配对，或在已配对卡片的详情抽屉中一键解绑（解绑后拆回两张独立卡片）。

---

## 2. 统一课表数据规范 (`steps_json` Schema)

`steps_json` 作为**可视化积木、Workout DSL、Trainer ERG 执行引擎、`.fit`/`.zwo` 导出器**四处复用的唯一事实来源，采用如下扁平嵌套 JSON Schema：

```json
{
  "version": 1,
  "steps": [
    {
      "id": "s1",
      "kind": "ramp",
      "duration_sec": 600,
      "target_unit": "pct_ftp",
      "power_start": 50,
      "power_end": 70,
      "cadence_low": 85,
      "cadence_high": 85,
      "cue": "循序渐进热身"
    },
    {
      "id": "s2",
      "kind": "steady",
      "duration_sec": 180,
      "target_unit": "pct_ftp",
      "power_low": 65,
      "power_high": 75,
      "cue": "稳态过渡"
    },
    {
      "id": "r1",
      "kind": "repeat",
      "repeat_count": 4,
      "name": "Main Set",
      "steps": [
        {
          "id": "r1_1",
          "kind": "steady",
          "duration_sec": 240,
          "target_unit": "pct_ftp",
          "power_low": 115,
          "power_high": 115,
          "cadence_low": 95,
          "cadence_high": 95,
          "cue": "保持高踏频，核心收紧"
        },
        {
          "id": "r1_2",
          "kind": "steady",
          "duration_sec": 180,
          "target_unit": "pct_ftp",
          "power_low": 50,
          "power_high": 50,
          "cue": "完全放松恢复"
        }
      ]
    },
    {
      "id": "s3",
      "kind": "freeride",
      "duration_sec": 300,
      "cue": "自由摇车放松"
    }
  ]
}
```

* **`kind` 枚举**：`steady`（稳态，单值时 `power_low == power_high`）、`ramp`（斜坡，`power_start` 到 `power_end` 线性插值）、`freeride`（自由骑行）、`repeat`（单层重复组，内部仅允许包含非 `repeat` 步骤）。
* **`target_unit` 枚举**：`pct_ftp`（百分比数值，如 `115` 表示 `115%`）、`watts`（绝对瓦数）。

---

## 3. 数据库表结构与 REST API 契约

### 3.1 SQLite 表结构：`workouts_library` & `calendar_items`
```sql
CREATE TABLE workouts_library (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    category TEXT NOT NULL, -- 'vo2max', 'threshold', 'sweetspot', 'tempo', 'endurance', 'recovery', 'sprint', 'test'
    is_builtin BOOLEAN NOT NULL DEFAULT 0, -- 首次启动预置的经典课表标记
    dsl_text TEXT,
    steps_json TEXT NOT NULL,
    duration_sec INTEGER NOT NULL,
    estimated_np REAL,
    estimated_if REAL,
    estimated_tss REAL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE calendar_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target_date DATE NOT NULL,
    item_type TEXT NOT NULL, -- 'workout', 'race', 'note', 'block'
    end_date DATE, -- 仅用于跨多天的 block 周期标签
    title TEXT NOT NULL,
    description TEXT,
    source_workout_id INTEGER REFERENCES workouts_library(id) ON DELETE SET NULL, -- 溯源模板，实际内容深拷贝独立存储
    dsl_text TEXT,
    steps_json TEXT,
    planned_duration_sec INTEGER DEFAULT 0,
    planned_np REAL,
    planned_if REAL,
    planned_tss REAL DEFAULT 0,
    ftp_snapshot REAL, -- 排期或历史日期对应的 FTP 基准
    linked_activity_id INTEGER REFERENCES activities(id) ON DELETE SET NULL,
    race_priority TEXT, -- 'A', 'B', 'C'
    note_tag TEXT, -- 'sick', 'travel', 'fatigue', 'gear'
    block_color TEXT, -- 用于 block 周期横幅自定义色值
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_calendar_date ON calendar_items(target_date);
CREATE INDEX idx_calendar_linked_activity ON calendar_items(linked_activity_id);
```

### 3.2 核心 REST API 契约
| 方法与路径 | 核心职责 |
| :--- | :--- |
| `GET /api/calendar/range?start=YYYY-MM-DD&end=YYYY-MM-DD&sport_scope=cycling\|all` | 一次拉取区间内所有 `calendar_items`、`activities`（含已配对聚合结构）以及按周计算的 `weekly_rollups`（含 Ramp Rate）。 |
| `POST /api/calendar/items` / `PATCH /api/calendar/items/{id}` / `DELETE /api/calendar/items/{id}` | 创建、编辑、拖拽改期或删除计划课表、赛事、备注与周期横幅；若修改 `target_date` 或 `steps_json` 自动重算计划 TSS。 |
| `POST /api/calendar/items/{id}/pair` & `DELETE /api/calendar/items/{id}/pair` | 手动将指定活动与计划课表绑定或解绑。 |
| `POST /api/calendar/weeks/copy` | 复制源周（`source_week_start`）全部计划课表至目标周（`target_week_start`），支持传参 `intensity_scale`（如 `1.05`）。 |
| `DELETE /api/calendar/weeks/{week_start}/unlinked` | 清空指定周内所有尚未绑定实际活动的计划课表。 |
| `GET/POST/PUT/DELETE /api/workouts` | 个人课表模板库 CRUD（支持按分类与关键词搜索）。 |
| `POST /api/workouts/parse-dsl` | 实时解析 Workout DSL 文本，返回标准化 `steps_json`、语法错误行号（若有）、1Hz 预览曲线与实时估算 NP/IF/TSS。 |
| `POST /api/workouts/export/fit` & `POST /api/workouts/export/zwo` | 将指定课表或临时 `steps_json` 导出为标准 `.fit`（支持 `tolerance_pct` 默认 `3` 及 `ramp_mode` 参数）或 `.zwo` 文件流下载。 |
