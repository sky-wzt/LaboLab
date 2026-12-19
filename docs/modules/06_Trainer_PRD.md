# 模块 06 需求文档：Trainer (智能骑行台控制中心)

* **模块编号**：06
* **导航标识**：`Trainer` / `骑行台`
* **模块定位**：零第三方客户端依赖的桌面浏览器原生蓝牙控台中心，打通“读取日历课表 -> 实时 ERG 控台执行 -> 数据本地直存入库”的室内训练闭环。

---

## 1. 核心功能需求

### F6.1 Web Bluetooth 蓝牙设备管理中心
基于浏览器原生 Web Bluetooth API，**首要运行终端为 Windows / macOS 桌面端 Chrome / Edge**（`localhost` 零配置直连），支持以下标准低功耗蓝牙协议：
* **FTMS (`0x1826` Fitness Machine Service)**：直连主流智能骑行台（迈金 Magene、佳明 Tacx、Wahoo Kickr、Elite、智骑 ThinkRider 等），读取实时功率/踏频/速度并写入控制指令。
* **CPS (`0x1818` Cycling Power Service)**：连接外置曲柄/盘爪/脚踏功率计作为主功率源。
* **HRS (`0x180D` Heart Rate Service)**：连接蓝牙心率带/手臂心率带。
* **CSCS (`0x1816` Cycling Speed and Cadence)**：连接独立踏频传感器。
* **PowerMatch 功率匹配闭环**：当同时连接骑行台与曲柄功率计时，每秒比对两者功率偏差（消除传动系统损耗），自动向骑行台发送动态补偿目标瓦数，确保实际踩出功率与课表要求零偏差。

### F6.2 多模式骑行台控制
* **ERG 模式（恒定功率模式 — 间歇课表核心）**：向 FTMS Control Point (`0x2AD9`) 写入 `0x05` + `Uint16` 目标瓦数指令，无论踏频如何变化，骑行台自动调整电磁阻力锁定目标功率；支持训练中随时按 `±1% / ±5%` 微调整体强度偏置。
* **Slope 模式（坡度模拟模式）**：写入 `0x11` 指令模拟 `-5% ~ +20%` 虚拟坡度阻力，配合屏幕虚拟变速按钮自由骑行。
* **Resistance 模式（固定阻力模式）**：按 `0% ~ 100%` 线性设定电磁阻力百分比。

### F6.3 沉浸式训练 HUD 与课表执行器 (Workout Player)
* **无缝加载今日课表**：进入页面自动加载 `Calendar` 中今日安排的计划课表（或接收首页/日历透传的 `calendar_item_id`，也支持从课表模板库手动挑选），生成可视化功率阶梯图。
* **战斗机式高对比 HUD 界面**：
  * 顶部超大字号显示：**当前实时功率（3s 平滑）、目标功率、当前间歇剩余倒计时、实时心率、实时踏频**。
  * 中部动态推进的**功率阶梯进度条**，间歇切换前 5 秒通过 Web Audio API 发出“滴-滴-滴”提示音预警，并展示当前间歇的提示文本（Cue）。
  * 底部基于 Skiba 微分模型 1Hz 实时演算并展示**当前 W' Balance 剩余电量条**与本节累计 TSS。
* **防休眠与防丢保护**：训练期间自动调用 `Screen Wake Lock API` 保持屏幕常亮；每秒将采样点实时写入浏览器 `IndexedDB` 本地缓存，意外刷新或断连可无损恢复数据。

### F6.4 训练结束零摩擦落库
* 点击“结束并保存”后，前端将 1Hz 完整采样数组及关联的 `calendar_item_id` POST 至后端 `/api/activities/from-trainer`，后端使用 `fit-tool` + 轻量校验器封包生成标准 `.fit` 文件归档，写入 SQLite 与 Parquet，并直接完成与对应 `Calendar` 课表的精确绑定打勾。

---

## 2. 平台兼容性与部署安全上下文说明
* **首选方案（本机桌面端）**：在 Windows / macOS 桌面端 Chrome 或 Edge 中通过 `http://localhost:<port>` 访问，原生满足 Web Bluetooth 安全上下文要求，无需配置 HTTPS 证书。
* **局域网扩展方案（可选）**：若通过家庭 NAS Docker 部署并希望局域网其他桌面端或 Android Chrome 访问蓝牙控台，可启用内置 Caddy 自动签发局域网 HTTPS 证书或配合 Tailscale HTTPS。
* **已知平台限制**：iOS / iPadOS 的 Safari 与 Chrome 浏览器系统级不支持 Web Bluetooth API（若未来需在 iPad 使用，需依赖 Bluefy 等第三方支持蓝牙的浏览器）。
